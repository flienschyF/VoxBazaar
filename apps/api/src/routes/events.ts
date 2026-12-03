// Event Bazaar routes (design: docs/proposals/EVENT_BAZAAR.md; schema: migrations 0015-0016).
//
// Scope of this module: organizers create and edit events, the public lists happening and coming-soon events, members
// apply for a booth, and organizers accept or reject applications and assign booths. Organizer onboarding
// (/api/events/organizer-applications) and the Marketplace Admin routes are separate work.
//
// Two rules shape every handler here:
//  * The actor passed to the store is always the authenticated user from the session, never anything from the request.
//  * An event the caller does not own answers 404, not 403, so organizer event ids cannot be probed. Ownership is
//    re-checked inside the same transaction as the write, so the event row lock covers the whole decision.
import { Router, notFound, fail, ok, type Ctx } from '../lib/http'
import type { Actor, EventStore, EventTransaction } from '../lib/event-store'
import {
  APPLICATION_DECISIONS, EVENT_STATUS_BY_ORGANIZER, applicationInput, boothDto, boothInput, eventInput,
  listingState, listingWhen, myApplication, newEventInput, organizerApplication, organizerEvent, paging,
  publicEvent, publicTenant, requestedStatus, rethrowEventError,
} from '../lib/events'

/** The authenticated member, as the routes need them. */
export interface SessionUser { id: string; role: string; shopId: string | null }
export interface EventDeps {
  store: EventStore
  /** Resolves the signed-in member, or fails 401. */
  requireMember(ctx: Ctx): Promise<SessionUser>
}

let cached: Promise<EventDeps> | null = null
/** The real dependencies, imported lazily so loading this module does not construct a database client. */
const realDeps = (): Promise<EventDeps> => (cached ??= (async () => {
  const [{ eventStore }, { requireUser }] = await Promise.all([import('../lib/event-store'), import('../lib/auth')])
  return { store: eventStore, requireMember: (ctx) => requireUser(ctx) as Promise<SessionUser> }
})())

const text = (v: unknown) => String(v ?? '').trim()
const reasonOf = (body: any) => text(body?.reason).slice(0, 500)

/**
 * An approved organizer record for the acting user, or 403. A member who is not an organizer is told they lack the
 * role (this reveals nothing about anyone else); a foreign *event* is a 404, handled by the scoped reads below.
 */
async function requireOrganizer(tx: EventTransaction, userId: string) {
  const organizer = await tx.organizerForUser(userId)
  if (!organizer) fail(403, 'FORBIDDEN', 'This area is for event organizers.')
  if (organizer!.status !== 'approved') fail(403, 'FORBIDDEN', 'This organizer account is not approved.')
  return organizer!
}

/** Runs `fn` in one actor-bound transaction and translates database refusals into the documented API errors. */
async function asOrganizer<T>(store: EventStore, userId: string, fn: (tx: EventTransaction, organizerId: string) => Promise<T>): Promise<T> {
  const actor: Actor = { id: userId, kind: 'organizer' }
  try {
    return await store.transaction(actor, async (tx) => fn(tx, (await requireOrganizer(tx, userId)).id))
  } catch (e) { rethrowEventError(e) }
}

async function asTenant<T>(store: EventStore, userId: string, fn: (tx: EventTransaction) => Promise<T>): Promise<T> {
  const actor: Actor = { id: userId, kind: 'tenant' }
  try {
    return await store.transaction(actor, fn)
  } catch (e) { rethrowEventError(e) }
}

export function eventRoutes(r: Router, injected?: EventDeps) {
  const deps = () => (injected ? Promise.resolve(injected) : realDeps())

  // ---------------- Public ----------------

  // Happening now (`when=now`), coming soon (`when=soon`) or both. Only published events are visible: a draft,
  // cancelled or unpublished event is absent here and 404 by slug, so the listing never confirms that it exists.
  r.get('/api/events', async (ctx) => {
    const { store } = await deps()
    const { limit, page, offset } = paging(ctx.query)
    const { rows, total } = await store.publishedEvents({ when: listingWhen(ctx.query), state: listingState(ctx.query), limit, offset })
    return ok(rows.map(publicEvent), { total, page, limit })
  })

  // Registered before '/api/events/:slug': both paths have three segments, and the router takes the first match.
  r.get('/api/events/my-applications', async (ctx) => {
    const { store, requireMember } = await deps()
    const user = await requireMember(ctx)
    const rows = await store.applicationsOfUser(user.id)
    return ok(rows.map(myApplication), { total: rows.length })
  })

  // The applicant withdraws their own pending application. Only their own id can be addressed: the row is looked up
  // by id *and* applicant, so another member's application id is a 404.
  r.patch('/api/events/my-applications/:id', async (ctx) => {
    const { store, requireMember } = await deps()
    const user = await requireMember(ctx)
    requestedStatus(ctx.body, ['withdrawn'] as const)
    return asTenant(store, user.id, async (tx) => {
      const application = await tx.application(ctx.params.id)
      if (!application || application.applicant_user_id !== user.id) notFound('Application')
      return myApplication(await tx.setApplicationStatus(application!.id, 'withdrawn', ''))
    })
  })

  r.get('/api/events/:slug', async (ctx) => {
    const { store } = await deps()
    const event = await store.publishedEventBySlug(ctx.params.slug)
    if (!event) notFound('Event')
    const tenants = await store.publicTenants(event!.id)
    return { event: { ...publicEvent(event!), boothCount: tenants.length }, tenants: tenants.map(publicTenant) }
  })

  // A member applies for a booth. Whether applications are open, whether the event is published, the one-open-
  // application rule and the three-attempts limit are all decided by the database under the event row lock.
  r.post('/api/events/:slug/applications', async (ctx) => {
    const { store, requireMember } = await deps()
    const user = await requireMember(ctx)
    const input = applicationInput(ctx.body)
    const event = await store.publishedEventBySlug(ctx.params.slug)
    if (!event) notFound('Event')
    return asTenant(store, user.id, async (tx) => {
      // A shop may be named only if the applicant owns it; this is also enforced by the guard.
      if (input.shop_id && !(await tx.shopOwnedBy(input.shop_id, user.id)))
        fail(422, 'VALIDATION_ERROR', 'Please check the highlighted fields.', [{ field: 'shopId', message: 'Choose one of your own shops' }])
      return myApplication(await tx.insertApplication({ event_id: event!.id, applicant_user_id: user.id, ...input }))
    })
  })

  // ---------------- Organizer ----------------

  r.get('/api/organizer/events', async (ctx) => {
    const { store, requireMember } = await deps()
    const user = await requireMember(ctx)
    const organizerId = await asOrganizer(store, user.id, async (_tx, id) => id)
    const rows = await store.organizerEvents(organizerId)
    return ok(rows.map(organizerEvent), { total: rows.length })
  })

  r.post('/api/organizer/events', async (ctx) => {
    const { store, requireMember } = await deps()
    const user = await requireMember(ctx)
    return asOrganizer(store, user.id, async (tx, organizerId) => {
      const suffix = Math.random().toString(36).slice(2, 8)
      return organizerEvent(await tx.insertEvent(newEventInput(ctx.body, organizerId, suffix)))
    })
  })

  r.put('/api/organizer/events/:id', async (ctx) => {
    const { store, requireMember } = await deps()
    const user = await requireMember(ctx)
    return asOrganizer(store, user.id, async (tx, organizerId) => {
      const existing = await tx.organizerEvent(organizerId, ctx.params.id)
      if (!existing) notFound('Event')
      return organizerEvent(await tx.updateEvent(existing!.id, eventInput(ctx.body, existing!), user.id))
    })
  })

  // Either a status change, or the application window. The database validates the transition and records it in
  // event_status_history with this actor.
  r.patch('/api/organizer/events/:id', async (ctx) => {
    const { store, requireMember } = await deps()
    const user = await requireMember(ctx)
    const wantsStatus = ctx.body?.status !== undefined
    const wantsWindow = ctx.body?.applicationsOpen !== undefined
    if (wantsStatus === wantsWindow)
      fail(422, 'VALIDATION_ERROR', 'Please check the highlighted fields.', [{ field: 'status', message: 'Send either a status or applicationsOpen' }])
    return asOrganizer(store, user.id, async (tx, organizerId) => {
      const existing = await tx.organizerEvent(organizerId, ctx.params.id)
      if (!existing) notFound('Event')
      if (wantsStatus) {
        const status = requestedStatus(ctx.body, EVENT_STATUS_BY_ORGANIZER)
        // The guard requires a reason to cancel; publishing clears it.
        return organizerEvent(await tx.setEventStatus(existing!.id, status, status === 'cancelled' ? reasonOf(ctx.body) : ''))
      }
      const close = ctx.body?.applicationsCloseAt === undefined || text(ctx.body?.applicationsCloseAt) === ''
        ? null : new Date(text(ctx.body.applicationsCloseAt))
      if (close && Number.isNaN(close.getTime()))
        fail(422, 'VALIDATION_ERROR', 'Please check the highlighted fields.', [{ field: 'applicationsCloseAt', message: 'Enter a valid date and time' }])
      return organizerEvent(await tx.setApplicationsOpen(existing!.id, ctx.body.applicationsOpen === true, close ? close.toISOString() : null))
    })
  })

  r.get('/api/organizer/events/:id/applications', async (ctx) => {
    const { store, requireMember } = await deps()
    const user = await requireMember(ctx)
    const status = text(ctx.query.get('status')) || null
    const eventId = await asOrganizer(store, user.id, async (tx, organizerId) => {
      const event = await tx.organizerEvent(organizerId, ctx.params.id)
      if (!event) notFound('Event')
      return event!.id
    })
    const rows = await store.eventApplications(eventId, status)
    return ok(rows.map(organizerApplication), { total: rows.length })
  })

  // Accept or reject. Capacity is checked by the database inside this transaction, under the event row lock, so two
  // simultaneous accepts cannot both take the last booth: one of them is refused with CAPACITY_REACHED.
  r.patch('/api/organizer/events/:id/applications/:applicationId', async (ctx) => {
    const { store, requireMember } = await deps()
    const user = await requireMember(ctx)
    const status = requestedStatus(ctx.body, APPLICATION_DECISIONS)
    return asOrganizer(store, user.id, async (tx, organizerId) => {
      const event = await tx.organizerEvent(organizerId, ctx.params.id)
      if (!event) notFound('Event')
      const application = await tx.application(ctx.params.applicationId)
      // An application of another event (or of another organizer's event) is a 404, not a 403.
      if (!application || application.event_id !== event!.id) notFound('Application')
      return organizerApplication(await tx.setApplicationStatus(application!.id, status, status === 'rejected' ? reasonOf(ctx.body) : ''))
    })
  })

  r.get('/api/organizer/events/:id/booths', async (ctx) => {
    const { store, requireMember } = await deps()
    const user = await requireMember(ctx)
    const eventId = await asOrganizer(store, user.id, async (tx, organizerId) => {
      const event = await tx.organizerEvent(organizerId, ctx.params.id)
      if (!event) notFound('Event')
      return event!.id
    })
    const rows = await store.eventBooths(eventId)
    return ok(rows.map(boothDto), { total: rows.length })
  })

  // Assign a booth to an accepted application. The duplicate-code and capacity rules are database indexes and guards,
  // so a race loses with BOOTH_TAKEN or CAPACITY_REACHED rather than overbooking.
  r.post('/api/organizer/events/:id/booths', async (ctx) => {
    const { store, requireMember } = await deps()
    const user = await requireMember(ctx)
    const input = boothInput(ctx.body)
    return asOrganizer(store, user.id, async (tx, organizerId) => {
      const event = await tx.organizerEvent(organizerId, ctx.params.id)
      if (!event) notFound('Event')
      const application = await tx.application(input.application_id)
      if (!application || application.event_id !== event!.id) notFound('Application')
      return boothDto(await tx.insertBooth({ ...input, event_id: event!.id }))
    })
  })

  r.patch('/api/organizer/events/:id/booths/:boothId', async (ctx) => {
    const { store, requireMember } = await deps()
    const user = await requireMember(ctx)
    const releasing = text(ctx.body?.status) !== ''
    if (releasing) requestedStatus(ctx.body, ['released'] as const)
    const patch = releasing
      ? { status: 'released' }
      : boothPatch(ctx.body)
    return asOrganizer(store, user.id, async (tx, organizerId) => {
      const event = await tx.organizerEvent(organizerId, ctx.params.id)
      if (!event) notFound('Event')
      const booth = await tx.booth(ctx.params.boothId)
      if (!booth || booth.event_id !== event!.id) notFound('Booth')
      return boothDto(await tx.updateBooth(booth!.id, patch))
    })
  })
}

/** `{ boothCode?, sellsDescription? }`; at least one, validated with the same rules as assignment. */
function boothPatch(body: any) {
  const code = text(body?.boothCode), sells = body?.sellsDescription
  if (!code && sells === undefined)
    fail(422, 'VALIDATION_ERROR', 'Please check the highlighted fields.', [{ field: 'boothCode', message: 'Send a booth code, a description or a released status' }])
  const checked = boothInput({ boothCode: code || 'A1', applicationId: 'placeholder', sellsDescription: sells ?? '' })
  return {
    ...(code ? { booth_code: checked.booth_code } : {}),
    ...(sells === undefined ? {} : { sells_description: checked.sells_description }),
  }
}
