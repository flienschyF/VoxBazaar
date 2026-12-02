// Event Bazaar seller pages (My Shop Dashboard): the rules behind what the pages show, plus source checks that the
// pages are wired to those rules. The unit suite has no DOM renderer, so behaviour lives in src/lib/eventBazaar.ts.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = (p) => readFileSync(new URL('../../src/' + p, import.meta.url), 'utf8')
const {
  APPLICATION_STATUS_LABEL, APPLY_CONFLICTS, WITHDRAW_CONFLICTS, boothSpotsLabel, boothSpotsLeft, canApply,
  canWithdraw, conflictMessage, eventDateRange, eventDay, eventPlace,
} = await import('../../src/lib/eventBazaar.ts')

const EVENT = {
  id: 'e1', slug: 'blue-ridge-spring-market', name: 'Blue Ridge Spring Market',
  startsAt: '2027-04-17T14:00:00.000Z', endsAt: '2027-04-17T21:00:00.000Z', timeZone: 'America/New_York',
  city: 'Asheville', state: 'NC', stateName: 'North Carolina',
  applicationsOpen: true, applicationsCloseAt: '2027-03-20T04:00:00.000Z', capacityBooths: 24, boothCount: 21,
}
const BEFORE = new Date('2027-01-05T12:00:00.000Z')

describe('dates are shown in the event’s own time zone', () => {
  test('a one-day event shows its hours and the event’s zone, not the viewer’s', () => {
    assert.equal(eventDateRange(EVENT.startsAt, EVENT.endsAt, 'America/New_York'), 'Sat, Apr 17, 2027, 10 AM – 5 PM EDT')
    // Same instants, a different event zone: the wording follows the event, so a viewer never sees their own zone.
    assert.match(eventDateRange(EVENT.startsAt, EVENT.endsAt, 'America/Los_Angeles'), /7 AM – 2 PM PDT$/)
  })
  test('an event across days shows both days', () => {
    assert.equal(eventDateRange('2026-11-28T23:00:00.000Z', '2026-12-02T04:00:00.000Z', 'America/New_York'), 'Sat, Nov 28, 2026 – Tue, Dec 1, 2026 EST')
  })
  test('an unusable zone or date never blanks the page', () => {
    assert.match(eventDateRange(EVENT.startsAt, EVENT.endsAt, 'Not/AZone'), /UTC$/)
    assert.equal(eventDateRange('nonsense', EVENT.endsAt, 'America/New_York'), '')
    assert.equal(eventDay(null, 'America/New_York'), '')
  })
  test('My Applications shows no date, because that payload carries no time zone', () => {
    const page = src('seller/EventApplications.tsx')
    assert.doesNotMatch(page, /eventDay|eventStartsAt\}/)
    assert.match(page, /not the event's timeZone/)
  })
})

describe('place and booth spots', () => {
  test('city and state only — never a street address for a seller', () => {
    assert.equal(eventPlace(EVENT), 'Asheville, North Carolina')
    assert.equal(eventPlace({ city: 'Durham', state: 'NC' }), 'Durham, NC')
  })
  test('spots left counts down to zero and never below', () => {
    assert.equal(boothSpotsLeft(EVENT), 3)
    assert.equal(boothSpotsLeft({ capacityBooths: 12, boothCount: 12 }), 0)
    assert.equal(boothSpotsLeft({ capacityBooths: 10, boothCount: 14 }), 0)
    assert.equal(boothSpotsLeft({ capacityBooths: null, boothCount: 4 }), null, 'no limit set')
    assert.equal(boothSpotsLeft(undefined), null)
  })
  test('the wording is singular, plural, none or no limit', () => {
    assert.equal(boothSpotsLabel(EVENT), '3 booth spots left')
    assert.equal(boothSpotsLabel({ capacityBooths: 5, boothCount: 4 }), '1 booth spot left')
    assert.equal(boothSpotsLabel({ capacityBooths: 12, boothCount: 12 }), 'No booth spots left')
    assert.equal(boothSpotsLabel({ capacityBooths: null, boothCount: 4 }), 'No booth limit')
  })
})

describe('when the apply form is offered', () => {
  test('open, in the future and with a spot left', () => {
    assert.equal(canApply(EVENT, BEFORE), true)
  })
  test('closed by the organizer, full, past its close date, or already over', () => {
    assert.equal(canApply({ ...EVENT, applicationsOpen: false }, BEFORE), false)
    assert.equal(canApply({ ...EVENT, boothCount: 24 }, BEFORE), false, 'full')
    assert.equal(canApply(EVENT, new Date('2027-04-01T00:00:00.000Z')), false, 'past applicationsCloseAt')
    assert.equal(canApply(EVENT, new Date('2027-05-01T00:00:00.000Z')), false, 'event is over')
    assert.equal(canApply(null, BEFORE), false)
  })
  test('no close date and no booth limit is still open', () => {
    assert.equal(canApply({ ...EVENT, applicationsCloseAt: null, capacityBooths: null, boothCount: 99 }, BEFORE), true)
  })
})

describe('conflicts (409) are explained, and only pending applications can be withdrawn', () => {
  test('each apply conflict has plain wording', () => {
    for (const code of ['APPLICATIONS_CLOSED', 'ALREADY_APPLIED', 'APPLICATION_LIMIT', 'CAPACITY_REACHED'])
      assert.equal(conflictMessage({ status: 409, code }, APPLY_CONFLICTS), APPLY_CONFLICTS[code], code)
  })
  test('an unknown 409 falls back to the API’s own message; other statuses are not conflicts', () => {
    assert.equal(conflictMessage({ status: 409, code: 'SOMETHING_NEW', message: 'Try later.' }, APPLY_CONFLICTS), 'Try later.')
    assert.equal(conflictMessage({ status: 422, code: 'VALIDATION_ERROR' }, APPLY_CONFLICTS), null)
    assert.equal(conflictMessage({ status: 500 }, APPLY_CONFLICTS), null)
    assert.equal(conflictMessage(null, APPLY_CONFLICTS), null)
  })
  test('withdraw is offered only while pending, which is all the API allows', () => {
    assert.equal(canWithdraw({ status: 'pending' }), true)
    for (const status of ['accepted', 'rejected', 'withdrawn', 'cancelled'])
      assert.equal(canWithdraw({ status }), false, status)
    assert.equal(WITHDRAW_CONFLICTS.APPLICATION_LOCKED.includes('pending'), true)
  })
  test('statuses are shown in plain words', () => {
    assert.equal(APPLICATION_STATUS_LABEL.rejected, 'Not accepted')
    for (const s of ['pending', 'accepted', 'rejected', 'withdrawn']) assert.ok(APPLICATION_STATUS_LABEL[s], s)
  })
})

describe('the pages are wired to the API and to the shared states', () => {
  test('the API client calls exactly the documented paths', () => {
    const http = readFileSync(new URL('../../src/api/http.js', import.meta.url), 'utf8')
    for (const call of ["http.list('/api/events'", "http.get('/api/events/'", '/applications`', "http.get('/api/events/my-applications')", "http.patch('/api/events/my-applications/'"])
      assert.ok(http.includes(call), call)
    assert.match(http, /withdrawApplication: \(id\) => http\.patch\(.*\{ status: 'withdrawn' \}\)/)
  })
  test('loading and empty states reuse the shared Skeleton and EmptyState', () => {
    for (const f of ['seller/EventBooths.tsx', 'seller/EventApplications.tsx']) {
      assert.match(src(f), /<Async resource=\{res\} skeleton=\{\{ variant: 'list', count: \d \}\}/, f)
      assert.match(src(f), /<EmptyState compact/, f)
      assert.doesNotMatch(src(f), /localStorage|sessionStorage/, f)
    }
  })
  test('the apply form blocks a second submit, shows 422 field errors and refreshes the event on 409', () => {
    const page = src('seller/EventBooths.tsx')
    assert.match(page, /if \(busy\) return/)
    assert.match(page, /<button type="submit" className="vb-button" disabled=\{busy\}>\{busy \? 'Sending…' : 'Send application'\}/)
    assert.match(page, /errs: Record<string, string> = error\?\.status === 422 \? fieldErrors\(error\) : \{\}/)
    assert.match(page, /<Field label="What would you bring to this event\?" error=\{errs\.sellsDescription\}/)
    assert.match(page, /if \(message\) \{ setConflict\(message\); onConflict\(\) \}/)
    assert.match(page, /onChanged=\{res\.reload\}/)
  })
  test('the sidebar offers both pages, with the official wording', () => {
    const shell = src('dashboard/DashboardShell.tsx')
    assert.match(shell, /\{ label: 'Apply for a Booth', url: '\/studio\/events'/)
    assert.match(shell, /\{ label: 'My Applications', url: '\/studio\/applications'/)
    for (const banned of ['Vendor Studio', 'Admin Dashboard', 'Create Bazaar Booth', 'Vendor Orders']) assert.ok(!shell.includes(banned), banned)
  })
  test('nothing on these pages computes a price or a fee', () => {
    for (const f of ['seller/EventBooths.tsx', 'seller/EventApplications.tsx', 'lib/eventBazaar.ts'])
      assert.doesNotMatch(src(f), /formatCents|dollarsToCents|centsToDollars|Cents\b/, f)
  })
})
