// Event Bazaar endpoints: every route, offline. No database, no network.
//
// The routes run against test/helpers/event-fake-store.ts, which reproduces the guards of migrations 0015-0016
// (actor entitlement, per-event serialisation, the transition table, capacity and the unique indexes) and raises the
// same error shapes the driver does. The request/response envelope and error mapping below mirror src/index.ts, so
// what these tests assert is the behaviour a client sees.
import { describe, expect, test } from 'bun:test'
import { ApiError, Router, type Ctx } from '../src/lib/http'
import { eventRoutes, type SessionUser } from '../src/routes/events'
import { createFakeStore, type FakeStore } from './helpers/event-fake-store'

const HOUR = 3600_000
const at = (ms: number) => new Date(Date.now() + ms).toISOString()

interface Harness {
  store: FakeStore
  call(method: string, path: string, options?: { body?: unknown; as?: string | null }): Promise<{ status: number; data: any; error: any }>
}

/** Builds a router over a fresh fake store, with the session resolved the way the real deps do. */
function harness(seed?: Parameters<typeof createFakeStore>[0]): Harness {
  const store = createFakeStore(seed)
  let signedIn: string | null = null
  const router = new Router()
  eventRoutes(router, {
    store,
    requireMember: async () => {
      if (!signedIn) throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in to continue.')
      const u = store.state.users.find(x => x.id === signedIn)
      if (!u || (u.status ?? 'active') !== 'active') throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in to continue.')
      return { id: u.id, role: u.role ?? 'buyer', shopId: null } satisfies SessionUser
    },
  })

  return {
    store,
    async call(method, path, { body, as = null } = {}) {
      signedIn = as
      const url = new URL('http://localhost:4000' + path)
      const hit = router.match(method, url.pathname)
      if (!hit || hit === 'method') return { status: hit === 'method' ? 405 : 404, data: null, error: { code: 'NOT_FOUND' } }
      const ctx: Ctx = {
        req: new Request(url, { method }), url, params: hit.params, query: url.searchParams,
        body, ip: '127.0.0.1', cookies: {}, setCookie: [],
      }
      try {
        const result: any = await hit.handler(ctx)
        const payload = result?.__envelope ? { data: result.data, meta: result.meta } : { data: result }
        return { status: method === 'POST' ? 201 : 200, data: payload.data, error: null, ...(payload.meta ? { meta: payload.meta } : {}) } as any
      } catch (e: any) {
        if (e instanceof ApiError) return { status: e.status, data: null, error: { code: e.code, message: e.message, details: e.details } }
        throw e
      }
    },
  }
}

// ---------------- Fixtures ----------------
// Two organizers, so every organizer route can be probed across the tenant boundary, and three members.
const seed = () => ({
  users: [
    { id: 'usr_org1', full_name: 'Org One', email: 'org1@example.test' },
    { id: 'usr_org2', full_name: 'Org Two', email: 'org2@example.test' },
    { id: 'usr_ten1', full_name: 'Tenant One', email: 'ten1@example.test', role: 'seller' },
    { id: 'usr_ten2', full_name: 'Tenant Two', email: 'ten2@example.test', role: 'seller' },
    { id: 'usr_plain', full_name: 'Plain Member', email: 'plain@example.test' },
    { id: 'usr_pending', full_name: 'Pending Org', email: 'pend@example.test' },
  ],
  organizers: [
    { id: 'org_one', user_id: 'usr_org1', public_name: 'Market Folks', status: 'approved' },
    { id: 'org_two', user_id: 'usr_org2', public_name: 'Other Folks', status: 'approved' },
    { id: 'org_pend', user_id: 'usr_pending', public_name: 'Not Yet', status: 'pending' },
  ],
  shops: [
    { id: 'shp_ten1', owner_id: 'usr_ten1', slug: 'ten-one', name: 'Ten One Goods', status: 'approved' },
    { id: 'shp_ten2', owner_id: 'usr_ten2', slug: 'ten-two', name: 'Ten Two Goods', status: 'approved' },
  ],
})

const eventBody = (over: Record<string, unknown> = {}) => ({
  name: 'Spring Makers Market', description: 'A weekend market.',
  startsAt: at(48 * HOUR), endsAt: at(52 * HOUR), timeZone: 'America/New_York',
  city: 'Asheville', state: 'NC', ...over,
})

/** Creates a published event taking applications, as an organizer would through the API. */
async function publishedEvent(h: Harness, owner = 'usr_org1', over: Record<string, unknown> = {}) {
  const created = await h.call('POST', '/api/organizer/events', { body: eventBody(over), as: owner })
  expect(created.status).toBe(201)
  const id = created.data.id
  expect((await h.call('PATCH', `/api/organizer/events/${id}`, { body: { status: 'published' }, as: owner })).status).toBe(200)
  const open = await h.call('PATCH', `/api/organizer/events/${id}`, { body: { applicationsOpen: true }, as: owner })
  expect(open.status).toBe(200)
  return { id, slug: created.data.slug }
}

async function applyForBooth(h: Harness, slug: string, as: string, body: Record<string, unknown> = {}) {
  return h.call('POST', `/api/events/${slug}/applications`, { body: { sellsDescription: 'Hand-thrown mugs', ...body }, as })
}

// ---------------- Public listing ----------------

describe('GET /api/events', () => {
  test('lists only published events, and separates happening now from coming soon', async () => {
    const h = harness(seed())
    const soon = await publishedEvent(h, 'usr_org1')
    // A running event: starts in the past, ends in the future.
    const running = await publishedEvent(h, 'usr_org1', { name: 'Running Market', startsAt: at(-HOUR), endsAt: at(HOUR) })
    // A draft is never public.
    await h.call('POST', '/api/organizer/events', { body: eventBody({ name: 'Still A Draft' }), as: 'usr_org1' })

    const all = await h.call('GET', '/api/events')
    expect(all.status).toBe(200)
    expect(all.data.map((e: any) => e.slug).sort()).toEqual([running.slug, soon.slug].sort())

    const now = await h.call('GET', '/api/events?when=now')
    expect(now.data.map((e: any) => e.slug)).toEqual([running.slug])
    const later = await h.call('GET', '/api/events?when=soon')
    expect(later.data.map((e: any) => e.slug)).toEqual([soon.slug])
  })

  test('filters by state and reports the total in meta', async () => {
    const h = harness(seed())
    await publishedEvent(h, 'usr_org1', { state: 'NC' })
    await publishedEvent(h, 'usr_org1', { name: 'Texas Market', state: 'TX' })
    const nc = await h.call('GET', '/api/events?state=nc') as any
    expect(nc.data).toHaveLength(1)
    expect(nc.meta).toEqual({ total: 1, page: 1, limit: 24 })
    expect(nc.data[0].state).toBe('NC')
    expect(nc.data[0].stateName).toBe('North Carolina')
  })

  test('an unknown when or state is a 422, not a silent empty list', async () => {
    const h = harness(seed())
    expect((await h.call('GET', '/api/events?when=yesterday')).status).toBe(422)
    expect((await h.call('GET', '/api/events?state=ZZ')).status).toBe(422)
  })

  test('the organizer public name travels with each event, and no moderation reason does', async () => {
    const h = harness(seed())
    await publishedEvent(h)
    const [event] = (await h.call('GET', '/api/events')).data
    expect(event.organizer).toEqual({ publicName: 'Market Folks' })
    expect(event).not.toHaveProperty('statusReason')
    expect(event).not.toHaveProperty('status')
  })
})

describe('GET /api/events/:slug', () => {
  test('returns the event with its assigned tenants', async () => {
    const h = harness(seed())
    const event = await publishedEvent(h, 'usr_org1', { capacityBooths: 5 })
    const application = await applyForBooth(h, event.slug, 'usr_ten1', { shopId: 'shp_ten1' })
    await h.call('PATCH', `/api/organizer/events/${event.id}/applications/${application.data.id}`, { body: { status: 'accepted' }, as: 'usr_org1' })
    await h.call('POST', `/api/organizer/events/${event.id}/booths`, { body: { boothCode: 'A1', applicationId: application.data.id, sellsDescription: 'Mugs' }, as: 'usr_org1' })

    const detail = await h.call('GET', `/api/events/${event.slug}`)
    expect(detail.status).toBe(200)
    expect(detail.data.event.boothCount).toBe(1)
    expect(detail.data.tenants).toEqual([{ boothCode: 'A1', sellsDescription: 'Mugs', shopSlug: 'ten-one', shopName: 'Ten One Goods' }])
  })

  test('a draft, unpublished or cancelled event is 404 and never 403', async () => {
    const h = harness(seed())
    const draft = await h.call('POST', '/api/organizer/events', { body: eventBody(), as: 'usr_org1' })
    expect((await h.call('GET', `/api/events/${draft.data.slug}`)).status).toBe(404)

    const event = await publishedEvent(h)
    expect((await h.call('GET', `/api/events/${event.slug}`)).status).toBe(200)
    await h.call('PATCH', `/api/organizer/events/${event.id}`, { body: { status: 'cancelled', reason: 'Venue lost' }, as: 'usr_org1' })
    const gone = await h.call('GET', `/api/events/${event.slug}`)
    expect(gone.status).toBe(404)
    expect(gone.error.code).toBe('NOT_FOUND')
  })
})

// ---------------- Organizers create and edit events ----------------

describe('POST /api/organizer/events', () => {
  test('an approved organizer creates a draft event', async () => {
    const h = harness(seed())
    const created = await h.call('POST', '/api/organizer/events', { body: eventBody(), as: 'usr_org1' })
    expect(created.status).toBe(201)
    expect(created.data.status).toBe('draft')
    expect(created.data.applicationsOpen).toBe(false)
    expect(created.data.slug).toStartWith('spring-makers-market-')
    // The actor came from the session, and is recorded in history as an organizer.
    expect(h.store.state.actors.at(-1)).toEqual({ id: 'usr_org1', kind: 'organizer' })
    expect(h.store.state.history.at(-1)).toMatchObject({ table: 'events', to: 'draft', actor: 'usr_org1', actor_type: 'organizer' })
  })

  test('a member who is not an organizer gets 403, and an unapproved organizer too', async () => {
    const h = harness(seed())
    expect((await h.call('POST', '/api/organizer/events', { body: eventBody(), as: 'usr_plain' })).status).toBe(403)
    expect((await h.call('POST', '/api/organizer/events', { body: eventBody(), as: 'usr_pending' })).status).toBe(403)
    expect((await h.call('POST', '/api/organizer/events', { body: eventBody() })).status).toBe(401)
  })

  test('validation: the end must follow the start, the state must be a US state, the zone must look like IANA', async () => {
    const h = harness(seed())
    const bad = async (over: Record<string, unknown>, field: string) => {
      const r = await h.call('POST', '/api/organizer/events', { body: eventBody(over), as: 'usr_org1' })
      expect(r.status).toBe(422)
      expect(r.error.details.map((d: any) => d.field)).toContain(field)
    }
    await bad({ endsAt: at(48 * HOUR) }, 'endsAt')
    await bad({ startsAt: at(52 * HOUR), endsAt: at(48 * HOUR) }, 'endsAt')
    await bad({ state: 'ZZ' }, 'state')
    await bad({ timeZone: 'Not A Zone' }, 'timeZone')
    await bad({ name: 'x' }, 'name')
    await bad({ capacityBooths: 0 }, 'capacityBooths')
    await bad({ applicationsCloseAt: at(72 * HOUR) }, 'applicationsCloseAt')
  })

  test('a public venue address needs a venue name and an explicit confirmation', async () => {
    const h = harness(seed())
    const noConfirm = await h.call('POST', '/api/organizer/events', { body: eventBody({ venueName: 'City Hall', venueAddress: '1 Main St' }), as: 'usr_org1' })
    expect(noConfirm.status).toBe(422)
    expect(noConfirm.error.details.map((d: any) => d.field)).toContain('publicVenueConfirmed')

    const noName = await h.call('POST', '/api/organizer/events', { body: eventBody({ venueAddress: '1 Main St', publicVenueConfirmed: true }), as: 'usr_org1' })
    expect(noName.status).toBe(422)
    expect(noName.error.details.map((d: any) => d.field)).toContain('venueName')

    const good = await h.call('POST', '/api/organizer/events', { body: eventBody({ venueName: 'City Hall', venueAddress: '1 Main St', publicVenueConfirmed: true }), as: 'usr_org1' })
    expect(good.status).toBe(201)
    expect(good.data.venueAddress).toBe('1 Main St')
    expect(good.data.publicVenueConfirmedAt).toBeString()
  })
})

describe('GET /api/organizer/events', () => {
  test('an organizer sees only their own events, in any status', async () => {
    const h = harness(seed())
    await h.call('POST', '/api/organizer/events', { body: eventBody({ name: 'Mine Draft' }), as: 'usr_org1' })
    await publishedEvent(h, 'usr_org1', { name: 'Mine Published' })
    await publishedEvent(h, 'usr_org2', { name: 'Theirs' })

    const mine = await h.call('GET', '/api/organizer/events', { as: 'usr_org1' })
    expect(mine.data.map((e: any) => e.name).sort()).toEqual(['Mine Draft', 'Mine Published'])
    const theirs = await h.call('GET', '/api/organizer/events', { as: 'usr_org2' })
    expect(theirs.data.map((e: any) => e.name)).toEqual(['Theirs'])
  })
})

describe('PUT /api/organizer/events/:id', () => {
  test('an organizer edits their own event', async () => {
    const h = harness(seed())
    const created = await h.call('POST', '/api/organizer/events', { body: eventBody(), as: 'usr_org1' })
    const updated = await h.call('PUT', `/api/organizer/events/${created.data.id}`, { body: eventBody({ name: 'Renamed Market', city: 'Durham' }), as: 'usr_org1' })
    expect(updated.status).toBe(200)
    expect(updated.data.name).toBe('Renamed Market')
    expect(updated.data.city).toBe('Durham')
  })

  test('another organizer\'s event id is 404, so ids cannot be probed', async () => {
    const h = harness(seed())
    const theirs = await h.call('POST', '/api/organizer/events', { body: eventBody(), as: 'usr_org2' })
    const attempt = await h.call('PUT', `/api/organizer/events/${theirs.data.id}`, { body: eventBody({ name: 'Hijacked' }), as: 'usr_org1' })
    expect(attempt.status).toBe(404)
    expect(attempt.error.code).toBe('NOT_FOUND')
    // Nothing changed.
    expect((await h.call('GET', '/api/organizer/events', { as: 'usr_org2' })).data[0].name).toBe('Spring Makers Market')
  })

  test('changing the address requires confirming again', async () => {
    const h = harness(seed())
    const created = await h.call('POST', '/api/organizer/events', { body: eventBody({ venueName: 'City Hall', venueAddress: '1 Main St', publicVenueConfirmed: true }), as: 'usr_org1' })
    const without = await h.call('PUT', `/api/organizer/events/${created.data.id}`, { body: eventBody({ venueName: 'City Hall', venueAddress: '2 Other St' }), as: 'usr_org1' })
    expect(without.status).toBe(422)
    expect(without.error.details.map((d: any) => d.field)).toContain('publicVenueConfirmed')

    const again = await h.call('PUT', `/api/organizer/events/${created.data.id}`, { body: eventBody({ venueName: 'City Hall', venueAddress: '2 Other St', publicVenueConfirmed: true }), as: 'usr_org1' })
    expect(again.status).toBe(200)
    expect(again.data.venueAddress).toBe('2 Other St')

    // An unchanged address keeps its existing confirmation and needs no new one.
    const same = await h.call('PUT', `/api/organizer/events/${created.data.id}`, { body: eventBody({ venueName: 'City Hall', venueAddress: '2 Other St' }), as: 'usr_org1' })
    expect(same.status).toBe(200)
  })

  test('a cancelled event can no longer be edited', async () => {
    const h = harness(seed())
    const event = await publishedEvent(h)
    await h.call('PATCH', `/api/organizer/events/${event.id}`, { body: { status: 'cancelled', reason: 'Venue lost' }, as: 'usr_org1' })
    const attempt = await h.call('PUT', `/api/organizer/events/${event.id}`, { body: eventBody({ name: 'Too Late' }), as: 'usr_org1' })
    expect(attempt.status).toBe(409)
    expect(attempt.error.code).toBe('EVENT_NOT_EDITABLE')
  })
})

describe('PATCH /api/organizer/events/:id', () => {
  test('publishing, then opening and closing the application window', async () => {
    const h = harness(seed())
    const created = await h.call('POST', '/api/organizer/events', { body: eventBody(), as: 'usr_org1' })
    const id = created.data.id
    const published = await h.call('PATCH', `/api/organizer/events/${id}`, { body: { status: 'published' }, as: 'usr_org1' })
    expect(published.data.status).toBe('published')
    const opened = await h.call('PATCH', `/api/organizer/events/${id}`, { body: { applicationsOpen: true, applicationsCloseAt: at(24 * HOUR) }, as: 'usr_org1' })
    expect(opened.data.applicationsOpen).toBe(true)
    expect(opened.data.applicationsCloseAt).toBeString()
    const closed = await h.call('PATCH', `/api/organizer/events/${id}`, { body: { applicationsOpen: false }, as: 'usr_org1' })
    expect(closed.data.applicationsOpen).toBe(false)
  })

  test('an impossible transition is a 409 and cancelling needs a reason', async () => {
    const h = harness(seed())
    const created = await h.call('POST', '/api/organizer/events', { body: eventBody(), as: 'usr_org1' })
    const id = created.data.id
    // draft -> completed is not in the transition table.
    const bad = await h.call('PATCH', `/api/organizer/events/${id}`, { body: { status: 'completed' }, as: 'usr_org1' })
    expect(bad.status).toBe(409)
    expect(bad.error.code).toBe('INVALID_TRANSITION')

    const noReason = await h.call('PATCH', `/api/organizer/events/${id}`, { body: { status: 'cancelled' }, as: 'usr_org1' })
    expect(noReason.status).toBe(422)
    expect(noReason.error.code).toBe('REASON_REQUIRED')
  })

  test('a status and an application window cannot be sent in one request, nor neither', async () => {
    const h = harness(seed())
    const created = await h.call('POST', '/api/organizer/events', { body: eventBody(), as: 'usr_org1' })
    expect((await h.call('PATCH', `/api/organizer/events/${created.data.id}`, { body: { status: 'published', applicationsOpen: true }, as: 'usr_org1' })).status).toBe(422)
    expect((await h.call('PATCH', `/api/organizer/events/${created.data.id}`, { body: {}, as: 'usr_org1' })).status).toBe(422)
  })

  test('cancelling an event releases its booths in the same transaction', async () => {
    const h = harness(seed())
    const event = await publishedEvent(h, 'usr_org1', { capacityBooths: 3 })
    const application = await applyForBooth(h, event.slug, 'usr_ten1')
    await h.call('PATCH', `/api/organizer/events/${event.id}/applications/${application.data.id}`, { body: { status: 'accepted' }, as: 'usr_org1' })
    await h.call('POST', `/api/organizer/events/${event.id}/booths`, { body: { boothCode: 'A1', applicationId: application.data.id }, as: 'usr_org1' })

    await h.call('PATCH', `/api/organizer/events/${event.id}`, { body: { status: 'cancelled', reason: 'Venue lost' }, as: 'usr_org1' })
    const booths = await h.call('GET', `/api/organizer/events/${event.id}/booths`, { as: 'usr_org1' })
    expect(booths.data.map((b: any) => b.status)).toEqual(['released'])
  })
})

// ---------------- Sellers apply for a booth ----------------

describe('POST /api/events/:slug/applications', () => {
  test('a signed-in member applies, naming one of their own shops', async () => {
    const h = harness(seed())
    const event = await publishedEvent(h)
    const applied = await applyForBooth(h, event.slug, 'usr_ten1', { shopId: 'shp_ten1' })
    expect(applied.status).toBe(201)
    expect(applied.data.status).toBe('pending')
    expect(applied.data.shopId).toBe('shp_ten1')
    // The actor is the applicant from the session, acting as a tenant.
    expect(h.store.state.actors.at(-1)).toEqual({ id: 'usr_ten1', kind: 'tenant' })
  })

  test('applying needs a session, a real event and a description', async () => {
    const h = harness(seed())
    const event = await publishedEvent(h)
    expect((await applyForBooth(h, event.slug, '' as any)).status).toBe(401)
    expect((await applyForBooth(h, 'no-such-event', 'usr_ten1')).status).toBe(404)
    const empty = await h.call('POST', `/api/events/${event.slug}/applications`, { body: { sellsDescription: '' }, as: 'usr_ten1' })
    expect(empty.status).toBe(422)
    expect(empty.error.details.map((d: any) => d.field)).toContain('sellsDescription')
  })

  test('a shop the applicant does not own is a 422, naming the field', async () => {
    const h = harness(seed())
    const event = await publishedEvent(h)
    const attempt = await applyForBooth(h, event.slug, 'usr_ten1', { shopId: 'shp_ten2' })
    expect(attempt.status).toBe(422)
    expect(attempt.error.details.map((d: any) => d.field)).toContain('shopId')
  })

  test('a closed window is 409 APPLICATIONS_CLOSED', async () => {
    const h = harness(seed())
    const created = await h.call('POST', '/api/organizer/events', { body: eventBody(), as: 'usr_org1' })
    await h.call('PATCH', `/api/organizer/events/${created.data.id}`, { body: { status: 'published' }, as: 'usr_org1' })
    // Published, but the window was never opened.
    const attempt = await applyForBooth(h, created.data.slug, 'usr_ten1')
    expect(attempt.status).toBe(409)
    expect(attempt.error.code).toBe('APPLICATIONS_CLOSED')
  })

  test('a second open application for the same event is 409 ALREADY_APPLIED', async () => {
    const h = harness(seed())
    const event = await publishedEvent(h)
    expect((await applyForBooth(h, event.slug, 'usr_ten1')).status).toBe(201)
    const again = await applyForBooth(h, event.slug, 'usr_ten1')
    expect(again.status).toBe(409)
    expect(again.error.code).toBe('ALREADY_APPLIED')
  })

  test('a fourth attempt after three closed applications is 409 APPLICATION_LIMIT', async () => {
    const h = harness(seed())
    const event = await publishedEvent(h)
    for (let i = 0; i < 3; i++) {
      const applied = await applyForBooth(h, event.slug, 'usr_ten1')
      expect(applied.status).toBe(201)
      expect((await h.call('PATCH', `/api/events/my-applications/${applied.data.id}`, { body: { status: 'withdrawn' }, as: 'usr_ten1' })).status).toBe(200)
    }
    const fourth = await applyForBooth(h, event.slug, 'usr_ten1')
    expect(fourth.status).toBe(409)
    expect(fourth.error.code).toBe('APPLICATION_LIMIT')
  })
})

describe('GET /api/events/my-applications and PATCH /api/events/my-applications/:id', () => {
  test('a member sees only their own applications', async () => {
    const h = harness(seed())
    const event = await publishedEvent(h)
    await applyForBooth(h, event.slug, 'usr_ten1')
    await applyForBooth(h, event.slug, 'usr_ten2')

    const mine = await h.call('GET', '/api/events/my-applications', { as: 'usr_ten1' })
    expect(mine.data).toHaveLength(1)
    expect(mine.data[0].eventSlug).toBe(event.slug)
    expect((await h.call('GET', '/api/events/my-applications', { as: 'usr_ten2' })).data).toHaveLength(1)
    expect((await h.call('GET', '/api/events/my-applications')).status).toBe(401)
  })

  test('each application carries the event\'s own time zone, exactly as the event detail reports it', async () => {
    const h = harness(seed())
    // A zone that is not the machine's, so a wrong value cannot pass by coincidence.
    const event = await publishedEvent(h, 'usr_org1', { timeZone: 'America/Denver' })
    await applyForBooth(h, event.slug, 'usr_ten1')

    const [application] = (await h.call('GET', '/api/events/my-applications', { as: 'usr_ten1' })).data
    const detail = (await h.call('GET', `/api/events/${event.slug}`)).data.event

    // Same field name and same format as GET /api/events/:slug, so a client can render eventStartsAt in the
    // event's local time rather than the viewer's.
    expect(application.timeZone).toBe('America/Denver')
    expect(application.timeZone).toBe(detail.timeZone)
    expect(application.eventStartsAt).toBe(detail.startsAt)
  })

  test('withdrawing is limited to the member\'s own application, and only to withdrawn', async () => {
    const h = harness(seed())
    const event = await publishedEvent(h)
    const mine = await applyForBooth(h, event.slug, 'usr_ten1')

    // Another member's application id is a 404, not a 403.
    const theirs = await applyForBooth(h, event.slug, 'usr_ten2')
    const probe = await h.call('PATCH', `/api/events/my-applications/${theirs.data.id}`, { body: { status: 'withdrawn' }, as: 'usr_ten1' })
    expect(probe.status).toBe(404)
    expect((await h.call('GET', '/api/events/my-applications', { as: 'usr_ten2' })).data[0].status).toBe('pending')

    // A member cannot accept their own application.
    expect((await h.call('PATCH', `/api/events/my-applications/${mine.data.id}`, { body: { status: 'accepted' }, as: 'usr_ten1' })).status).toBe(422)

    const withdrawn = await h.call('PATCH', `/api/events/my-applications/${mine.data.id}`, { body: { status: 'withdrawn' }, as: 'usr_ten1' })
    expect(withdrawn.status).toBe(200)
    expect(withdrawn.data.status).toBe('withdrawn')
    // Withdrawing twice is refused: the row is terminal.
    expect((await h.call('PATCH', `/api/events/my-applications/${mine.data.id}`, { body: { status: 'withdrawn' }, as: 'usr_ten1' })).status).toBe(409)
  })
})

// ---------------- Organizers decide applications ----------------

describe('GET /api/organizer/events/:id/applications', () => {
  test('the organizer sees applications of their own event, and the email only once accepted', async () => {
    const h = harness(seed())
    const event = await publishedEvent(h, 'usr_org1', { capacityBooths: 5 })
    const pending = await applyForBooth(h, event.slug, 'usr_ten1')
    const toAccept = await applyForBooth(h, event.slug, 'usr_ten2')
    await h.call('PATCH', `/api/organizer/events/${event.id}/applications/${toAccept.data.id}`, { body: { status: 'accepted' }, as: 'usr_org1' })

    const list = await h.call('GET', `/api/organizer/events/${event.id}/applications`, { as: 'usr_org1' })
    expect(list.status).toBe(200)
    const byId = Object.fromEntries(list.data.map((a: any) => [a.id, a]))
    expect(byId[pending.data.id]).not.toHaveProperty('applicantEmail')
    expect(byId[toAccept.data.id].applicantEmail).toBe('ten2@example.test')

    const filtered = await h.call('GET', `/api/organizer/events/${event.id}/applications?status=pending`, { as: 'usr_org1' })
    expect(filtered.data.map((a: any) => a.id)).toEqual([pending.data.id])
  })

  test('another organizer\'s event is 404', async () => {
    const h = harness(seed())
    const event = await publishedEvent(h, 'usr_org2')
    expect((await h.call('GET', `/api/organizer/events/${event.id}/applications`, { as: 'usr_org1' })).status).toBe(404)
    expect((await h.call('GET', `/api/organizer/events/${event.id}/applications`, { as: 'usr_plain' })).status).toBe(403)
  })
})

describe('PATCH /api/organizer/events/:id/applications/:applicationId', () => {
  test('accepting and rejecting, with a reason required to reject', async () => {
    const h = harness(seed())
    const event = await publishedEvent(h, 'usr_org1', { capacityBooths: 5 })
    const first = await applyForBooth(h, event.slug, 'usr_ten1')
    const second = await applyForBooth(h, event.slug, 'usr_ten2')

    const accepted = await h.call('PATCH', `/api/organizer/events/${event.id}/applications/${first.data.id}`, { body: { status: 'accepted' }, as: 'usr_org1' })
    expect(accepted.status).toBe(200)
    expect(accepted.data.status).toBe('accepted')
    expect(accepted.data.decidedAt).toBeString()

    const noReason = await h.call('PATCH', `/api/organizer/events/${event.id}/applications/${second.data.id}`, { body: { status: 'rejected' }, as: 'usr_org1' })
    expect(noReason.status).toBe(422)
    expect(noReason.error.code).toBe('REASON_REQUIRED')

    const rejected = await h.call('PATCH', `/api/organizer/events/${event.id}/applications/${second.data.id}`, { body: { status: 'rejected', reason: 'Too similar to another stall' }, as: 'usr_org1' })
    expect(rejected.status).toBe(200)
    expect(rejected.data.statusReason).toBe('Too similar to another stall')
    // Both decisions are in the application history, attributed to the organizer from the session.
    expect(h.store.state.history.filter(x => x.table === 'event_tenant_applications' && x.to === 'accepted'))
      .toEqual([{ table: 'event_tenant_applications', id: first.data.id, from: 'pending', to: 'accepted', actor: 'usr_org1', actor_type: 'organizer' }])
  })

  test('an application of another organizer\'s event is 404, and a foreign application id on an owned event too', async () => {
    const h = harness(seed())
    const mine = await publishedEvent(h, 'usr_org1', { capacityBooths: 5 })
    const theirs = await publishedEvent(h, 'usr_org2', { name: 'Theirs', capacityBooths: 5 })
    const theirApplication = await applyForBooth(h, theirs.slug, 'usr_ten1')

    // Addressed through their event: the event is not ours.
    expect((await h.call('PATCH', `/api/organizer/events/${theirs.id}/applications/${theirApplication.data.id}`, { body: { status: 'accepted' }, as: 'usr_org1' })).status).toBe(404)
    // Addressed through our own event: the application belongs to another event.
    expect((await h.call('PATCH', `/api/organizer/events/${mine.id}/applications/${theirApplication.data.id}`, { body: { status: 'accepted' }, as: 'usr_org1' })).status).toBe(404)
    // It is untouched.
    expect((await h.call('GET', `/api/organizer/events/${theirs.id}/applications`, { as: 'usr_org2' })).data[0].status).toBe('pending')
  })

  test('only accepted or rejected may be requested', async () => {
    const h = harness(seed())
    const event = await publishedEvent(h, 'usr_org1', { capacityBooths: 5 })
    const application = await applyForBooth(h, event.slug, 'usr_ten1')
    for (const status of ['withdrawn', 'cancelled', 'pending', 'nonsense']) {
      const r = await h.call('PATCH', `/api/organizer/events/${event.id}/applications/${application.data.id}`, { body: { status }, as: 'usr_org1' })
      expect(r.status).toBe(422)
    }
  })

  test('accepting beyond capacity is refused with 409 CAPACITY_REACHED', async () => {
    const h = harness(seed())
    const event = await publishedEvent(h, 'usr_org1', { capacityBooths: 1 })
    const first = await applyForBooth(h, event.slug, 'usr_ten1')
    const second = await applyForBooth(h, event.slug, 'usr_ten2')
    expect((await h.call('PATCH', `/api/organizer/events/${event.id}/applications/${first.data.id}`, { body: { status: 'accepted' }, as: 'usr_org1' })).status).toBe(200)
    const over = await h.call('PATCH', `/api/organizer/events/${event.id}/applications/${second.data.id}`, { body: { status: 'accepted' }, as: 'usr_org1' })
    expect(over.status).toBe(409)
    expect(over.error.code).toBe('CAPACITY_REACHED')
  })

  /**
   * The race the capacity rule exists for: two accepts for the last remaining booth, issued together. The decision is
   * taken inside the transaction that also writes the row, so exactly one wins and the other is refused — the count
   * never exceeds capacity.
   */
  test('two simultaneous accepts for the last booth cannot both succeed', async () => {
    const h = harness(seed())
    const event = await publishedEvent(h, 'usr_org1', { capacityBooths: 1 })
    const first = await applyForBooth(h, event.slug, 'usr_ten1')
    const second = await applyForBooth(h, event.slug, 'usr_ten2')

    const accept = (id: string) => h.call('PATCH', `/api/organizer/events/${event.id}/applications/${id}`, { body: { status: 'accepted' }, as: 'usr_org1' })
    const results = await Promise.all([accept(first.data.id), accept(second.data.id)])

    expect(results.filter(r => r.status === 200)).toHaveLength(1)
    const refused = results.filter(r => r.status === 409)
    expect(refused).toHaveLength(1)
    expect(refused[0].error.code).toBe('CAPACITY_REACHED')
    expect(h.store.state.applications.filter(a => a.status === 'accepted')).toHaveLength(1)
  })

  test('ten simultaneous accepts for three booths accept exactly three', async () => {
    // Ten applicants, three booths.
    const fixtures = seed()
    for (let i = 0; i < 10; i++) fixtures.users.push({ id: `usr_m${i}`, full_name: `Member ${i}`, email: `m${i}@example.test` })
    const hh = harness(fixtures)
    const event = await publishedEvent(hh, 'usr_org1', { capacityBooths: 3 })
    const applications: string[] = []
    for (let i = 0; i < 10; i++) applications.push((await applyForBooth(hh, event.slug, `usr_m${i}`)).data.id)

    const results = await Promise.all(applications.map(id =>
      hh.call('PATCH', `/api/organizer/events/${event.id}/applications/${id}`, { body: { status: 'accepted' }, as: 'usr_org1' })))

    expect(results.filter(r => r.status === 200)).toHaveLength(3)
    expect(results.filter(r => r.error?.code === 'CAPACITY_REACHED')).toHaveLength(7)
    expect(hh.store.state.applications.filter(a => a.status === 'accepted')).toHaveLength(3)
  })
})

// ---------------- Organizers assign booths ----------------

describe('POST /api/organizer/events/:id/booths', () => {
  const accepted = async (h: Harness, capacity = 3) => {
    const event = await publishedEvent(h, 'usr_org1', { capacityBooths: capacity })
    const application = await applyForBooth(h, event.slug, 'usr_ten1')
    await h.call('PATCH', `/api/organizer/events/${event.id}/applications/${application.data.id}`, { body: { status: 'accepted' }, as: 'usr_org1' })
    return { event, applicationId: application.data.id }
  }

  test('a booth is assigned to an accepted application', async () => {
    const h = harness(seed())
    const { event, applicationId } = await accepted(h)
    const booth = await h.call('POST', `/api/organizer/events/${event.id}/booths`, { body: { boothCode: 'A1', applicationId, sellsDescription: 'Mugs' }, as: 'usr_org1' })
    expect(booth.status).toBe(201)
    // The assignment response is the booth row itself; the applicant's name comes from the list join.
    expect(booth.data).toMatchObject({ boothCode: 'A1', status: 'assigned', sellsDescription: 'Mugs', applicationId })
    expect((await h.call('GET', `/api/organizer/events/${event.id}/booths`, { as: 'usr_org1' })).data[0].applicantName).toBe('Tenant One')
    expect(h.store.state.history.at(-1)).toMatchObject({ table: 'event_booths', to: 'assigned', actor: 'usr_org1', actor_type: 'organizer' })
  })

  test('a duplicate code is 409 BOOTH_TAKEN, and so is a second booth for the same applicant', async () => {
    const h = harness(seed())
    const { event, applicationId } = await accepted(h)
    const other = await applyForBooth(h, event.slug, 'usr_ten2')
    await h.call('PATCH', `/api/organizer/events/${event.id}/applications/${other.data.id}`, { body: { status: 'accepted' }, as: 'usr_org1' })
    expect((await h.call('POST', `/api/organizer/events/${event.id}/booths`, { body: { boothCode: 'A1', applicationId }, as: 'usr_org1' })).status).toBe(201)

    const dupCode = await h.call('POST', `/api/organizer/events/${event.id}/booths`, { body: { boothCode: 'A1', applicationId: other.data.id }, as: 'usr_org1' })
    expect(dupCode.status).toBe(409)
    expect(dupCode.error.code).toBe('BOOTH_TAKEN')

    const dupApplicant = await h.call('POST', `/api/organizer/events/${event.id}/booths`, { body: { boothCode: 'A2', applicationId }, as: 'usr_org1' })
    expect(dupApplicant.status).toBe(409)
    expect(dupApplicant.error.code).toBe('BOOTH_TAKEN')
  })

  test('an application that is not accepted cannot get a booth', async () => {
    const h = harness(seed())
    const event = await publishedEvent(h, 'usr_org1', { capacityBooths: 3 })
    const pending = await applyForBooth(h, event.slug, 'usr_ten1')
    const attempt = await h.call('POST', `/api/organizer/events/${event.id}/booths`, { body: { boothCode: 'A1', applicationId: pending.data.id }, as: 'usr_org1' })
    expect(attempt.status).toBe(409)
    expect(attempt.error.code).toBe('INVALID_BOOTH')
  })

  test('booths cannot exceed capacity, including under simultaneous assignment', async () => {
    const fixtures = seed()
    for (let i = 0; i < 4; i++) fixtures.users.push({ id: `usr_b${i}`, full_name: `Booth ${i}`, email: `b${i}@example.test` })
    const hh = harness(fixtures)
    const event = await publishedEvent(hh, 'usr_org1', { capacityBooths: 2 })
    const ids: string[] = []
    for (let i = 0; i < 4; i++) {
      const a = await applyForBooth(hh, event.slug, `usr_b${i}`)
      // Capacity also limits accepted applications, so only two can be accepted; assign from those.
      if ((await hh.call('PATCH', `/api/organizer/events/${event.id}/applications/${a.data.id}`, { body: { status: 'accepted' }, as: 'usr_org1' })).status === 200)
        ids.push(a.data.id)
    }
    expect(ids).toHaveLength(2)
    const results = await Promise.all(ids.map((id, i) =>
      hh.call('POST', `/api/organizer/events/${event.id}/booths`, { body: { boothCode: 'B' + i, applicationId: id }, as: 'usr_org1' })))
    expect(results.every(r => r.status === 201)).toBe(true)
    expect(hh.store.state.booths.filter(b => b.status === 'assigned')).toHaveLength(2)
  })

  test('validation and ownership', async () => {
    const h = harness(seed())
    const { event, applicationId } = await accepted(h)
    const badCode = await h.call('POST', `/api/organizer/events/${event.id}/booths`, { body: { boothCode: 'way-too-long-a-booth-code', applicationId }, as: 'usr_org1' })
    expect(badCode.status).toBe(422)
    expect(badCode.error.details.map((d: any) => d.field)).toContain('boothCode')
    const noApplication = await h.call('POST', `/api/organizer/events/${event.id}/booths`, { body: { boothCode: 'A1' }, as: 'usr_org1' })
    expect(noApplication.status).toBe(422)
    // Another organizer cannot assign a booth at this event.
    expect((await h.call('POST', `/api/organizer/events/${event.id}/booths`, { body: { boothCode: 'A9', applicationId }, as: 'usr_org2' })).status).toBe(404)
  })
})

describe('GET and PATCH /api/organizer/events/:id/booths', () => {
  const withBooth = async (h: Harness) => {
    const event = await publishedEvent(h, 'usr_org1', { capacityBooths: 3 })
    const application = await applyForBooth(h, event.slug, 'usr_ten1')
    await h.call('PATCH', `/api/organizer/events/${event.id}/applications/${application.data.id}`, { body: { status: 'accepted' }, as: 'usr_org1' })
    const booth = await h.call('POST', `/api/organizer/events/${event.id}/booths`, { body: { boothCode: 'A1', applicationId: application.data.id, sellsDescription: 'Mugs' }, as: 'usr_org1' })
    return { event, boothId: booth.data.id }
  }

  test('the organizer lists the booths of their own event', async () => {
    const h = harness(seed())
    const { event } = await withBooth(h)
    const list = await h.call('GET', `/api/organizer/events/${event.id}/booths`, { as: 'usr_org1' })
    expect(list.status).toBe(200)
    expect(list.data.map((b: any) => b.boothCode)).toEqual(['A1'])
    expect((await h.call('GET', `/api/organizer/events/${event.id}/booths`, { as: 'usr_org2' })).status).toBe(404)
  })

  test('a booth is renamed, then released, and a released booth cannot change again', async () => {
    const h = harness(seed())
    const { event, boothId } = await withBooth(h)
    const renamed = await h.call('PATCH', `/api/organizer/events/${event.id}/booths/${boothId}`, { body: { boothCode: 'B2', sellsDescription: 'Bowls' }, as: 'usr_org1' })
    expect(renamed.status).toBe(200)
    expect(renamed.data).toMatchObject({ boothCode: 'B2', sellsDescription: 'Bowls' })

    const released = await h.call('PATCH', `/api/organizer/events/${event.id}/booths/${boothId}`, { body: { status: 'released' }, as: 'usr_org1' })
    expect(released.status).toBe(200)
    expect(released.data.status).toBe('released')
    expect(released.data.releasedAt).toBeString()

    const again = await h.call('PATCH', `/api/organizer/events/${event.id}/booths/${boothId}`, { body: { status: 'released' }, as: 'usr_org1' })
    expect(again.status).toBe(409)
    expect(again.error.code).toBe('BOOTH_RELEASED')
  })

  test('a released code frees up for another booth', async () => {
    const h = harness(seed())
    const { event, boothId } = await withBooth(h)
    await h.call('PATCH', `/api/organizer/events/${event.id}/booths/${boothId}`, { body: { status: 'released' }, as: 'usr_org1' })
    const other = await applyForBooth(h, event.slug, 'usr_ten2')
    await h.call('PATCH', `/api/organizer/events/${event.id}/applications/${other.data.id}`, { body: { status: 'accepted' }, as: 'usr_org1' })
    const reused = await h.call('POST', `/api/organizer/events/${event.id}/booths`, { body: { boothCode: 'A1', applicationId: other.data.id }, as: 'usr_org1' })
    expect(reused.status).toBe(201)
  })

  test('a booth of another organizer\'s event is 404, and an empty patch is 422', async () => {
    const h = harness(seed())
    const { event, boothId } = await withBooth(h)
    expect((await h.call('PATCH', `/api/organizer/events/${event.id}/booths/${boothId}`, { body: { status: 'released' }, as: 'usr_org2' })).status).toBe(404)
    expect((await h.call('PATCH', `/api/organizer/events/${event.id}/booths/${boothId}`, { body: {}, as: 'usr_org1' })).status).toBe(422)
    expect((await h.call('PATCH', `/api/organizer/events/${event.id}/booths/bth_nope`, { body: { status: 'released' }, as: 'usr_org1' })).status).toBe(404)
  })
})

// ---------------- Actor provenance ----------------

describe('the transaction actor comes only from the session', () => {
  test('nothing a client sends can change the actor', async () => {
    const h = harness(seed())
    const event = await publishedEvent(h, 'usr_org1')
    h.store.state.actors.length = 0

    // Every one of these bodies tries to name a different actor.
    await applyForBooth(h, event.slug, 'usr_ten1', {
      actor: 'usr_org1', actorType: 'staff', applicantUserId: 'usr_ten2', vbx: { actor: 'usr_org2' },
    } as any)
    await h.call('PUT', `/api/organizer/events/${event.id}`, {
      body: { ...eventBody({ name: 'Renamed' }), actor: 'usr_ten1', actorType: 'system', organizerId: 'org_two' },
      as: 'usr_org1',
    })

    expect(h.store.state.actors).toEqual([
      { id: 'usr_ten1', kind: 'tenant' },
      { id: 'usr_org1', kind: 'organizer' },
    ])
    // The application is the signed-in member's, not the id named in the body.
    expect(h.store.state.applications.map(a => a.applicant_user_id)).toEqual(['usr_ten1'])
    // The event still belongs to the first organizer.
    expect(h.store.state.events[0].organizer_id).toBe('org_one')
  })

  test('every write is recorded in history with the acting session user', async () => {
    const h = harness(seed())
    const event = await publishedEvent(h, 'usr_org1', { capacityBooths: 2 })
    const application = await applyForBooth(h, event.slug, 'usr_ten1')
    await h.call('PATCH', `/api/organizer/events/${event.id}/applications/${application.data.id}`, { body: { status: 'accepted' }, as: 'usr_org1' })

    expect(h.store.state.history.map(x => [x.table, x.to, x.actor, x.actor_type])).toEqual([
      ['events', 'draft', 'usr_org1', 'organizer'],
      ['events', 'published', 'usr_org1', 'organizer'],
      ['event_tenant_applications', 'pending', 'usr_ten1', 'tenant'],
      ['event_tenant_applications', 'accepted', 'usr_org1', 'organizer'],
    ])
  })
})
