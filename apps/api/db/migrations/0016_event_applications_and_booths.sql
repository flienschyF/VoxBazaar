-- 0016 Event Bazaar, part 2: tenant applications and booths. Applies after 0015 (same design, decisions and actor rules).
-- A tenant may apply again with a NEW row after rejection or withdrawal; at most one active (pending or accepted)
-- application and at most 3 applications per tenant per event. Capacity is a hard limit on accepted applications and on
-- assigned booths, checked under a lock on the event row (like stock). A tenant may cancel an accepted application
-- without a reason (organizer and staff need one). Cancelling an event, or an accepted application, releases its booths in
-- the same transaction. Every booth belongs to an application (an empty booth map is a later feature). No mails in v1.

CREATE TABLE voxbazaar.event_tenant_applications (
  id                text PRIMARY KEY CHECK (left(id, 4) = 'eta_' AND length(id) BETWEEN 8 AND 64),
  event_id          text NOT NULL REFERENCES voxbazaar.events(id) ON DELETE RESTRICT,
  applicant_user_id text NOT NULL REFERENCES voxbazaar.users(id) ON DELETE RESTRICT,
  shop_id           text REFERENCES voxbazaar.shops(id) ON DELETE RESTRICT,
  sells_description text NOT NULL CHECK (length(btrim(sells_description)) BETWEEN 2 AND 1000),
  status            text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected','withdrawn','cancelled')),
  status_reason     text NOT NULL DEFAULT '' CHECK (length(status_reason) <= 500),
  created_at        timestamptz NOT NULL DEFAULT now(),
  decided_at        timestamptz,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, id)
);
-- One active application per tenant per event; a new row is allowed once the earlier one is rejected or withdrawn.
CREATE UNIQUE INDEX event_tenant_applications_active_uq ON voxbazaar.event_tenant_applications (event_id, applicant_user_id)
  WHERE status IN ('pending', 'accepted');
CREATE INDEX event_tenant_applications_event_idx ON voxbazaar.event_tenant_applications (event_id, status);
CREATE INDEX event_tenant_applications_applicant_idx ON voxbazaar.event_tenant_applications (applicant_user_id, created_at DESC);

CREATE TABLE voxbazaar.event_tenant_application_history (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  application_id text NOT NULL REFERENCES voxbazaar.event_tenant_applications(id) ON DELETE RESTRICT,
  from_status    text,
  to_status      text NOT NULL,
  actor          text NOT NULL CHECK (length(actor) BETWEEN 1 AND 200),
  actor_type     text NOT NULL CHECK (actor_type IN ('buyer','seller','staff','system','stripe','migration','unattributed','organizer','tenant')),
  reason         text NOT NULL DEFAULT '' CHECK (length(reason) <= 500),
  recorded_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (from_status IS DISTINCT FROM to_status)
);
CREATE INDEX event_tenant_application_history_idx ON voxbazaar.event_tenant_application_history (application_id, id);

CREATE TABLE voxbazaar.event_booths (
  id                text PRIMARY KEY CHECK (left(id, 4) = 'bth_' AND length(id) BETWEEN 8 AND 64),
  event_id          text NOT NULL REFERENCES voxbazaar.events(id) ON DELETE RESTRICT,
  application_id    text NOT NULL,
  booth_code        text NOT NULL CHECK (booth_code ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,15}$'),
  sells_description text NOT NULL DEFAULT '' CHECK (length(sells_description) <= 1000),
  status            text NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned','released')),
  assigned_at       timestamptz NOT NULL DEFAULT now(),
  released_at       timestamptz,
  CHECK ((status = 'released') = (released_at IS NOT NULL)),
  -- The booth's application belongs to the same event.
  FOREIGN KEY (event_id, application_id) REFERENCES voxbazaar.event_tenant_applications (event_id, id) ON DELETE RESTRICT
);
-- A code is unique among the event's assigned booths (a released code can be used again); one assigned booth per application.
CREATE UNIQUE INDEX event_booths_code_uq ON voxbazaar.event_booths (event_id, booth_code) WHERE status = 'assigned';
CREATE UNIQUE INDEX event_booths_application_uq ON voxbazaar.event_booths (application_id) WHERE status = 'assigned';
CREATE INDEX event_booths_event_idx ON voxbazaar.event_booths (event_id, status);

CREATE TABLE voxbazaar.event_booth_status_history (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booth_id    text NOT NULL REFERENCES voxbazaar.event_booths(id) ON DELETE RESTRICT,
  from_status text,
  to_status   text NOT NULL,
  actor       text NOT NULL CHECK (length(actor) BETWEEN 1 AND 200),
  actor_type  text NOT NULL CHECK (actor_type IN ('buyer','seller','staff','system','stripe','migration','unattributed','organizer','tenant')),
  reason      text NOT NULL DEFAULT '' CHECK (length(reason) <= 500),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CHECK (from_status IS DISTINCT FROM to_status)
);
CREATE INDEX event_booth_status_history_idx ON voxbazaar.event_booth_status_history (booth_id, id);

-- Tenant applications. pending -> accepted | rejected (organizer of the event, or staff; reject needs a reason);
-- pending -> withdrawn (the tenant); accepted -> cancelled (the tenant, or the organizer or staff with a reason).
-- rejected, withdrawn and cancelled are terminal. The tenant edits the text only while pending.
CREATE FUNCTION voxbazaar.event_tenant_applications_guard()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, voxbazaar, pg_temp
AS $fn$
DECLARE
  who  text := nullif(btrim(current_setting('vbx.actor', true)), '');
  kind text := nullif(btrim(current_setting('vbx.actor_type', true)), '');
  ev   record;
  org_user text;
  member_status text;
  earlier integer;
  accepted_now integer;
BEGIN
  IF who IS NULL OR kind IS NULL OR kind NOT IN ('tenant', 'organizer', 'staff', 'system') THEN
    RAISE EXCEPTION 'VBX_ACTOR_REQUIRED: application writes need vbx.actor and vbx.actor_type' USING ERRCODE = '23514';
  END IF;
  IF NOT voxbazaar.event_actor_valid(kind, who) THEN
    RAISE EXCEPTION 'VBX_ACTOR_NOT_AUTHORIZED: % is not an active % for this action', who, kind USING ERRCODE = '42501';
  END IF;
  -- Lock the event row: accepting under capacity and applying while open are decided one at a time per event.
  SELECT e.status, e.applications_open, e.applications_close_at, e.starts_at, e.capacity_booths, e.organizer_id
    INTO ev FROM voxbazaar.events e WHERE e.id = NEW.event_id FOR UPDATE;
  SELECT o.user_id INTO org_user FROM voxbazaar.event_organizers o WHERE o.id = ev.organizer_id;
  IF kind = 'tenant' AND who <> NEW.applicant_user_id THEN
    RAISE EXCEPTION 'VBX_NOT_YOURS: application % is not the acting user''s', NEW.id USING ERRCODE = '42501';
  END IF;
  IF kind = 'organizer' AND who IS DISTINCT FROM org_user THEN
    RAISE EXCEPTION 'VBX_NOT_YOURS: event % does not belong to the acting organizer', NEW.event_id USING ERRCODE = '42501';
  END IF;
  NEW.updated_at := now();
  IF TG_OP = 'INSERT' THEN
    SELECT status INTO member_status FROM voxbazaar.users WHERE id = NEW.applicant_user_id;
    IF kind <> 'tenant' OR NEW.status <> 'pending' OR member_status IS DISTINCT FROM 'active' THEN
      RAISE EXCEPTION 'VBX_INVALID_APPLICATION: an active member applies for a booth, status pending' USING ERRCODE = '23514';
    END IF;
    IF ev.status IS DISTINCT FROM 'published' OR NOT ev.applications_open OR now() >= coalesce(ev.applications_close_at, ev.starts_at) THEN
      RAISE EXCEPTION 'VBX_APPLICATIONS_CLOSED: event % is not taking applications', NEW.event_id USING ERRCODE = '23514';
    END IF;
    IF NEW.shop_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM voxbazaar.shops s WHERE s.id = NEW.shop_id AND s.owner_id = NEW.applicant_user_id) THEN
      RAISE EXCEPTION 'VBX_NOT_YOURS: shop % is not the applicant''s', NEW.shop_id USING ERRCODE = '42501';
    END IF;
    SELECT count(*) INTO earlier FROM voxbazaar.event_tenant_applications a
      WHERE a.event_id = NEW.event_id AND a.applicant_user_id = NEW.applicant_user_id;
    IF earlier >= 3 THEN
      RAISE EXCEPTION 'VBX_APPLICATION_LIMIT: at most 3 applications per member per event' USING ERRCODE = '23514';
    END IF;
    NEW.decided_at := NULL; NEW.status_reason := '';
    RETURN NEW;
  END IF;
  IF OLD.status IN ('rejected', 'withdrawn', 'cancelled') THEN
    RAISE EXCEPTION 'VBX_APPLICATION_CLOSED: application % is %', OLD.id, OLD.status USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    IF kind = 'tenant' AND OLD.status <> 'pending' THEN
      RAISE EXCEPTION 'VBX_APPLICATION_LOCKED: an application is edited only while pending' USING ERRCODE = '23514';
    END IF;
    IF NEW.shop_id IS DISTINCT FROM OLD.shop_id AND NEW.shop_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM voxbazaar.shops s WHERE s.id = NEW.shop_id AND s.owner_id = NEW.applicant_user_id) THEN
      RAISE EXCEPTION 'VBX_NOT_YOURS: shop % is not the applicant''s', NEW.shop_id USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT ((OLD.status, NEW.status, kind) IN (
      ('pending', 'accepted', 'organizer'), ('pending', 'accepted', 'staff'),
      ('pending', 'rejected', 'organizer'), ('pending', 'rejected', 'staff'),
      ('pending', 'withdrawn', 'tenant'),
      ('accepted', 'cancelled', 'tenant'), ('accepted', 'cancelled', 'organizer'), ('accepted', 'cancelled', 'staff'))) THEN
    RAISE EXCEPTION 'VBX_INVALID_TRANSITION: application % cannot move from % to % as %', OLD.id, OLD.status, NEW.status, kind
      USING ERRCODE = '23514';
  END IF;
  IF (NEW.status = 'rejected' OR (NEW.status = 'cancelled' AND kind <> 'tenant')) AND btrim(NEW.status_reason) = '' THEN
    RAISE EXCEPTION 'VBX_REASON_REQUIRED: a reason is required to reject or cancel' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'accepted' THEN
    IF ev.status IS DISTINCT FROM 'published' THEN
      RAISE EXCEPTION 'VBX_EVENT_NOT_PUBLISHED: event % is %', NEW.event_id, ev.status USING ERRCODE = '23514';
    END IF;
    IF ev.capacity_booths IS NOT NULL THEN
      SELECT count(*) INTO accepted_now FROM voxbazaar.event_tenant_applications a WHERE a.event_id = NEW.event_id AND a.status = 'accepted';
      IF accepted_now >= ev.capacity_booths THEN
        RAISE EXCEPTION 'VBX_CAPACITY_REACHED: event % has % accepted booths', NEW.event_id, accepted_now USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;
  IF NEW.status IN ('accepted', 'rejected') THEN NEW.decided_at := now(); END IF;
  RETURN NEW;
END
$fn$;

CREATE TRIGGER event_tenant_applications_guard
  BEFORE INSERT OR UPDATE ON voxbazaar.event_tenant_applications
  FOR EACH ROW EXECUTE FUNCTION voxbazaar.event_tenant_applications_guard();

CREATE FUNCTION voxbazaar.event_tenant_applications_record_status()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, voxbazaar, pg_temp
AS $fn$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NULL;
  END IF;
  INSERT INTO voxbazaar.event_tenant_application_history (application_id, from_status, to_status, actor, actor_type, reason)
  VALUES (NEW.id, CASE WHEN TG_OP = 'UPDATE' THEN OLD.status END, NEW.status,
    left(btrim(current_setting('vbx.actor', true)), 200), btrim(current_setting('vbx.actor_type', true)), left(NEW.status_reason, 500));
  RETURN NULL;
END
$fn$;

CREATE TRIGGER event_tenant_applications_record_status
  AFTER INSERT OR UPDATE OF status ON voxbazaar.event_tenant_applications
  FOR EACH ROW EXECUTE FUNCTION voxbazaar.event_tenant_applications_record_status();

-- Booths. Assigned by the event's organizer (or staff) to an accepted application of a published event, within capacity.
-- assigned -> released by the organizer or staff, or by the cascades below when the application or the event is cancelled.
CREATE FUNCTION voxbazaar.event_booths_guard()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, voxbazaar, pg_temp
AS $fn$
DECLARE
  who  text := nullif(btrim(current_setting('vbx.actor', true)), '');
  kind text := nullif(btrim(current_setting('vbx.actor_type', true)), '');
  ev   record;
  org_user   text;
  app_status text;
  assigned_now integer;
BEGIN
  IF who IS NULL OR kind IS NULL OR kind NOT IN ('tenant', 'organizer', 'staff', 'system') THEN
    RAISE EXCEPTION 'VBX_ACTOR_REQUIRED: booth writes need vbx.actor and vbx.actor_type' USING ERRCODE = '23514';
  END IF;
  IF NOT voxbazaar.event_actor_valid(kind, who) THEN
    RAISE EXCEPTION 'VBX_ACTOR_NOT_AUTHORIZED: % is not an active % for this action', who, kind USING ERRCODE = '42501';
  END IF;
  SELECT e.status, e.capacity_booths, e.organizer_id INTO ev FROM voxbazaar.events e WHERE e.id = NEW.event_id FOR UPDATE;
  SELECT o.user_id INTO org_user FROM voxbazaar.event_organizers o WHERE o.id = ev.organizer_id;
  SELECT a.status INTO app_status FROM voxbazaar.event_tenant_applications a WHERE a.id = NEW.application_id;
  IF kind = 'organizer' AND who IS DISTINCT FROM org_user THEN
    RAISE EXCEPTION 'VBX_NOT_YOURS: event % does not belong to the acting organizer', NEW.event_id USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF kind NOT IN ('organizer', 'staff') OR NEW.status <> 'assigned' THEN
      RAISE EXCEPTION 'VBX_INVALID_BOOTH: the organizer or staff assigns a booth' USING ERRCODE = '23514';
    END IF;
    IF ev.status IS DISTINCT FROM 'published' OR app_status IS DISTINCT FROM 'accepted' THEN
      RAISE EXCEPTION 'VBX_INVALID_BOOTH: booths go to accepted applications of a published event' USING ERRCODE = '23514';
    END IF;
    IF ev.capacity_booths IS NOT NULL THEN
      SELECT count(*) INTO assigned_now FROM voxbazaar.event_booths b WHERE b.event_id = NEW.event_id AND b.status = 'assigned';
      IF assigned_now >= ev.capacity_booths THEN
        RAISE EXCEPTION 'VBX_CAPACITY_REACHED: event % has % assigned booths', NEW.event_id, assigned_now USING ERRCODE = '23514';
      END IF;
    END IF;
    NEW.assigned_at := now(); NEW.released_at := NULL;
    RETURN NEW;
  END IF;
  IF OLD.status = 'released' THEN
    RAISE EXCEPTION 'VBX_BOOTH_RELEASED: booth % is released' , OLD.id USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    -- Only assigned -> released exists. The organizer or staff may release; anyone's write may release a booth whose
    -- application is no longer accepted or whose event is cancelled (the cascades run with the cancelling actor).
    IF NEW.status <> 'released' OR NOT (kind IN ('organizer', 'staff') OR app_status IS DISTINCT FROM 'accepted' OR ev.status = 'cancelled') THEN
      RAISE EXCEPTION 'VBX_INVALID_TRANSITION: booth % cannot move from % to % as %', OLD.id, OLD.status, NEW.status, kind
        USING ERRCODE = '23514';
    END IF;
    NEW.released_at := now();
  ELSIF kind NOT IN ('organizer', 'staff') THEN
    RAISE EXCEPTION 'VBX_NOT_YOURS: only the organizer or staff edits a booth' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$fn$;

CREATE TRIGGER event_booths_guard
  BEFORE INSERT OR UPDATE ON voxbazaar.event_booths
  FOR EACH ROW EXECUTE FUNCTION voxbazaar.event_booths_guard();

CREATE FUNCTION voxbazaar.event_booths_record_status()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, voxbazaar, pg_temp
AS $fn$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NULL;
  END IF;
  INSERT INTO voxbazaar.event_booth_status_history (booth_id, from_status, to_status, actor, actor_type)
  VALUES (NEW.id, CASE WHEN TG_OP = 'UPDATE' THEN OLD.status END, NEW.status,
    left(btrim(current_setting('vbx.actor', true)), 200), btrim(current_setting('vbx.actor_type', true)));
  RETURN NULL;
END
$fn$;

CREATE TRIGGER event_booths_record_status
  AFTER INSERT OR UPDATE OF status ON voxbazaar.event_booths
  FOR EACH ROW EXECUTE FUNCTION voxbazaar.event_booths_record_status();

-- Cascades, in the same transaction and with the same actor: a cancelled accepted application, or a cancelled event,
-- releases its assigned booths.
CREATE FUNCTION voxbazaar.event_tenant_applications_release_booths()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, voxbazaar, pg_temp
AS $fn$
BEGIN
  IF OLD.status = 'accepted' AND NEW.status = 'cancelled' THEN
    UPDATE voxbazaar.event_booths SET status = 'released' WHERE application_id = NEW.id AND status = 'assigned';
  END IF;
  RETURN NULL;
END
$fn$;

CREATE TRIGGER event_tenant_applications_release_booths
  AFTER UPDATE OF status ON voxbazaar.event_tenant_applications
  FOR EACH ROW EXECUTE FUNCTION voxbazaar.event_tenant_applications_release_booths();

CREATE FUNCTION voxbazaar.events_release_booths()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, voxbazaar, pg_temp
AS $fn$
BEGIN
  IF NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled' THEN
    UPDATE voxbazaar.event_booths SET status = 'released' WHERE event_id = NEW.id AND status = 'assigned';
  END IF;
  RETURN NULL;
END
$fn$;

CREATE TRIGGER events_release_booths
  AFTER UPDATE OF status ON voxbazaar.events
  FOR EACH ROW EXECUTE FUNCTION voxbazaar.events_release_booths();

REVOKE ALL ON TABLE voxbazaar.event_tenant_applications, voxbazaar.event_tenant_application_history, voxbazaar.event_booths,
  voxbazaar.event_booth_status_history FROM PUBLIC, vb_app;
REVOKE ALL ON SEQUENCE voxbazaar.event_tenant_application_history_id_seq, voxbazaar.event_booth_status_history_id_seq FROM PUBLIC, vb_app;
GRANT SELECT ON TABLE voxbazaar.event_tenant_applications, voxbazaar.event_tenant_application_history, voxbazaar.event_booths,
  voxbazaar.event_booth_status_history TO vb_app;
GRANT INSERT (id, event_id, applicant_user_id, shop_id, sells_description) ON voxbazaar.event_tenant_applications TO vb_app;
GRANT UPDATE (shop_id, sells_description, status, status_reason) ON voxbazaar.event_tenant_applications TO vb_app;
GRANT INSERT (id, event_id, application_id, booth_code, sells_description) ON voxbazaar.event_booths TO vb_app;
GRANT UPDATE (booth_code, sells_description, status) ON voxbazaar.event_booths TO vb_app;
REVOKE ALL ON FUNCTION voxbazaar.event_tenant_applications_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION voxbazaar.event_tenant_applications_record_status() FROM PUBLIC;
REVOKE ALL ON FUNCTION voxbazaar.event_booths_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION voxbazaar.event_booths_record_status() FROM PUBLIC;
REVOKE ALL ON FUNCTION voxbazaar.event_tenant_applications_release_booths() FROM PUBLIC;
REVOKE ALL ON FUNCTION voxbazaar.events_release_booths() FROM PUBLIC;
