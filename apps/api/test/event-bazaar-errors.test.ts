// The translation from a database refusal to the API contract, asserted directly.
//
// The endpoint suite reaches most of these through the routes, but not all: a foreign event id is already refused by
// the route's own scoped read, so the guard's VBX_NOT_YOURS never fires there. It still has to map to 404 rather than
// 403, because in the database it is the last line of defence — these tests pin every code's status and code.
import { describe, expect, test } from 'bun:test'
import { ApiError } from '../src/lib/http'
import { EVENT_DB_ERRORS, rethrowEventError } from '../src/lib/events'

/** A refusal shaped the way the Bun driver reports one: SQLSTATE in `errno`, the VBX code starting the message. */
const refusal = (code: string, state: string, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error(`${code}: refused`), { errno: state, ...extra })

const caught = (error: unknown): ApiError => {
  try { rethrowEventError(error) } catch (e) { return e as ApiError }
  throw new Error('rethrowEventError did not throw')
}

describe('database refusals become the documented API errors', () => {
  test('a foreign row is 404, never 403, so ids cannot be probed', () => {
    const mapped = caught(refusal('VBX_NOT_YOURS', '42501'))
    expect(mapped.status).toBe(404)
    expect(mapped.code).toBe('NOT_FOUND')
  })

  test('the caller\'s own missing entitlement is 403', () => {
    expect(caught(refusal('VBX_ACTOR_NOT_AUTHORIZED', '42501')).status).toBe(403)
    expect(caught(refusal('VBX_ORGANIZER_SUSPENDED', '42501')).status).toBe(403)
  })

  test('status-flow and capacity refusals are 409 with their own codes', () => {
    const cases: [string, string][] = [
      ['VBX_INVALID_TRANSITION', 'INVALID_TRANSITION'],
      ['VBX_EVENT_NOT_EDITABLE', 'EVENT_NOT_EDITABLE'],
      ['VBX_APPLICATIONS_CLOSED', 'APPLICATIONS_CLOSED'],
      ['VBX_APPLICATION_CLOSED', 'APPLICATION_CLOSED'],
      ['VBX_APPLICATION_LOCKED', 'APPLICATION_LOCKED'],
      ['VBX_APPLICATION_LIMIT', 'APPLICATION_LIMIT'],
      ['VBX_CAPACITY_REACHED', 'CAPACITY_REACHED'],
      ['VBX_EVENT_NOT_PUBLISHED', 'EVENT_NOT_PUBLISHED'],
      ['VBX_BOOTH_RELEASED', 'BOOTH_RELEASED'],
      ['VBX_SLUG_LOCKED', 'SLUG_LOCKED'],
      ['VBX_INVALID_BOOTH', 'INVALID_BOOTH'],
      ['VBX_EVENT_NOT_ENDED', 'EVENT_NOT_ENDED'],
    ]
    for (const [vbx, code] of cases) {
      const mapped = caught(refusal(vbx, '23514'))
      expect([vbx, mapped.status, mapped.code]).toEqual([vbx, 409, code])
    }
  })

  test('a missing reason and an unconfirmed public venue are 422 with the field named', () => {
    const reason = caught(refusal('VBX_REASON_REQUIRED', '23514'))
    expect([reason.status, reason.code]).toEqual([422, 'REASON_REQUIRED'])
    expect(reason.details).toEqual([{ field: 'reason', message: expect.any(String) }])

    for (const vbx of ['VBX_PUBLIC_VENUE_CONFIRMATION_REQUIRED', 'VBX_CONFIRMATION_NOT_ATTRIBUTED']) {
      const mapped = caught(refusal(vbx, '23514'))
      expect([vbx, mapped.status, mapped.code]).toEqual([vbx, 422, 'PUBLIC_VENUE_CONFIRMATION_REQUIRED'])
      expect(mapped.details?.[0].field).toBe('publicVenueConfirmed')
    }
  })

  test('an unknown time zone is a field validation error', () => {
    const mapped = caught(refusal('VBX_INVALID_TIME_ZONE', '23514'))
    expect([mapped.status, mapped.code]).toEqual([422, 'VALIDATION_ERROR'])
    expect(mapped.details).toEqual([{ field: 'timeZone', message: expect.any(String) }])
  })

  test('each unique index maps to the conflict a client can act on', () => {
    const byConstraint: [string, string][] = [
      ['event_tenant_applications_active_uq', 'ALREADY_APPLIED'],
      ['event_booths_code_uq', 'BOOTH_TAKEN'],
      ['event_booths_application_uq', 'BOOTH_TAKEN'],
      ['events_slug_key', 'SLUG_TAKEN'],
    ]
    for (const [constraint, code] of byConstraint) {
      const mapped = caught(refusal('UNIQUE', '23505', { constraint }))
      expect([constraint, mapped.status, mapped.code]).toEqual([constraint, 409, code])
    }
  })

  test('a missing grant stays a 503, and is never reported as a client error', () => {
    // SQLSTATE 42501 with no VBX prefix is PostgreSQL's own permission denial: a deployment fault, not the caller's.
    const mapped = caught(Object.assign(new Error('permission denied for table events'), { errno: '42501' }))
    expect(mapped.status).toBe(503)
  })

  test('a busy database is a 503', () => {
    for (const state of ['57014', '55P03']) expect(caught(refusal('whatever', state)).status).toBe(503)
  })

  test('an ApiError the routes raised themselves passes through untouched', () => {
    const own = new ApiError(404, 'NOT_FOUND', 'Application not found')
    expect(caught(own)).toBe(own)
  })

  test('an error that is not a known refusal is re-thrown, so it becomes a logged 500', () => {
    const boom = new Error('something unexpected')
    expect(() => rethrowEventError(boom)).toThrow(boom)
    expect(() => rethrowEventError(boom)).not.toThrow(ApiError as any)
  })

  test('every mapped code is a refusal the migrations can actually raise', () => {
    // Guards against a typo in a key: the key is `SQLSTATE:VBX_CODE`.
    for (const key of Object.keys(EVENT_DB_ERRORS)) expect(key).toMatch(/^(23514|42501):VBX_[A-Z_]+$/)
  })
})
