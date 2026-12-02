// MOCK-BACKED browser tests for the Event Bazaar pages in My Shop Dashboard (production build of apps/web + the
// in-memory fixture API, signed in as a seller). The main path is: apply for a booth → see it under My Applications.
import { after, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { hydrated, setupBrowserSuite, text } from '../support/browser.mjs'

const suite = await setupBrowserSuite()
after(() => suite.close?.())
const { api, open, until } = suite
const lastBody = (method, path) => api.requests((r) => r.method === method && r.path === path).at(-1)?.body
const rows = (page) => page.locator('main ul > li')

describe('Event Bazaar booth applications (mock-backed)', { skip: suite.skip }, () => {
  beforeEach(() => { api.reset('busy'); api.setRole('seller') })

  test('applying for a booth lands in My Applications, where it can be withdrawn', async () => {
    const { page } = await open('/studio/events')
    await hydrated(page, 'a[href*="/studio/events/"]')
    const list = await text(page.locator('main'))
    assert.match(list, /Blue Ridge Spring Market/)
    assert.match(list, /Asheville, North Carolina/)
    assert.match(list, /3 booth spots left/)
    // The listing shows the event's own local time, not the browser's.
    assert.match(list, /Sat, Apr 17, 2027, 10 AM – 5 PM EDT/)
    assert.doesNotMatch(list, /\$/, 'v1 events are free: no price anywhere')

    await page.getByRole('link', { name: 'Blue Ridge Spring Market' }).click()
    await until(() => new URL(page.url()).pathname === '/studio/events/blue-ridge-spring-market')
    await hydrated(page, 'form button[type=submit]')

    // An empty description is refused by the API and shown on the field, not as a bare alert.
    await page.locator('form button[type=submit]').click()
    await until(async () => (await text(page.locator('main'))).includes('Use 2 to 1000 characters'))
    assert.equal(await page.locator('main [role=alert]').count(), 1, 'the field error is the only alert')

    await page.getByLabel('What would you bring to this event?').fill('Hand-thrown mugs and small planters.')
    await page.locator('form button[type=submit]').click()
    await until(() => new URL(page.url()).pathname === '/studio/applications')
    const body = lastBody('POST', '/api/events/blue-ridge-spring-market/applications')
    assert.equal(body.sellsDescription, 'Hand-thrown mugs and small planters.')

    await until(async () => (await text(page.locator('main'))).includes('Blue Ridge Spring Market'))
    const applied = await text(page.locator('main'))
    assert.match(applied, /Your application was sent/)
    assert.match(applied, /Pending/)
    assert.equal(await rows(page).count(), 1)

    // Withdrawing asks first, then sends exactly the status the contract allows.
    await page.getByRole('button', { name: 'Withdraw' }).click()
    await page.getByRole('button', { name: 'Withdraw application' }).click()
    await until(async () => (await text(page.locator('main'))).includes('Withdrawn'))
    assert.deepEqual(lastBody('PATCH', '/api/events/my-applications/app_1'), { status: 'withdrawn' })
    const after = await text(page.locator('main'))
    assert.match(after, /Your application was withdrawn/)
    assert.equal(await page.getByRole('button', { name: 'Withdraw' }).count(), 0, 'a withdrawn application cannot be withdrawn again')
  })

  test('an accepted application shows its booth and offers no withdraw', async () => {
    const { page } = await open('/studio/events/blue-ridge-spring-market')
    await hydrated(page, 'form button[type=submit]')
    await page.getByLabel('What would you bring to this event?').fill('Indigo-dyed table runners.')
    await page.locator('form button[type=submit]').click()
    await until(() => new URL(page.url()).pathname === '/studio/applications')
    api.decideApplication('app_1', 'accepted', { boothCode: 'B7' })

    const second = await open('/studio/applications')
    await until(async () => (await text(second.page.locator('main'))).includes('Accepted'))
    const body = await text(second.page.locator('main'))
    assert.match(body, /Your booth: B7/)
    assert.equal(await second.page.getByRole('button', { name: 'Withdraw' }).count(), 0)
  })

  test('a full event offers no form, and a 409 while applying explains itself and refreshes the event', async () => {
    const { page } = await open('/studio/events/piedmont-holiday-fair')
    await hydrated(page, 'main')
    const full = await text(page.locator('main'))
    assert.match(full, /No booth spots left/)
    assert.match(full, /Every booth at this event has been taken/)
    assert.equal(await page.locator('form button[type=submit]').count(), 0, 'no form for a full event')

    const second = await open('/studio/events/blue-ridge-spring-market')
    await hydrated(second.page, 'form button[type=submit]')
    api.failNext('POST', '/api/events/blue-ridge-spring-market/applications', 409, 'ALREADY_APPLIED', 'You already have an open application for this event.')
    await second.page.getByLabel('What would you bring to this event?').fill('Beeswax candles in small batches.')
    await second.page.locator('form button[type=submit]').click()
    await until(async () => (await text(second.page.locator('#apply-alert'))).includes('already have an open application'))
    assert.equal(new URL(second.page.url()).pathname, '/studio/events/blue-ridge-spring-market', 'stays on the event')
    // The card refreshed the event rather than leaving stale numbers on screen.
    assert.ok(api.requests((r) => r.method === 'GET' && r.path === '/api/events/blue-ridge-spring-market').length >= 2, 'event reloaded')
  })

  test('My Applications is empty for a seller who has not applied, and the sidebar offers both pages', async () => {
    const { page } = await open('/studio/applications')
    await hydrated(page, 'main')
    assert.match(await text(page.locator('main')), /No applications yet/)
    const sidebar = await text(page.locator('nav').first())
    assert.match(sidebar, /Apply for a Booth/)
    assert.match(sidebar, /My Applications/)
    assert.doesNotMatch(sidebar, /Vendor Studio/)
  })
})
