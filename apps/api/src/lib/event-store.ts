// Event Bazaar data access (migrations 0015-0016; design docs/proposals/EVENT_BAZAAR.md).
//
// Every write goes through `transaction(actor, fn)`. The actor is a value the caller derives from the authenticated
// session and is written to `vbx.actor` / `vbx.actor_type` with set_config(..., true), so it is transaction-local and
// cannot leak into another request's transaction. There is deliberately no way to open a write transaction without an
// actor, and no method accepts an actor from request input: the database guards in 0015-0016 refuse any write whose
// actor is missing, inactive or not entitled, so an actor taken from a request body could never be trusted anyway.
//
// Capacity and status flow are enforced by the database (the guards lock the event row FOR UPDATE and count accepted
// applications and assigned booths under that lock). This module does not re-implement those rules; it only runs each
// multi-statement operation inside one transaction so the lock covers the whole decision.
import { sql, uid, type Tx } from './db'

export type ActorKind = 'organizer' | 'tenant' | 'staff' | 'system'
/** Who is acting, as established from the session (never from request input). */
export interface Actor { id: string; kind: ActorKind }

export interface EventRow {
  id: string; organizer_id: string; slug: string; name: string; description: string
  starts_at: string | Date; ends_at: string | Date; time_zone: string; city: string; state: string
  venue_name: string; venue_address: string; public_venue_confirmed_at: string | Date | null
  status: string; status_reason: string; applications_open: boolean
  applications_close_at: string | Date | null; capacity_booths: number | null
  created_at: string | Date; updated_at: string | Date
}
export interface ApplicationRow {
  id: string; event_id: string; applicant_user_id: string; shop_id: string | null
  sells_description: string; status: string; status_reason: string
  created_at: string | Date; decided_at: string | Date | null
}
export interface BoothRow {
  id: string; event_id: string; application_id: string; booth_code: string
  sells_description: string; status: string; assigned_at: string | Date; released_at: string | Date | null
}
export interface NewEvent {
  organizer_id: string; slug: string; name: string; description: string
  starts_at: string; ends_at: string; time_zone: string; city: string; state: string
  venue_name: string; venue_address: string; public_venue_confirmed: boolean
  capacity_booths: number | null; applications_close_at: string | null
}
/** Fields an organizer may change on an event. `public_venue_confirmed` re-confirms a changed address. */
export type EventEdit = Omit<NewEvent, 'organizer_id' | 'slug'>

export interface EventTransaction {
  /** The approved organizer record of a user, or null. Organizer routes resolve ownership through this. */
  organizerForUser(userId: string): Promise<{ id: string; status: string } | null>
  event(id: string): Promise<EventRow | null>
  /** Scoped read: an event of this organizer only, so a foreign id is indistinguishable from a missing one. */
  organizerEvent(organizerId: string, eventId: string): Promise<EventRow | null>
  insertEvent(event: NewEvent): Promise<EventRow>
  updateEvent(id: string, edit: EventEdit, actorId: string): Promise<EventRow>
  setEventStatus(id: string, status: string, reason: string): Promise<EventRow>
  setApplicationsOpen(id: string, open: boolean, closeAt: string | null): Promise<EventRow>
  application(id: string): Promise<ApplicationRow | null>
  insertApplication(a: { event_id: string; applicant_user_id: string; shop_id: string | null; sells_description: string }): Promise<ApplicationRow>
  setApplicationStatus(id: string, status: string, reason: string): Promise<ApplicationRow>
  booth(id: string): Promise<BoothRow | null>
  insertBooth(b: { event_id: string; application_id: string; booth_code: string; sells_description: string }): Promise<BoothRow>
  updateBooth(id: string, patch: { booth_code?: string; sells_description?: string; status?: string }): Promise<BoothRow>
  shopOwnedBy(shopId: string, userId: string): Promise<boolean>
}

export interface EventStore {
  /** The only way to write. `actor` comes from the session; it is set transaction-local for the whole callback. */
  transaction<T>(actor: Actor, fn: (tx: EventTransaction) => Promise<T>): Promise<T>
  /** Published events for the public listing. `when` selects currently running or upcoming events. */
  publishedEvents(filter: { when: 'now' | 'soon' | 'all'; state: string | null; limit: number; offset: number }): Promise<{ rows: (EventRow & { organizer_public_name: string; booth_count: number })[]; total: number }>
  publishedEventBySlug(slug: string): Promise<(EventRow & { organizer_public_name: string }) | null>
  /** Assigned booths of a published event, with the tenant's shop for the public tenant list. */
  publicTenants(eventId: string): Promise<{ booth_code: string; sells_description: string; shop_slug: string | null; shop_name: string | null }[]>
  organizerEvents(organizerId: string): Promise<(EventRow & { booth_count: number })[]>
  eventApplications(eventId: string, status: string | null): Promise<(ApplicationRow & { applicant_name: string; applicant_email: string; shop_slug: string | null; shop_name: string | null })[]>
  eventBooths(eventId: string): Promise<(BoothRow & { applicant_name: string })[]>
  applicationsOfUser(userId: string): Promise<(ApplicationRow & { event_slug: string; event_name: string; event_starts_at: string | Date; event_time_zone: string; booth_code: string | null })[]>
}

const EVENT_COLUMNS = () => sql`e.id, e.organizer_id, e.slug, e.name, e.description, e.starts_at, e.ends_at, e.time_zone,
  e.city, e.state, e.venue_name, e.venue_address, e.public_venue_confirmed_at, e.status, e.status_reason,
  e.applications_open, e.applications_close_at, e.capacity_booths, e.created_at, e.updated_at`

const BOOTH_COUNT = () => sql`(select count(*) from event_booths b where b.event_id = e.id and b.status = 'assigned')::int as booth_count`

const one = <T>(rows: any[]): T => rows[0] as T

/** The transaction-scoped methods, bound to one connection that already carries the actor settings. */
function transactionApi(tx: Tx): EventTransaction {
  return {
    organizerForUser: async (userId) =>
      one(await tx`select id, status from event_organizers where user_id = ${userId}`) ?? null,
    event: async (id) => one<EventRow>(await tx`select ${EVENT_COLUMNS()} from events e where e.id = ${id}`) ?? null,
    organizerEvent: async (organizerId, eventId) =>
      one<EventRow>(await tx`select ${EVENT_COLUMNS()} from events e where e.id = ${eventId} and e.organizer_id = ${organizerId}`) ?? null,
    insertEvent: async (e) => one<EventRow>(await tx`insert into events as e
      (id, organizer_id, slug, name, description, starts_at, ends_at, time_zone, city, state, venue_name, venue_address,
       public_venue_confirmed_at, public_venue_confirmed_by, capacity_booths, applications_close_at)
      values (${uid('evt')}, ${e.organizer_id}, ${e.slug}, ${e.name}, ${e.description}, ${e.starts_at}, ${e.ends_at},
       ${e.time_zone}, ${e.city}, ${e.state}, ${e.venue_name}, ${e.venue_address},
       ${e.public_venue_confirmed ? sql`now()` : null},
       ${e.public_venue_confirmed ? sql`current_setting('vbx.actor', true)` : null},
       ${e.capacity_booths}, ${e.applications_close_at})
      returning ${EVENT_COLUMNS()}`),
    // A changed address needs a fresh confirmation; the guard refuses the update otherwise. The confirmation is
    // attributed to the acting user, which the guard also checks, so it can never name someone else.
    updateEvent: async (id, e, actorId) => one<EventRow>(await tx`update events e set
      name = ${e.name}, description = ${e.description}, starts_at = ${e.starts_at}, ends_at = ${e.ends_at},
      time_zone = ${e.time_zone}, city = ${e.city}, state = ${e.state}, venue_name = ${e.venue_name},
      venue_address = ${e.venue_address}, capacity_booths = ${e.capacity_booths},
      applications_close_at = ${e.applications_close_at},
      public_venue_confirmed_at = ${e.public_venue_confirmed ? sql`now()` : null},
      public_venue_confirmed_by = ${e.public_venue_confirmed ? actorId : null}
      where e.id = ${id} returning ${EVENT_COLUMNS()}`),
    setEventStatus: async (id, status, reason) => one<EventRow>(await tx`update events e
      set status = ${status}, status_reason = ${reason} where e.id = ${id} returning ${EVENT_COLUMNS()}`),
    setApplicationsOpen: async (id, open, closeAt) => one<EventRow>(await tx`update events e
      set applications_open = ${open}, applications_close_at = ${closeAt} where e.id = ${id} returning ${EVENT_COLUMNS()}`),
    application: async (id) => one<ApplicationRow>(await tx`select id, event_id, applicant_user_id, shop_id,
      sells_description, status, status_reason, created_at, decided_at from event_tenant_applications where id = ${id}`) ?? null,
    insertApplication: async (a) => one<ApplicationRow>(await tx`insert into event_tenant_applications
      (id, event_id, applicant_user_id, shop_id, sells_description)
      values (${uid('eta')}, ${a.event_id}, ${a.applicant_user_id}, ${a.shop_id}, ${a.sells_description})
      returning id, event_id, applicant_user_id, shop_id, sells_description, status, status_reason, created_at, decided_at`),
    setApplicationStatus: async (id, status, reason) => one<ApplicationRow>(await tx`update event_tenant_applications
      set status = ${status}, status_reason = ${reason} where id = ${id}
      returning id, event_id, applicant_user_id, shop_id, sells_description, status, status_reason, created_at, decided_at`),
    booth: async (id) => one<BoothRow>(await tx`select id, event_id, application_id, booth_code, sells_description,
      status, assigned_at, released_at from event_booths where id = ${id}`) ?? null,
    insertBooth: async (b) => one<BoothRow>(await tx`insert into event_booths
      (id, event_id, application_id, booth_code, sells_description)
      values (${uid('bth')}, ${b.event_id}, ${b.application_id}, ${b.booth_code}, ${b.sells_description})
      returning id, event_id, application_id, booth_code, sells_description, status, assigned_at, released_at`),
    updateBooth: async (id, patch) => one<BoothRow>(await tx`update event_booths set
      booth_code = coalesce(${patch.booth_code ?? null}, booth_code),
      sells_description = coalesce(${patch.sells_description ?? null}, sells_description),
      status = coalesce(${patch.status ?? null}, status)
      where id = ${id}
      returning id, event_id, application_id, booth_code, sells_description, status, assigned_at, released_at`),
    shopOwnedBy: async (shopId, userId) =>
      !!one(await tx`select 1 as ok from shops where id = ${shopId} and owner_id = ${userId}`),
  }
}

export const eventStore: EventStore = {
  transaction: (actor, fn) => sql.begin(async (raw: Tx) => {
    // Transaction-local (the third argument): the setting is discarded at COMMIT or ROLLBACK, so a pooled connection
    // never carries one request's actor into the next. Both are set before any statement of the operation runs.
    await raw`select set_config('vbx.actor', ${actor.id}, true), set_config('vbx.actor_type', ${actor.kind}, true)`
    return fn(transactionApi(raw))
  }),

  publishedEvents: async ({ when, state, limit, offset }) => {
    const window = when === 'now' ? sql`and e.starts_at <= now() and e.ends_at > now()`
      : when === 'soon' ? sql`and e.starts_at > now()` : sql`and e.ends_at > now()`
    const where = sql`e.status = 'published' ${window} ${state ? sql`and e.state = ${state}` : sql``}`
    const rows = await sql`select ${EVENT_COLUMNS()}, o.public_name as organizer_public_name, ${BOOTH_COUNT()}
      from events e join event_organizers o on o.id = e.organizer_id
      where ${where} order by e.starts_at, e.id limit ${limit} offset ${offset}`
    const [{ total }] = await sql`select count(*)::int as total from events e where ${where}`
    return { rows: rows as any, total }
  },

  publishedEventBySlug: async (slug) =>
    one(await sql`select ${EVENT_COLUMNS()}, o.public_name as organizer_public_name
      from events e join event_organizers o on o.id = e.organizer_id
      where e.slug = ${slug} and e.status = 'published'`) ?? null,

  publicTenants: async (eventId) =>
    await sql`select b.booth_code, b.sells_description, s.slug as shop_slug, s.name as shop_name
      from event_booths b
      join event_tenant_applications a on a.id = b.application_id
      left join shops s on s.id = a.shop_id and s.status = 'approved'
      where b.event_id = ${eventId} and b.status = 'assigned' and a.status = 'accepted'
      order by b.booth_code` as any,

  organizerEvents: async (organizerId) =>
    await sql`select ${EVENT_COLUMNS()}, ${BOOTH_COUNT()} from events e
      where e.organizer_id = ${organizerId} order by e.created_at desc` as any,

  eventApplications: async (eventId, status) =>
    await sql`select a.id, a.event_id, a.applicant_user_id, a.shop_id, a.sells_description, a.status, a.status_reason,
      a.created_at, a.decided_at, u.full_name as applicant_name, u.email as applicant_email,
      s.slug as shop_slug, s.name as shop_name
      from event_tenant_applications a
      join users u on u.id = a.applicant_user_id
      left join shops s on s.id = a.shop_id
      where a.event_id = ${eventId} ${status ? sql`and a.status = ${status}` : sql``}
      order by a.created_at desc` as any,

  eventBooths: async (eventId) =>
    await sql`select b.id, b.event_id, b.application_id, b.booth_code, b.sells_description, b.status, b.assigned_at,
      b.released_at, u.full_name as applicant_name
      from event_booths b
      join event_tenant_applications a on a.id = b.application_id
      join users u on u.id = a.applicant_user_id
      where b.event_id = ${eventId} order by b.booth_code` as any,

  applicationsOfUser: async (userId) =>
    await sql`select a.id, a.event_id, a.applicant_user_id, a.shop_id, a.sells_description, a.status, a.status_reason,
      a.created_at, a.decided_at, e.slug as event_slug, e.name as event_name, e.starts_at as event_starts_at,
      e.time_zone as event_time_zone,
      (select b.booth_code from event_booths b where b.application_id = a.id and b.status = 'assigned') as booth_code
      from event_tenant_applications a join events e on e.id = a.event_id
      where a.applicant_user_id = ${userId} order by a.created_at desc` as any,
}
