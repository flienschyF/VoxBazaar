// An in-memory stand-in for the Event Bazaar tables of migrations 0015-0016, used by the offline endpoint tests.
//
// It is deliberately not a convenience double: it reproduces the parts of the database guards that the routes depend
// on — actor entitlement, per-event serialisation, the status-transition table, the capacity limit and the unique
// indexes — and it raises failures in the same shape the real driver does (a `VBX_*` message plus the SQLSTATE in
// `errno`, and `constraint` on a unique violation). That is what makes the route tests meaningful: the error mapping
// and the placement of each decision inside the transaction are exercised for real.
//
// What it cannot prove is that the SQL in 0015-0016 enforces these rules; that is what
// apps/api/test/event-bazaar.integration.ts does against a real cluster.
import type {
  Actor, ApplicationRow, BoothRow, EventRow, EventStore, EventTransaction, NewEvent,
} from '../../src/lib/event-store'

export interface FakeUser { id: string; status?: string; role?: string; staff_role?: string | null; full_name?: string; email?: string }
export interface FakeOrganizer { id: string; user_id: string; status?: string; public_name?: string }
export interface FakeShop { id: string; owner_id: string; slug?: string; name?: string; status?: string }

const dbError = (code: string, state: string, constraint?: string) =>
  Object.assign(new Error(`${code}: refused by the fake guard`), { errno: state, ...(constraint ? { constraint } : {}) })
const check = (code: string) => dbError(code, '23514')
const denied = (code: string) => dbError(code, '42501')
const unique = (constraint: string) => dbError('UNIQUE_VIOLATION', '23505', constraint)

const APPLICATION_TRANSITIONS: [string, string, string][] = [
  ['pending', 'accepted', 'organizer'], ['pending', 'accepted', 'staff'],
  ['pending', 'rejected', 'organizer'], ['pending', 'rejected', 'staff'],
  ['pending', 'withdrawn', 'tenant'],
  ['accepted', 'cancelled', 'tenant'], ['accepted', 'cancelled', 'organizer'], ['accepted', 'cancelled', 'staff'],
]
const EVENT_TRANSITIONS: [string, string, string][] = [
  ['draft', 'published', 'organizer'], ['published', 'draft', 'staff'],
  ['draft', 'cancelled', 'organizer'], ['draft', 'cancelled', 'staff'],
  ['published', 'cancelled', 'organizer'], ['published', 'cancelled', 'staff'],
  ['published', 'completed', 'organizer'], ['published', 'completed', 'system'],
]
const allows = (table: [string, string, string][], from: string, to: string, kind: string) =>
  table.some(([f, t, k]) => f === from && t === to && k === kind)

export interface FakeState {
  users: FakeUser[]; organizers: FakeOrganizer[]; shops: FakeShop[]
  events: EventRow[]; applications: ApplicationRow[]; booths: BoothRow[]
  /** Every actor a transaction was opened with, in order: the tests assert it is always the session user. */
  actors: Actor[]
  history: { table: string; id: string; from: string | null; to: string; actor: string; actor_type: string }[]
}

export interface FakeStore extends EventStore { state: FakeState; now: () => Date }

export function createFakeStore(seed: Partial<FakeState> = {}): FakeStore {
  const state: FakeState = {
    users: [], organizers: [], shops: [], events: [], applications: [], booths: [], actors: [], history: [],
    ...seed,
  }
  let ids = 0
  const nextId = (p: string) => `${p}_${String(++ids).padStart(16, '0')}`
  const now = () => new Date()
  const iso = () => now().toISOString()

  const user = (id: string) => state.users.find(u => u.id === id)
  const activeUser = (id: string) => { const u = user(id); return u && (u.status ?? 'active') === 'active' ? u : undefined }
  /** voxbazaar.event_actor_valid: the actor must exist, be active and hold the role for the action. */
  const actorValid = (a: Actor) => {
    if (a.kind === 'organizer' || a.kind === 'tenant') return !!activeUser(a.id)
    if (a.kind === 'staff') { const u = activeUser(a.id); return !!u && u.role === 'admin' && !!u.staff_role }
    if (a.kind === 'system') return /^system:[a-z0-9_-]{1,40}$/.test(a.id)
    return false
  }
  const organizerOf = (organizerId: string) => state.organizers.find(o => o.id === organizerId)
  const eventOf = (id: string) => state.events.find(e => e.id === id)
  const record = (table: string, id: string, from: string | null, to: string, a: Actor) =>
    state.history.push({ table, id, from, to, actor: a.id, actor_type: a.kind })

  // One transaction at a time, which is at least as strict as the row lock the guards take on the event. Each
  // transaction sees a snapshot it can roll back to, so a refused write leaves nothing behind.
  let queue: Promise<unknown> = Promise.resolve()

  const api = (actor: Actor): EventTransaction => {
    const requireActor = () => {
      if (!actor?.id || !actor.kind) throw check('VBX_ACTOR_REQUIRED')
      if (!actorValid(actor)) throw denied('VBX_ACTOR_NOT_AUTHORIZED')
    }
    /** The guards resolve the event's organizer and refuse a foreign one (which the routes turn into a 404). */
    const ownedEvent = (eventId: string) => {
      const event = eventOf(eventId)
      if (!event) throw denied('VBX_NOT_YOURS')
      const organizer = organizerOf(event.organizer_id)
      if (actor.kind === 'organizer' && (organizer?.user_id !== actor.id || (organizer?.status ?? 'approved') !== 'approved'))
        throw denied('VBX_NOT_YOURS')
      return event
    }
    const acceptedCount = (eventId: string) => state.applications.filter(a => a.event_id === eventId && a.status === 'accepted').length
    const assignedCount = (eventId: string) => state.booths.filter(b => b.event_id === eventId && b.status === 'assigned').length

    return {
      organizerForUser: async (userId) => {
        const o = state.organizers.find(x => x.user_id === userId)
        return o ? { id: o.id, status: o.status ?? 'approved' } : null
      },
      event: async (id) => eventOf(id) ?? null,
      organizerEvent: async (organizerId, eventId) =>
        state.events.find(e => e.id === eventId && e.organizer_id === organizerId) ?? null,

      insertEvent: async (e: NewEvent) => {
        requireActor()
        const organizer = organizerOf(e.organizer_id)
        if (actor.kind !== 'organizer') throw check('VBX_INVALID_EVENT')
        if (organizer?.user_id !== actor.id || (organizer?.status ?? 'approved') !== 'approved') throw denied('VBX_NOT_YOURS')
        if (state.events.some(x => x.slug === e.slug)) throw unique('events_slug_key')
        if (e.venue_address && !e.public_venue_confirmed) throw check('VBX_PUBLIC_VENUE_CONFIRMATION_REQUIRED')
        const row: EventRow = {
          id: nextId('evt'), organizer_id: e.organizer_id, slug: e.slug, name: e.name, description: e.description,
          starts_at: e.starts_at, ends_at: e.ends_at, time_zone: e.time_zone, city: e.city, state: e.state,
          venue_name: e.venue_name, venue_address: e.venue_address,
          public_venue_confirmed_at: e.public_venue_confirmed ? iso() : null,
          status: 'draft', status_reason: '', applications_open: false,
          applications_close_at: e.applications_close_at, capacity_booths: e.capacity_booths,
          created_at: iso(), updated_at: iso(),
        }
        state.events.push(row)
        record('events', row.id, null, 'draft', actor)
        return { ...row }
      },

      updateEvent: async (id, edit, actorId) => {
        requireActor()
        const event = ownedEvent(id)
        if (['cancelled', 'completed'].includes(event.status)) throw check('VBX_EVENT_NOT_EDITABLE')
        const addressChanged = edit.venue_address !== event.venue_address
        if (edit.venue_address && addressChanged && !edit.public_venue_confirmed) throw check('VBX_PUBLIC_VENUE_CONFIRMATION_REQUIRED')
        if (edit.public_venue_confirmed && actorId !== actor.id) throw check('VBX_CONFIRMATION_NOT_ATTRIBUTED')
        Object.assign(event, {
          name: edit.name, description: edit.description, starts_at: edit.starts_at, ends_at: edit.ends_at,
          time_zone: edit.time_zone, city: edit.city, state: edit.state, venue_name: edit.venue_name,
          venue_address: edit.venue_address, capacity_booths: edit.capacity_booths,
          applications_close_at: edit.applications_close_at, updated_at: iso(),
          public_venue_confirmed_at: edit.public_venue_confirmed ? iso() : event.public_venue_confirmed_at,
        })
        return { ...event }
      },

      setEventStatus: async (id, status, reason) => {
        requireActor()
        const event = ownedEvent(id)
        if (['cancelled', 'completed'].includes(event.status)) throw check('VBX_EVENT_NOT_EDITABLE')
        if (!allows(EVENT_TRANSITIONS, event.status, status, actor.kind)) throw check('VBX_INVALID_TRANSITION')
        if (['draft', 'cancelled'].includes(status) && !reason.trim()) throw check('VBX_REASON_REQUIRED')
        if (status === 'completed' && now() < new Date(event.ends_at)) throw check('VBX_EVENT_NOT_ENDED')
        const from = event.status
        Object.assign(event, { status, status_reason: status === 'published' ? '' : reason, updated_at: iso() })
        if (status !== 'published') event.applications_open = false
        record('events', event.id, from, status, actor)
        // The cascade of 0016: cancelling an event releases its assigned booths in the same transaction.
        if (status === 'cancelled')
          for (const b of state.booths.filter(b => b.event_id === event.id && b.status === 'assigned')) {
            b.status = 'released'; b.released_at = iso(); record('event_booths', b.id, 'assigned', 'released', actor)
          }
        return { ...event }
      },

      setApplicationsOpen: async (id, open, closeAt) => {
        requireActor()
        const event = ownedEvent(id)
        if (['cancelled', 'completed'].includes(event.status)) throw check('VBX_EVENT_NOT_EDITABLE')
        Object.assign(event, { applications_open: event.status === 'published' ? open : false, applications_close_at: closeAt, updated_at: iso() })
        return { ...event }
      },

      application: async (id) => state.applications.find(a => a.id === id) ?? null,

      insertApplication: async (a) => {
        requireActor()
        if (actor.kind !== 'tenant' || a.applicant_user_id !== actor.id) throw denied('VBX_NOT_YOURS')
        const event = eventOf(a.event_id)
        if (!event) throw denied('VBX_NOT_YOURS')
        if (event.status !== 'published' || !event.applications_open
          || now() >= new Date(event.applications_close_at ?? event.starts_at)) throw check('VBX_APPLICATIONS_CLOSED')
        if (a.shop_id && !state.shops.some(s => s.id === a.shop_id && s.owner_id === a.applicant_user_id)) throw denied('VBX_NOT_YOURS')
        const mine = state.applications.filter(x => x.event_id === a.event_id && x.applicant_user_id === a.applicant_user_id)
        if (mine.some(x => ['pending', 'accepted'].includes(x.status))) throw unique('event_tenant_applications_active_uq')
        if (mine.length >= 3) throw check('VBX_APPLICATION_LIMIT')
        const row: ApplicationRow = {
          id: nextId('eta'), event_id: a.event_id, applicant_user_id: a.applicant_user_id, shop_id: a.shop_id,
          sells_description: a.sells_description, status: 'pending', status_reason: '', created_at: iso(), decided_at: null,
        }
        state.applications.push(row)
        record('event_tenant_applications', row.id, null, 'pending', actor)
        return { ...row }
      },

      setApplicationStatus: async (id, status, reason) => {
        requireActor()
        const application = state.applications.find(a => a.id === id)
        if (!application) throw denied('VBX_NOT_YOURS')
        const event = ownedEvent(application.event_id)
        if (actor.kind === 'tenant' && application.applicant_user_id !== actor.id) throw denied('VBX_NOT_YOURS')
        if (['rejected', 'withdrawn', 'cancelled'].includes(application.status)) throw check('VBX_APPLICATION_CLOSED')
        if (!allows(APPLICATION_TRANSITIONS, application.status, status, actor.kind)) throw check('VBX_INVALID_TRANSITION')
        if ((status === 'rejected' || (status === 'cancelled' && actor.kind !== 'tenant')) && !reason.trim())
          throw check('VBX_REASON_REQUIRED')
        if (status === 'accepted') {
          if (event.status !== 'published') throw check('VBX_EVENT_NOT_PUBLISHED')
          // The capacity limit, counted the way the guard counts it under the event row lock.
          if (event.capacity_booths != null && acceptedCount(event.id) >= event.capacity_booths) throw check('VBX_CAPACITY_REACHED')
        }
        const from = application.status
        Object.assign(application, { status, status_reason: reason, updated_at: iso() })
        if (['accepted', 'rejected'].includes(status)) application.decided_at = iso()
        record('event_tenant_applications', application.id, from, status, actor)
        if (from === 'accepted' && status === 'cancelled')
          for (const b of state.booths.filter(b => b.application_id === application.id && b.status === 'assigned')) {
            b.status = 'released'; b.released_at = iso(); record('event_booths', b.id, 'assigned', 'released', actor)
          }
        return { ...application }
      },

      booth: async (id) => state.booths.find(b => b.id === id) ?? null,

      insertBooth: async (b) => {
        requireActor()
        const event = ownedEvent(b.event_id)
        const application = state.applications.find(a => a.id === b.application_id)
        if (!['organizer', 'staff'].includes(actor.kind)) throw check('VBX_INVALID_BOOTH')
        if (event.status !== 'published' || application?.status !== 'accepted') throw check('VBX_INVALID_BOOTH')
        if (event.capacity_booths != null && assignedCount(event.id) >= event.capacity_booths) throw check('VBX_CAPACITY_REACHED')
        if (state.booths.some(x => x.event_id === b.event_id && x.booth_code === b.booth_code && x.status === 'assigned'))
          throw unique('event_booths_code_uq')
        if (state.booths.some(x => x.application_id === b.application_id && x.status === 'assigned'))
          throw unique('event_booths_application_uq')
        const row: BoothRow = {
          id: nextId('bth'), event_id: b.event_id, application_id: b.application_id, booth_code: b.booth_code,
          sells_description: b.sells_description, status: 'assigned', assigned_at: iso(), released_at: null,
        }
        state.booths.push(row)
        record('event_booths', row.id, null, 'assigned', actor)
        return { ...row }
      },

      updateBooth: async (id, patch) => {
        requireActor()
        const booth = state.booths.find(b => b.id === id)
        if (!booth) throw denied('VBX_NOT_YOURS')
        ownedEvent(booth.event_id)
        if (booth.status === 'released') throw check('VBX_BOOTH_RELEASED')
        if (!['organizer', 'staff'].includes(actor.kind)) throw denied('VBX_NOT_YOURS')
        if (patch.booth_code && patch.booth_code !== booth.booth_code
          && state.booths.some(x => x.event_id === booth.event_id && x.booth_code === patch.booth_code && x.status === 'assigned'))
          throw unique('event_booths_code_uq')
        if (patch.status && patch.status !== 'released') throw check('VBX_INVALID_TRANSITION')
        const from = booth.status
        if (patch.booth_code) booth.booth_code = patch.booth_code
        if (patch.sells_description !== undefined) booth.sells_description = patch.sells_description
        if (patch.status === 'released') { booth.status = 'released'; booth.released_at = iso(); record('event_booths', booth.id, from, 'released', actor) }
        return { ...booth }
      },

      shopOwnedBy: async (shopId, userId) => state.shops.some(s => s.id === shopId && s.owner_id === userId),
    }
  }

  const withEvent = (e: EventRow) => ({
    ...e,
    organizer_public_name: organizerOf(e.organizer_id)?.public_name ?? 'Organizer',
    booth_count: state.booths.filter(b => b.event_id === e.id && b.status === 'assigned').length,
  })

  return {
    state,
    now,
    transaction: (actor, fn) => {
      state.actors.push({ ...actor })
      const run = async () => {
        const snapshot = {
          events: state.events.map(e => ({ ...e })), applications: state.applications.map(a => ({ ...a })),
          booths: state.booths.map(b => ({ ...b })), history: [...state.history],
        }
        try { return await fn(api(actor)) }
        catch (e) { Object.assign(state, snapshot); throw e }
      }
      // Serialise: the result is chained so two concurrent callers cannot interleave their reads and writes.
      const result = queue.then(run, run)
      queue = result.then(() => undefined, () => undefined)
      return result
    },

    publishedEvents: async ({ when, state: st, limit, offset }) => {
      const n = now()
      const all = state.events.filter(e => e.status === 'published')
        .filter(e => when === 'now' ? new Date(e.starts_at) <= n && new Date(e.ends_at) > n
          : when === 'soon' ? new Date(e.starts_at) > n : new Date(e.ends_at) > n)
        .filter(e => (st ? e.state === st : true))
        .sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)) || a.id.localeCompare(b.id))
      return { rows: all.slice(offset, offset + limit).map(withEvent), total: all.length }
    },

    publishedEventBySlug: async (slug) => {
      const e = state.events.find(x => x.slug === slug && x.status === 'published')
      return e ? withEvent(e) : null
    },

    publicTenants: async (eventId) => state.booths
      .filter(b => b.event_id === eventId && b.status === 'assigned')
      .filter(b => state.applications.find(a => a.id === b.application_id)?.status === 'accepted')
      .sort((a, b) => a.booth_code.localeCompare(b.booth_code))
      .map(b => {
        const application = state.applications.find(a => a.id === b.application_id)!
        const shop = state.shops.find(s => s.id === application.shop_id && (s.status ?? 'approved') === 'approved')
        return { booth_code: b.booth_code, sells_description: b.sells_description, shop_slug: shop?.slug ?? null, shop_name: shop?.name ?? null }
      }),

    organizerEvents: async (organizerId) => state.events.filter(e => e.organizer_id === organizerId).map(withEvent),

    eventApplications: async (eventId, status) => state.applications
      .filter(a => a.event_id === eventId && (status ? a.status === status : true))
      .map(a => {
        const u = user(a.applicant_user_id)
        const shop = state.shops.find(s => s.id === a.shop_id)
        return { ...a, applicant_name: u?.full_name ?? 'Member', applicant_email: u?.email ?? 'member@example.test', shop_slug: shop?.slug ?? null, shop_name: shop?.name ?? null }
      }),

    eventBooths: async (eventId) => state.booths.filter(b => b.event_id === eventId).map(b => {
      const a = state.applications.find(x => x.id === b.application_id)
      return { ...b, applicant_name: user(a?.applicant_user_id ?? '')?.full_name ?? 'Member' }
    }),

    applicationsOfUser: async (userId) => state.applications.filter(a => a.applicant_user_id === userId).map(a => {
      const e = eventOf(a.event_id)!
      return { ...a, event_slug: e.slug, event_name: e.name, event_starts_at: e.starts_at, event_time_zone: e.time_zone, booth_code: state.booths.find(b => b.application_id === a.id && b.status === 'assigned')?.booth_code ?? null }
    }),
  }
}
