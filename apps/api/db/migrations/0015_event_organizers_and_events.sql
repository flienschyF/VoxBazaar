-- 0015 Event Bazaar, part 1: organizers and events (design: docs/proposals/EVENT_BAZAAR.md section 3; DB review on PR #108;
-- owner decisions and confirmations of 2026-11-30 in docs/database/proposals/event-bazaar/MIGRATION_PLAN.md section 2).
-- Number assigned when this PR opened (docs/database/migrations/NUMBERING.md). Additive only.
-- Actors: every write needs vbx.actor and vbx.actor_type, set ONLY by the API from the authenticated session, per
-- transaction (set_config(..., true)), never from request input. The database checks that the actor exists, is active and
-- holds the role for the action (event_actor_valid), and that organizer and tenant actions name the row's own user.
-- History rows are written only by the triggers below.

CREATE TABLE voxbazaar.event_organizers (
  id            text PRIMARY KEY CHECK (left(id, 4) = 'org_' AND length(id) BETWEEN 8 AND 64),
  user_id       text NOT NULL REFERENCES voxbazaar.users(id) ON DELETE RESTRICT,
  public_name   text NOT NULL CHECK (length(btrim(public_name)) BETWEEN 2 AND 120),
  contact_email text NOT NULL CHECK (length(contact_email) BETWEEN 3 AND 254 AND position('@' in contact_email) > 1),
  city          text NOT NULL CHECK (length(btrim(city)) BETWEEN 1 AND 80),
  state         text NOT NULL CHECK (state IN ('AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA',
                  'KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA',
                  'RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY')),
  description   text NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','suspended')),
  status_reason text NOT NULL DEFAULT '' CHECK (length(status_reason) <= 500),
  created_at    timestamptz NOT NULL DEFAULT now(),
  reviewed_at   timestamptz,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id)
);
CREATE INDEX event_organizers_status_idx ON voxbazaar.event_organizers (status, created_at);

CREATE TABLE voxbazaar.event_organizer_status_history (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organizer_id text NOT NULL REFERENCES voxbazaar.event_organizers(id) ON DELETE RESTRICT,
  from_status  text,
  to_status    text NOT NULL,
  actor        text NOT NULL CHECK (length(actor) BETWEEN 1 AND 200),
  actor_type   text NOT NULL CHECK (actor_type IN ('buyer','seller','staff','system','stripe','migration','unattributed','organizer','tenant')),
  reason       text NOT NULL DEFAULT '' CHECK (length(reason) <= 500),
  recorded_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (from_status IS DISTINCT FROM to_status)
);
CREATE INDEX event_organizer_status_history_idx ON voxbazaar.event_organizer_status_history (organizer_id, id);

CREATE TABLE voxbazaar.events (
  id                        text PRIMARY KEY CHECK (left(id, 4) = 'evt_' AND length(id) BETWEEN 8 AND 64),
  organizer_id              text NOT NULL REFERENCES voxbazaar.event_organizers(id) ON DELETE RESTRICT,
  slug                      text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) <= 80),
  name                      text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 140),
  description               text NOT NULL DEFAULT '' CHECK (length(description) <= 4000),
  starts_at                 timestamptz NOT NULL,
  ends_at                   timestamptz NOT NULL,
  time_zone                 text NOT NULL CHECK (length(time_zone) BETWEEN 3 AND 64),
  city                      text NOT NULL CHECK (length(btrim(city)) BETWEEN 1 AND 80),
  state                     text NOT NULL CHECK (state IN ('AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA',
                              'KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA',
                              'RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY')),
  venue_name                text NOT NULL DEFAULT '' CHECK (length(venue_name) <= 160 AND venue_name = btrim(venue_name)),
  venue_address             text NOT NULL DEFAULT '' CHECK (length(venue_address) <= 200 AND venue_address = btrim(venue_address)),
  public_venue_confirmed_at timestamptz,
  public_venue_confirmed_by text REFERENCES voxbazaar.users(id) ON DELETE RESTRICT,
  status                    text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','cancelled','completed')),
  status_reason             text NOT NULL DEFAULT '' CHECK (length(status_reason) <= 500),
  applications_open         boolean NOT NULL DEFAULT false,
  applications_close_at     timestamptz,
  capacity_booths           integer CHECK (capacity_booths IS NULL OR capacity_booths BETWEEN 1 AND 10000),
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  -- A public venue address exists only together with its venue name, and only with a recorded, attributable confirmation
  -- that it is a public venue and not a private home (seller home addresses are never stored here; rule 7).
  CHECK (venue_address = '' OR venue_name <> ''),
  CHECK ((venue_address = '') = (public_venue_confirmed_at IS NULL)),
  CHECK ((public_venue_confirmed_at IS NULL) = (public_venue_confirmed_by IS NULL)),
  CHECK (applications_close_at IS NULL OR applications_close_at <= starts_at),
  CHECK (status = 'published' OR NOT applications_open)
);
CREATE INDEX events_public_listing_idx ON voxbazaar.events (starts_at, ends_at) WHERE status = 'published';
CREATE INDEX events_organizer_idx ON voxbazaar.events (organizer_id, created_at DESC);

CREATE TABLE voxbazaar.event_status_history (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id    text NOT NULL REFERENCES voxbazaar.events(id) ON DELETE RESTRICT,
  from_status text,
  to_status   text NOT NULL,
  actor       text NOT NULL CHECK (length(actor) BETWEEN 1 AND 200),
  actor_type  text NOT NULL CHECK (actor_type IN ('buyer','seller','staff','system','stripe','migration','unattributed','organizer','tenant')),
  reason      text NOT NULL DEFAULT '' CHECK (length(reason) <= 500),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CHECK (from_status IS DISTINCT FROM to_status)
);
CREATE INDEX event_status_history_idx ON voxbazaar.event_status_history (event_id, id);

-- The acting identity: organizer and tenant actors are active members; staff actors are active Marketplace Admin staff;
-- system actors are named jobs ("system:<name>").
CREATE FUNCTION voxbazaar.event_actor_valid(kind text, who text)
  RETURNS boolean LANGUAGE sql
  SET search_path = pg_catalog, voxbazaar, pg_temp
AS $fn$
  SELECT CASE
    WHEN kind IN ('organizer', 'tenant') THEN EXISTS (SELECT 1 FROM voxbazaar.users u WHERE u.id = who AND u.status = 'active')
    WHEN kind = 'staff' THEN EXISTS (SELECT 1 FROM voxbazaar.users u
      WHERE u.id = who AND u.status = 'active' AND u.role = 'admin' AND u.staff_role IS NOT NULL)
    WHEN kind = 'system' THEN who ~ '^system:[a-z0-9_-]{1,40}$'
    ELSE false
  END
$fn$;

-- Organizer applications: a member applies (actor_type organizer, actor = their own user id); Marketplace Admin
-- (actor_type staff) approves, rejects or suspends with a reason; a rejected member may apply again (rejected -> pending).
CREATE FUNCTION voxbazaar.event_organizers_guard()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, voxbazaar, pg_temp
AS $fn$
DECLARE
  who  text := nullif(btrim(current_setting('vbx.actor', true)), '');
  kind text := nullif(btrim(current_setting('vbx.actor_type', true)), '');
  member_status text;
BEGIN
  IF who IS NULL OR kind IS NULL OR kind NOT IN ('organizer', 'staff', 'system') THEN
    RAISE EXCEPTION 'VBX_ACTOR_REQUIRED: event organizer writes need vbx.actor and vbx.actor_type' USING ERRCODE = '23514';
  END IF;
  IF NOT voxbazaar.event_actor_valid(kind, who) THEN
    RAISE EXCEPTION 'VBX_ACTOR_NOT_AUTHORIZED: % is not an active % for this action', who, kind USING ERRCODE = '42501';
  END IF;
  IF kind = 'organizer' AND who <> NEW.user_id THEN
    RAISE EXCEPTION 'VBX_NOT_YOURS: organizer % is not the acting user', NEW.id USING ERRCODE = '42501';
  END IF;
  NEW.updated_at := now();
  IF TG_OP = 'INSERT' THEN
    SELECT status INTO member_status FROM voxbazaar.users WHERE id = NEW.user_id;
    IF NEW.status <> 'pending' OR kind <> 'organizer' OR member_status IS DISTINCT FROM 'active' THEN
      RAISE EXCEPTION 'VBX_INVALID_APPLICATION: an active member applies as organizer, status pending' USING ERRCODE = '23514';
    END IF;
    NEW.reviewed_at := NULL;
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT ((OLD.status, NEW.status, kind) IN (
        ('pending', 'approved', 'staff'), ('pending', 'rejected', 'staff'), ('approved', 'suspended', 'staff'),
        ('suspended', 'approved', 'staff'), ('rejected', 'pending', 'organizer'))) THEN
      RAISE EXCEPTION 'VBX_INVALID_TRANSITION: organizer % cannot move from % to % as %', OLD.id, OLD.status, NEW.status, kind
        USING ERRCODE = '23514';
    END IF;
    IF NEW.status IN ('rejected', 'suspended') AND btrim(NEW.status_reason) = '' THEN
      RAISE EXCEPTION 'VBX_REASON_REQUIRED: a reason is required to reject or suspend' USING ERRCODE = '23514';
    END IF;
    IF kind = 'staff' THEN NEW.reviewed_at := now(); END IF;
    IF NEW.status = 'pending' THEN NEW.reviewed_at := NULL; NEW.status_reason := ''; END IF;
  ELSIF kind = 'organizer' AND OLD.status = 'suspended' THEN
    RAISE EXCEPTION 'VBX_ORGANIZER_SUSPENDED: a suspended organizer cannot edit' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$fn$;

CREATE TRIGGER event_organizers_guard
  BEFORE INSERT OR UPDATE ON voxbazaar.event_organizers
  FOR EACH ROW EXECUTE FUNCTION voxbazaar.event_organizers_guard();

CREATE FUNCTION voxbazaar.event_organizers_record_status()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, voxbazaar, pg_temp
AS $fn$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NULL;
  END IF;
  INSERT INTO voxbazaar.event_organizer_status_history (organizer_id, from_status, to_status, actor, actor_type, reason)
  VALUES (NEW.id, CASE WHEN TG_OP = 'UPDATE' THEN OLD.status END, NEW.status,
    left(btrim(current_setting('vbx.actor', true)), 200), btrim(current_setting('vbx.actor_type', true)), left(NEW.status_reason, 500));
  RETURN NULL;
END
$fn$;

CREATE TRIGGER event_organizers_record_status
  AFTER INSERT OR UPDATE OF status ON voxbazaar.event_organizers
  FOR EACH ROW EXECUTE FUNCTION voxbazaar.event_organizers_record_status();

-- Events. Transitions (owner decision 2026-11-30): draft -> published (organizer); published -> draft (staff only,
-- unpublish, reason); draft or published -> cancelled (organizer or staff, reason); published -> completed (system or
-- organizer, only after ends_at). cancelled and completed are terminal: the row cannot change at all afterwards.
CREATE FUNCTION voxbazaar.events_guard()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, voxbazaar, pg_temp
AS $fn$
DECLARE
  who  text := nullif(btrim(current_setting('vbx.actor', true)), '');
  kind text := nullif(btrim(current_setting('vbx.actor_type', true)), '');
  org_user   text;
  org_status text;
BEGIN
  IF who IS NULL OR kind IS NULL OR kind NOT IN ('organizer', 'staff', 'system') THEN
    RAISE EXCEPTION 'VBX_ACTOR_REQUIRED: event writes need vbx.actor and vbx.actor_type' USING ERRCODE = '23514';
  END IF;
  IF NOT voxbazaar.event_actor_valid(kind, who) THEN
    RAISE EXCEPTION 'VBX_ACTOR_NOT_AUTHORIZED: % is not an active % for this action', who, kind USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IN ('cancelled', 'completed') THEN
    RAISE EXCEPTION 'VBX_EVENT_NOT_EDITABLE: event % is %', OLD.id, OLD.status USING ERRCODE = '23514';
  END IF;
  SELECT user_id, status INTO org_user, org_status FROM voxbazaar.event_organizers WHERE id = NEW.organizer_id;
  IF kind = 'organizer' AND (who IS DISTINCT FROM org_user OR org_status <> 'approved') THEN
    RAISE EXCEPTION 'VBX_NOT_YOURS: event % does not belong to an approved organizer acting as %', NEW.id, who USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' OR NEW.time_zone IS DISTINCT FROM OLD.time_zone THEN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names z WHERE z.name = NEW.time_zone) THEN
      RAISE EXCEPTION 'VBX_INVALID_TIME_ZONE: % is not an IANA time zone name', NEW.time_zone USING ERRCODE = '23514';
    END IF;
  END IF;
  -- The public-venue confirmation is re-required whenever the address changes, and is attributed to the actor.
  IF NEW.public_venue_confirmed_at IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.public_venue_confirmed_at IS DISTINCT FROM OLD.public_venue_confirmed_at)
     AND NEW.public_venue_confirmed_by IS DISTINCT FROM who THEN
    RAISE EXCEPTION 'VBX_CONFIRMATION_NOT_ATTRIBUTED: the confirmation must name the acting user' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.venue_address <> '' AND NEW.venue_address IS DISTINCT FROM OLD.venue_address
     AND NEW.public_venue_confirmed_at IS NOT DISTINCT FROM OLD.public_venue_confirmed_at THEN
    RAISE EXCEPTION 'VBX_PUBLIC_VENUE_CONFIRMATION_REQUIRED: a changed address needs a new confirmation' USING ERRCODE = '23514';
  END IF;
  NEW.updated_at := now();
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR kind <> 'organizer' THEN
      RAISE EXCEPTION 'VBX_INVALID_EVENT: an approved organizer creates an event as draft' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.slug IS DISTINCT FROM OLD.slug AND OLD.status <> 'draft' THEN
    RAISE EXCEPTION 'VBX_SLUG_LOCKED: the slug of a published event does not change' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT ((OLD.status, NEW.status, kind) IN (
        ('draft', 'published', 'organizer'), ('published', 'draft', 'staff'),
        ('draft', 'cancelled', 'organizer'), ('draft', 'cancelled', 'staff'),
        ('published', 'cancelled', 'organizer'), ('published', 'cancelled', 'staff'),
        ('published', 'completed', 'organizer'), ('published', 'completed', 'system'))) THEN
      RAISE EXCEPTION 'VBX_INVALID_TRANSITION: event % cannot move from % to % as %', OLD.id, OLD.status, NEW.status, kind
        USING ERRCODE = '23514';
    END IF;
    IF NEW.status IN ('draft', 'cancelled') AND btrim(NEW.status_reason) = '' THEN
      RAISE EXCEPTION 'VBX_REASON_REQUIRED: a reason is required to unpublish or cancel' USING ERRCODE = '23514';
    END IF;
    IF NEW.status = 'completed' AND now() < NEW.ends_at THEN
      RAISE EXCEPTION 'VBX_EVENT_NOT_ENDED: event % ends at %', NEW.id, NEW.ends_at USING ERRCODE = '23514';
    END IF;
    IF NEW.status = 'published' THEN NEW.status_reason := ''; END IF;
  END IF;
  IF NEW.status <> 'published' THEN NEW.applications_open := false; END IF;
  RETURN NEW;
END
$fn$;

CREATE TRIGGER events_guard
  BEFORE INSERT OR UPDATE ON voxbazaar.events
  FOR EACH ROW EXECUTE FUNCTION voxbazaar.events_guard();

CREATE FUNCTION voxbazaar.events_record_status()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, voxbazaar, pg_temp
AS $fn$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NULL;
  END IF;
  INSERT INTO voxbazaar.event_status_history (event_id, from_status, to_status, actor, actor_type, reason)
  VALUES (NEW.id, CASE WHEN TG_OP = 'UPDATE' THEN OLD.status END, NEW.status,
    left(btrim(current_setting('vbx.actor', true)), 200), btrim(current_setting('vbx.actor_type', true)), left(NEW.status_reason, 500));
  RETURN NULL;
END
$fn$;

CREATE TRIGGER events_record_status
  AFTER INSERT OR UPDATE OF status ON voxbazaar.events
  FOR EACH ROW EXECUTE FUNCTION voxbazaar.events_record_status();

-- Privileges: vb_app reads and writes only the listed columns; ids, owners of rows, timestamps and history are never
-- writable by it. No DELETE anywhere. Nothing for vb_mailer or the Supabase API roles.
REVOKE ALL ON TABLE voxbazaar.event_organizers, voxbazaar.event_organizer_status_history, voxbazaar.events,
  voxbazaar.event_status_history FROM PUBLIC, vb_app;
REVOKE ALL ON SEQUENCE voxbazaar.event_organizer_status_history_id_seq, voxbazaar.event_status_history_id_seq FROM PUBLIC, vb_app;
GRANT SELECT ON TABLE voxbazaar.event_organizers, voxbazaar.event_organizer_status_history, voxbazaar.events,
  voxbazaar.event_status_history TO vb_app;
GRANT INSERT (id, user_id, public_name, contact_email, city, state, description) ON voxbazaar.event_organizers TO vb_app;
GRANT UPDATE (public_name, contact_email, city, state, description, status, status_reason) ON voxbazaar.event_organizers TO vb_app;
GRANT INSERT (id, organizer_id, slug, name, description, starts_at, ends_at, time_zone, city, state, venue_name, venue_address,
  public_venue_confirmed_at, public_venue_confirmed_by, capacity_booths, applications_close_at) ON voxbazaar.events TO vb_app;
GRANT UPDATE (slug, name, description, starts_at, ends_at, time_zone, city, state, venue_name, venue_address,
  public_venue_confirmed_at, public_venue_confirmed_by, status, status_reason, applications_open, applications_close_at,
  capacity_booths) ON voxbazaar.events TO vb_app;
REVOKE ALL ON FUNCTION voxbazaar.event_organizers_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION voxbazaar.event_organizers_record_status() FROM PUBLIC;
REVOKE ALL ON FUNCTION voxbazaar.events_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION voxbazaar.events_record_status() FROM PUBLIC;
REVOKE ALL ON FUNCTION voxbazaar.event_actor_valid(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION voxbazaar.event_actor_valid(text, text) TO vb_app;
