// Shared, React-free helpers for the Event Bazaar seller pages, so the wording and the rules can be unit tested.
// Every event carries its own `timeZone` (API_CONTRACT.md): dates are shown in the event's local time and never
// silently re-rendered in the viewer's zone, so a seller reads the time they would turn up at.

export type EventListItem = {
  id: string; slug: string; name: string; description?: string | null
  startsAt: string; endsAt: string; timeZone: string
  city: string; state: string; stateName?: string | null
  venueName?: string | null; venueAddress?: string | null
  applicationsOpen: boolean; applicationsCloseAt?: string | null
  capacityBooths?: number | null; boothCount?: number | null
  organizer?: { publicName?: string | null } | null
}

export type MyApplication = {
  id: string; eventId: string; eventSlug: string | null; eventName: string | null; eventStartsAt: string | null
  shopId: string | null; sellsDescription: string
  status: 'pending' | 'accepted' | 'rejected' | 'withdrawn' | 'cancelled' | string
  statusReason: string | null; boothCode: string | null; createdAt: string | null; decidedAt: string | null
}

const dtf = (timeZone: string | null | undefined, options: Intl.DateTimeFormatOptions) => {
  try { return new Intl.DateTimeFormat('en-US', { ...options, timeZone: timeZone || 'UTC' }) }
  // An unknown zone would throw and blank the page; fall back to UTC and still show a date.
  catch { return new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }) }
}

const parts = (iso: string, timeZone: string | null | undefined, options: Intl.DateTimeFormatOptions) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : dtf(timeZone, options).format(d)
}

/**
 * "Sat, Jun 13, 2026" in the event's own zone. `timeZone` is required on purpose: an evening event rendered in the
 * viewer's zone (or in UTC) can show the wrong day, so a caller without the zone must not call this.
 */
export const eventDay = (iso: string | null | undefined, timeZone: string | null | undefined) =>
  iso ? parts(iso, timeZone, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : ''

/**
 * The dates a seller needs: one day with its hours, or a range across days.
 * "Sat, Jun 13, 2026, 10 AM – 4 PM EDT" or "Sat, Jun 13 – Sun, Jun 14, 2026 EDT".
 */
export function eventDateRange(startsAt: string, endsAt: string, timeZone?: string | null): string {
  const start = new Date(startsAt), end = new Date(endsAt)
  if (Number.isNaN(start.getTime())) return ''
  const zone = parts(startsAt, timeZone, { timeZoneName: 'short' }).split(', ').pop() || ''
  const sameDay = !Number.isNaN(end.getTime()) && parts(startsAt, timeZone, { year: 'numeric', month: 'numeric', day: 'numeric' }) === parts(endsAt, timeZone, { year: 'numeric', month: 'numeric', day: 'numeric' })
  const time = (iso: string) => parts(iso, timeZone, { hour: 'numeric', minute: '2-digit' }).replace(':00', '')
  if (sameDay) return `${eventDay(startsAt, timeZone)}, ${time(startsAt)} – ${time(endsAt)} ${zone}`.trim()
  if (Number.isNaN(end.getTime())) return `${eventDay(startsAt, timeZone)} ${zone}`.trim()
  return `${eventDay(startsAt, timeZone)} – ${eventDay(endsAt, timeZone)} ${zone}`.trim()
}

/** City and state only. A seller's home address is never shown (rule 7); this is the event's public place. */
export const eventPlace = (event: Pick<EventListItem, 'city' | 'state' | 'stateName'>) =>
  [event.city, event.stateName || event.state].filter(Boolean).join(', ')

/**
 * Booth spots left, or null when the organizer set no limit. Counts only; the API owns every number that matters,
 * and v1 events are free, so nothing here is money.
 */
export function boothSpotsLeft(event: Pick<EventListItem, 'capacityBooths' | 'boothCount'> | null | undefined): number | null {
  const capacity = event?.capacityBooths
  if (capacity == null || !Number.isFinite(Number(capacity))) return null
  return Math.max(0, Number(capacity) - Number(event?.boothCount ?? 0))
}

export function boothSpotsLabel(event: Pick<EventListItem, 'capacityBooths' | 'boothCount'> | null | undefined): string {
  const left = boothSpotsLeft(event)
  if (left == null) return 'No booth limit'
  return left === 0 ? 'No booth spots left' : `${left} booth ${left === 1 ? 'spot' : 'spots'} left`
}

/** Whether the form should be offered at all. The API decides for real and answers 409 if this is out of date. */
export function canApply(event: EventListItem | null | undefined, now: Date = new Date()): boolean {
  if (!event?.applicationsOpen) return false
  if (boothSpotsLeft(event) === 0) return false
  const closes = event.applicationsCloseAt ? new Date(event.applicationsCloseAt) : null
  if (closes && !Number.isNaN(closes.getTime()) && closes.getTime() <= now.getTime()) return false
  const ends = new Date(event.endsAt)
  return Number.isNaN(ends.getTime()) || ends.getTime() > now.getTime()
}

export const APPLICATION_STATUS_LABEL: Record<string, string> = {
  pending: 'Pending', accepted: 'Accepted', rejected: 'Not accepted', withdrawn: 'Withdrawn', cancelled: 'Cancelled',
}

/** The API allows a withdrawal only while the application is pending; anything else answers 409. */
export const canWithdraw = (application: Pick<MyApplication, 'status'> | null | undefined) => application?.status === 'pending'

/** Plain wording for the 409s this area can answer with. Anything else falls through to the API's own message. */
export const APPLY_CONFLICTS: Record<string, string> = {
  APPLICATIONS_CLOSED: 'Applications for this event have closed. The details below have been refreshed.',
  ALREADY_APPLIED: 'You already have an open application for this event. See it under My Applications.',
  APPLICATION_LIMIT: 'You have already applied three times for this event, which is the limit.',
  CAPACITY_REACHED: 'Every booth at this event has been taken. The details below have been refreshed.',
}

export const WITHDRAW_CONFLICTS: Record<string, string> = {
  APPLICATION_CLOSED: 'This application is already closed, so it can’t be withdrawn.',
  APPLICATION_LOCKED: 'This application can only be withdrawn while it is pending. The list has been refreshed.',
}

/** The message for a 409, or null when the error is not one. */
export function conflictMessage(error: any, messages: Record<string, string>): string | null {
  if (error?.status !== 409) return null
  return messages[error?.code] || error?.message || 'That is no longer possible. The page has been refreshed.'
}

export const MAX_SELLS_DESCRIPTION = 1000
