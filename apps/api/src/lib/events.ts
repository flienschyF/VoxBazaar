// Event Bazaar service rules: input validation, DTO shapes and the mapping from database guard errors to the API
// contract. The database (migrations 0015-0016) is the authority on status flow, capacity and ownership; this module
// validates what it can answer cheaply and translates every refusal into the documented code.
import { US_STATES, slugify } from '@voxbazaar/shared'
import { ApiError, fail, invalid, type ErrorDetail } from './http'
import { contractError, databaseSqlState, type ContractErrors } from './database-errors'
import type { ApplicationRow, BoothRow, EventEdit, EventRow, NewEvent } from './event-store'

const text = (v: unknown) => String(v ?? '').trim()
const MAX = { name: 140, description: 4000, city: 80, venueName: 160, venueAddress: 200, sells: 1000 }

/**
 * Database refusals, keyed by `SQLSTATE:VBX_CODE` (see database-errors.ts).
 *
 * `VBX_NOT_YOURS` becomes **404**, never 403: an organizer must not be able to tell a foreign event id from a
 * non-existent one (owner confirmation of 2026-11-30, EVENT_BAZAAR.md section 4). `VBX_ACTOR_NOT_AUTHORIZED` is a
 * 403, because it is the caller's own entitlement that is missing, which reveals nothing about another tenant.
 */
export const EVENT_DB_ERRORS: ContractErrors = {
  '42501:VBX_NOT_YOURS': { status: 404, code: 'NOT_FOUND', message: 'Event not found' },
  '42501:VBX_ACTOR_NOT_AUTHORIZED': { status: 403, code: 'FORBIDDEN', message: 'You do not have permission for this action.' },
  '42501:VBX_ORGANIZER_SUSPENDED': { status: 403, code: 'FORBIDDEN', message: 'This organizer account is suspended.' },
  '23514:VBX_INVALID_TRANSITION': { status: 409, code: 'INVALID_TRANSITION', message: 'That status change is not allowed from the current status.' },
  '23514:VBX_EVENT_NOT_EDITABLE': { status: 409, code: 'EVENT_NOT_EDITABLE', message: 'A cancelled or completed event can no longer be changed.' },
  '23514:VBX_APPLICATIONS_CLOSED': { status: 409, code: 'APPLICATIONS_CLOSED', message: 'This event is not taking booth applications.' },
  '23514:VBX_APPLICATION_CLOSED': { status: 409, code: 'APPLICATION_CLOSED', message: 'This application has already been decided.' },
  '23514:VBX_APPLICATION_LOCKED': { status: 409, code: 'APPLICATION_LOCKED', message: 'An application can only be changed while it is pending.' },
  '23514:VBX_APPLICATION_LIMIT': { status: 409, code: 'APPLICATION_LIMIT', message: 'You have already applied three times for this event.' },
  '23514:VBX_CAPACITY_REACHED': { status: 409, code: 'CAPACITY_REACHED', message: 'This event has no booths left.' },
  '23514:VBX_EVENT_NOT_PUBLISHED': { status: 409, code: 'EVENT_NOT_PUBLISHED', message: 'The event must be published for this action.' },
  '23514:VBX_BOOTH_RELEASED': { status: 409, code: 'BOOTH_RELEASED', message: 'This booth has already been released.' },
  '23514:VBX_SLUG_LOCKED': { status: 409, code: 'SLUG_LOCKED', message: 'The web address of a published event cannot change.' },
  '23514:VBX_INVALID_BOOTH': { status: 409, code: 'INVALID_BOOTH', message: 'A booth goes to an accepted application of a published event.' },
  '23514:VBX_REASON_REQUIRED': { status: 422, code: 'REASON_REQUIRED', message: 'Please give a reason.', field: 'reason' },
  '23514:VBX_PUBLIC_VENUE_CONFIRMATION_REQUIRED': { status: 422, code: 'PUBLIC_VENUE_CONFIRMATION_REQUIRED', message: 'Confirm that this is a public venue, not a private home.', field: 'publicVenueConfirmed' },
  '23514:VBX_CONFIRMATION_NOT_ATTRIBUTED': { status: 422, code: 'PUBLIC_VENUE_CONFIRMATION_REQUIRED', message: 'Confirm that this is a public venue, not a private home.', field: 'publicVenueConfirmed' },
  '23514:VBX_INVALID_TIME_ZONE': { status: 422, code: 'VALIDATION_ERROR', message: 'Please check the highlighted fields.', field: 'timeZone' },
  '23514:VBX_EVENT_NOT_ENDED': { status: 409, code: 'EVENT_NOT_ENDED', message: 'An event can only be completed after it has ended.' },
  '23514:VBX_INVALID_EVENT': { status: 422, code: 'VALIDATION_ERROR', message: 'Please check the highlighted fields.' },
  '23514:VBX_INVALID_APPLICATION': { status: 422, code: 'VALIDATION_ERROR', message: 'Please check the highlighted fields.' },
}
/** Unique indexes of 0016, by constraint name, so a race loses with the same code the pre-check would have returned. */
const UNIQUE_CONFLICTS: Record<string, { status: number; code: string; message: string }> = {
  event_tenant_applications_active_uq: { status: 409, code: 'ALREADY_APPLIED', message: 'You already have an open application for this event.' },
  event_booths_code_uq: { status: 409, code: 'BOOTH_TAKEN', message: 'That booth code is already in use for this event.' },
  event_booths_application_uq: { status: 409, code: 'BOOTH_TAKEN', message: 'This applicant already has a booth at this event.' },
  events_slug_key: { status: 409, code: 'SLUG_TAKEN', message: 'An event with that web address already exists.' },
}

/**
 * Re-throws a database refusal as the documented API error. Anything unrecognised is re-thrown unchanged so it becomes
 * a 500 and is logged, rather than being reported to the client as a plausible-looking client error.
 */
export function rethrowEventError(error: unknown): never {
  // An ApiError is this module's own decision (a 404 for a foreign id, a 422 for bad input) and already final. It also
  // carries a `code` property, which the SQLSTATE sniffing below would otherwise try to interpret.
  if (error instanceof ApiError) throw error
  const constraint = (error as any)?.constraint ?? (error as any)?.constraint_name
  if (databaseSqlState(error) === '23505' && typeof constraint === 'string' && UNIQUE_CONFLICTS[constraint]) {
    const c = UNIQUE_CONFLICTS[constraint]
    throw new ApiError(c.status, c.code, c.message)
  }
  const mapped = contractError(error, EVENT_DB_ERRORS)
  if (!mapped) throw error
  if (mapped.status === 422 && mapped.code === 'VALIDATION_ERROR' && mapped.field)
    invalid([{ field: mapped.field, message: mapped.message }])
  const details: ErrorDetail[] | undefined = mapped.field ? [{ field: mapped.field, message: mapped.message }] : undefined
  throw new ApiError(mapped.status, mapped.code, mapped.message, details)
}

const isoOrNull = (v: unknown): string | null => {
  const s = text(v)
  if (!s) return null
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

/**
 * Validates an event body. The time zone is only shape-checked here; the database verifies it against
 * pg_timezone_names, which is the single source of truth for which zones exist.
 */
export function eventInput(body: any, existing?: EventRow): EventEdit {
  const details: ErrorDetail[] = []
  const name = text(body?.name), description = text(body?.description)
  const city = text(body?.city), state = text(body?.state).toUpperCase()
  const timeZone = text(body?.timeZone)
  const venueName = text(body?.venueName), venueAddress = text(body?.venueAddress)
  const startsAt = isoOrNull(body?.startsAt), endsAt = isoOrNull(body?.endsAt)
  const add = (field: string, message: string) => details.push({ field, message })

  if (name.length < 2 || name.length > MAX.name) add('name', `Use 2 to ${MAX.name} characters`)
  if (description.length > MAX.description) add('description', `Use at most ${MAX.description} characters`)
  if (!startsAt) add('startsAt', 'Enter a valid date and time')
  if (!endsAt) add('endsAt', 'Enter a valid date and time')
  if (startsAt && endsAt && new Date(endsAt) <= new Date(startsAt)) add('endsAt', 'The end must be after the start')
  if (!/^[A-Za-z][A-Za-z0-9_+./-]{1,63}$/.test(timeZone)) add('timeZone', 'Enter an IANA time zone name, for example America/New_York')
  if (!city || city.length > MAX.city) add('city', `Use 1 to ${MAX.city} characters`)
  if (!US_STATES[state]) add('state', 'Choose a US state')
  if (venueName.length > MAX.venueName) add('venueName', `Use at most ${MAX.venueName} characters`)
  if (venueAddress.length > MAX.venueAddress) add('venueAddress', `Use at most ${MAX.venueAddress} characters`)
  // A public street address is published, so it only exists together with a venue name and an explicit confirmation
  // that it is not a private home (rule 7: a seller's home address is never public).
  if (venueAddress && !venueName) add('venueName', 'A venue name is required with an address')

  const confirmed = body?.publicVenueConfirmed === true
  const addressChanged = !existing || venueAddress !== existing.venue_address
  if (venueAddress && addressChanged && !confirmed)
    details.push({ field: 'publicVenueConfirmed', message: 'Confirm that this is a public venue, not a private home' })

  const capacityRaw = body?.capacityBooths
  let capacity: number | null = null
  if (capacityRaw !== undefined && capacityRaw !== null && text(capacityRaw) !== '') {
    capacity = Number(capacityRaw)
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 10000) { add('capacityBooths', 'Enter a whole number from 1 to 10000'); capacity = null }
  }
  const closeAt = body?.applicationsCloseAt === undefined || text(body?.applicationsCloseAt) === '' ? null : isoOrNull(body?.applicationsCloseAt)
  if (body?.applicationsCloseAt !== undefined && text(body?.applicationsCloseAt) !== '' && !closeAt) add('applicationsCloseAt', 'Enter a valid date and time')
  if (closeAt && startsAt && new Date(closeAt) > new Date(startsAt)) add('applicationsCloseAt', 'Applications must close by the time the event starts')

  if (details.length) invalid(details)
  return {
    name, description, starts_at: startsAt!, ends_at: endsAt!, time_zone: timeZone, city, state,
    venue_name: venueName, venue_address: venueAddress,
    // Keep an unchanged address's existing confirmation; the guard refuses a new one that does not name the actor.
    public_venue_confirmed: !!venueAddress && (addressChanged ? confirmed : false),
    capacity_booths: capacity, applications_close_at: closeAt,
  }
}

/** A new event's slug: derived from the name, with a short suffix so two events of the same name can coexist. */
export const eventSlug = (name: string, suffix: string) => {
  const base = slugify(name) || 'event'
  return `${base}-${suffix}`.slice(0, 80).replace(/-+$/, '')
}

export function newEventInput(body: any, organizerId: string, suffix: string): NewEvent {
  const edit = eventInput(body)
  return { ...edit, organizer_id: organizerId, slug: eventSlug(edit.name, suffix) }
}

/** `{ sellsDescription, shopId? }` for a booth application. */
export function applicationInput(body: any): { sells_description: string; shop_id: string | null } {
  const sells = text(body?.sellsDescription)
  if (sells.length < 2 || sells.length > MAX.sells) invalid([{ field: 'sellsDescription', message: `Use 2 to ${MAX.sells} characters` }])
  const shopId = text(body?.shopId) || null
  return { sells_description: sells, shop_id: shopId }
}

export function boothInput(body: any): { booth_code: string; application_id: string; sells_description: string } {
  const details: ErrorDetail[] = []
  const code = text(body?.boothCode), applicationId = text(body?.applicationId)
  const sells = text(body?.sellsDescription)
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,15}$/.test(code)) details.push({ field: 'boothCode', message: 'Use 1 to 16 letters, digits or hyphens, starting with a letter or digit' })
  if (!applicationId) details.push({ field: 'applicationId', message: 'Choose an accepted applicant' })
  if (sells.length > MAX.sells) details.push({ field: 'sellsDescription', message: `Use at most ${MAX.sells} characters` })
  if (details.length) invalid(details)
  return { booth_code: code, application_id: applicationId, sells_description: sells }
}

/** The statuses a client may ask for, per role. The database re-checks every transition. */
export const EVENT_STATUS_BY_ORGANIZER = ['published', 'cancelled', 'completed'] as const
export const APPLICATION_DECISIONS = ['accepted', 'rejected'] as const

export function requestedStatus<T extends string>(body: any, allowed: readonly T[], field = 'status'): T {
  const value = text(body?.[field]) as T
  if (!allowed.includes(value)) invalid([{ field, message: `Choose one of: ${allowed.join(', ')}` }])
  return value
}

const iso = (v: string | Date | null | undefined) => (v == null ? null : new Date(v).toISOString())

// ---------------- DTOs ----------------
// Timestamps are ISO 8601; the event's own `timeZone` travels with them so a client never re-renders the time in the
// viewer's zone by accident. `venueAddress` is only ever an organizer-confirmed public venue.

export const publicEvent = (r: EventRow & { organizer_public_name?: string; booth_count?: number }) => ({
  id: r.id, slug: r.slug, name: r.name, description: r.description,
  startsAt: iso(r.starts_at), endsAt: iso(r.ends_at), timeZone: r.time_zone,
  city: r.city, state: r.state, stateName: US_STATES[r.state] ?? r.state,
  venueName: r.venue_name || null, venueAddress: r.venue_address || null,
  applicationsOpen: r.applications_open, applicationsCloseAt: iso(r.applications_close_at),
  capacityBooths: r.capacity_booths, boothCount: r.booth_count ?? 0,
  ...(r.organizer_public_name ? { organizer: { publicName: r.organizer_public_name } } : {}),
})

/** The organizer's own view: adds status and the moderation reason, which the public never sees. */
export const organizerEvent = (r: EventRow & { booth_count?: number }) => ({
  ...publicEvent(r), status: r.status, statusReason: r.status_reason || null,
  publicVenueConfirmedAt: iso(r.public_venue_confirmed_at),
  createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
})

export const publicTenant = (r: { booth_code: string; sells_description: string; shop_slug: string | null; shop_name: string | null }) => ({
  boothCode: r.booth_code, sellsDescription: r.sells_description,
  shopSlug: r.shop_slug, shopName: r.shop_name,
})

/**
 * An application as the organizer sees it. The applicant's contact email is included only once the application is
 * accepted, so browsing pending applications does not hand out the email addresses of people who were not taken on.
 */
export const organizerApplication = (r: ApplicationRow & { applicant_name?: string; applicant_email?: string; shop_slug?: string | null; shop_name?: string | null }) => ({
  id: r.id, eventId: r.event_id, applicantName: r.applicant_name ?? null,
  ...(r.status === 'accepted' ? { applicantEmail: r.applicant_email ?? null } : {}),
  shopSlug: r.shop_slug ?? null, shopName: r.shop_name ?? null,
  sellsDescription: r.sells_description, status: r.status, statusReason: r.status_reason || null,
  createdAt: iso(r.created_at), decidedAt: iso(r.decided_at),
})

/** The applicant's own view of their application. */
export const myApplication = (r: ApplicationRow & { event_slug?: string; event_name?: string; event_starts_at?: string | Date; event_time_zone?: string; booth_code?: string | null }) => ({
  id: r.id, eventId: r.event_id, eventSlug: r.event_slug ?? null, eventName: r.event_name ?? null,
  eventStartsAt: r.event_starts_at ? iso(r.event_starts_at) : null,
  // The event's own zone, so a client renders eventStartsAt as the event's local time and not the viewer's. Named
  // `timeZone` to match GET /api/events/:slug exactly, rather than following the eventX prefix of the fields above.
  timeZone: r.event_time_zone ?? null,
  shopId: r.shop_id, sellsDescription: r.sells_description,
  status: r.status, statusReason: r.status_reason || null,
  boothCode: r.booth_code ?? null, createdAt: iso(r.created_at), decidedAt: iso(r.decided_at),
})

export const boothDto = (r: BoothRow & { applicant_name?: string }) => ({
  id: r.id, eventId: r.event_id, applicationId: r.application_id, boothCode: r.booth_code,
  sellsDescription: r.sells_description, status: r.status, applicantName: r.applicant_name ?? null,
  assignedAt: iso(r.assigned_at), releasedAt: iso(r.released_at),
})

/** Paging shared by the public listing. */
export function paging(query: URLSearchParams, max = 48, fallback = 24) {
  const limit = Math.min(max, Math.max(1, Number(query.get('limit')) || fallback))
  const page = Math.max(1, Number(query.get('page')) || 1)
  return { limit, page, offset: (page - 1) * limit }
}

export function listingWhen(query: URLSearchParams): 'now' | 'soon' | 'all' {
  const when = text(query.get('when'))
  if (when === '' || when === 'all') return 'all'
  if (when === 'now' || when === 'soon') return when
  return invalid([{ field: 'when', message: 'Choose now or soon' }])
}

export function listingState(query: URLSearchParams): string | null {
  const state = text(query.get('state')).toUpperCase()
  if (!state) return null
  if (!US_STATES[state]) invalid([{ field: 'state', message: 'Choose a US state' }])
  return state
}
