// Event Bazaar API (#118) against a real PostgreSQL: the routes of src/routes/events.ts with the real event store
// (src/lib/event-store.ts) and the real driver, on the DISPOSABLE cluster that
// docs/database/audit/tools/verify-event-bazaar.sh creates (it checks cluster_name = 'vbx-event-verify'). Runs after
// event-bazaar.integration.ts in the same cluster, so its own fixtures use separate ids. Not discovered by `bun test`.
//
// What it proves that the offline suite (fake store) cannot:
//   1. Two accepts for the last booth, both provably waiting on the same event row lock, end as one 200 and one 409.
//   2. An organizer cannot read or change another organizer's event, applications or booths through any route (404),
//      and nothing in the database changes.
//   3. An actor that does not match (wrong kind, disabled member, another organizer, an unnamed system job) is refused
//      by the database even when the API layer is bypassed or the session is stale, and the transaction-local actor
//      never leaks to the next statement on a pooled connection.
//
// The session is the one thing that is simulated: requireMember resolves the member from a test header against the
// users table, the way the offline harness does. Login and tokens are covered by the existing auth suites.
import { SQL } from 'bun'

const port = Number(process.env.VBX_EV_PORT), socket = process.env.VBX_EV_SOCKET!, appPw = process.env.VBX_EV_APP_PASSWORD!
if (!port || !socket || !appPw) throw new Error('run through docs/database/audit/tools/verify-event-bazaar.sh')
const su = new SQL({ path: socket + '/.s.PGSQL.' + port, username: 'supabase_admin', database: 'postgres', max: 2 })
const [{ cluster }] = await su`select current_setting('cluster_name') as cluster`
if (cluster !== 'vbx-event-verify') throw new Error('not the disposable event-verify cluster; refusing')

// The API's own database client, as vb_app over loopback scram, configured only for this process.
Object.assign(process.env, {
  NODE_ENV: 'test', DATABASE_SCHEMA: 'voxbazaar', DATABASE_SSL_MODE: 'disable', DATABASE_POOL_MAX: '4',
  DATABASE_URL: `postgres://vb_app:${appPw}@127.0.0.1:${port}/postgres`,
})
const { ApiError, Router } = await import('../src/lib/http')
const { eventRoutes } = await import('../src/routes/events')
const { eventStore } = await import('../src/lib/event-store')
const { sql } = await import('../src/lib/db')

let passed = 0, failed = 0
const ok = (name: string) => { passed++; console.log('PASS ' + name) }
const bad = (name: string, info: string) => { failed++; console.log('FAIL ' + name + ' :: ' + info) }
const check = (name: string, cond: boolean, info: unknown) => cond ? ok(name) : bad(name, JSON.stringify(info))
const [{ v }] = await su`select current_setting('server_version_num')::int as v`
console.log('api suite server_version_num ' + v)

// ---------- Router with the real store; the session is resolved from the users table ----------
const router = new Router()
eventRoutes(router, {
  store: eventStore,
  requireMember: async (ctx) => {
    const id = ctx.req.headers.get('x-test-user')
    if (!id) throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in to continue.')
    const [u] = await su`select id, role, status from voxbazaar.users where id = ${id}`
    // x-test-stale: a session resolved just before the member was disabled. Only the database can still refuse.
    if (!u || (u.status !== 'active' && !ctx.req.headers.get('x-test-stale'))) throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in to continue.')
    return { id: u.id, role: u.role, shopId: null }
  },
})
type Res = { status: number; data: any; error: any }
async function call(method: string, path: string, as: string | null, body?: unknown, stale = false): Promise<Res> {
  const url = new URL('http://localhost:4000' + path)
  const hit = router.match(method, url.pathname)
  if (!hit || hit === 'method') return { status: 404, data: null, error: { code: 'NO_ROUTE' } }
  const headers: Record<string, string> = {}
  if (as) headers['x-test-user'] = as
  if (stale) headers['x-test-stale'] = '1'
  const ctx: any = { req: new Request(url, { method, headers }), url, params: hit.params, query: url.searchParams, body, ip: '127.0.0.1', cookies: {}, setCookie: [] }
  try {
    const result: any = await hit.handler(ctx)
    return { status: method === 'POST' ? 201 : 200, data: result?.__envelope ? result.data : result, error: null }
  } catch (e: any) {
    if (e instanceof ApiError) return { status: e.status, data: null, error: { code: e.code } }
    return { status: 500, data: null, error: { code: 'UNEXPECTED', message: String(e?.message ?? e) } }
  }
}
const brief = (r: Res) => ({ status: r.status, code: r.error?.code })

// ---------- Fixtures (superuser; organizer records go through the guards with a real actor) ----------
const H = '$argon2id$v=19$m=65536,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNo'
for (const id of ['usr_apio1', 'usr_apio2', 'usr_apit1', 'usr_apit2', 'usr_apit3', 'usr_apix1'])
  await su`insert into voxbazaar.users (id, email, password_hash, full_name) values (${id}, ${id + '@example.test'}, ${H}, ${'Member ' + id})`
const [{ id: STAFF }] = await su`select id from voxbazaar.users where staff_role = 'super_admin' and status = 'active' order by id limit 1`
const asActor = (who: string, kind: string, fn: (tx: any) => Promise<unknown>) => su.begin(async (tx: any) => {
  await tx`select set_config('vbx.actor', ${who}, true), set_config('vbx.actor_type', ${kind}, true)`
  return fn(tx)
})
for (const [org, user, name] of [['org_apio1', 'usr_apio1', 'First Market Co'], ['org_apio2', 'usr_apio2', 'Second Market Co']]) {
  await asActor(user, 'organizer', tx => tx`insert into voxbazaar.event_organizers (id, user_id, public_name, contact_email, city, state)
    values (${org}, ${user}, ${name}, ${user + '@example.test'}, 'Pittsburgh', 'PA')`)
  await asActor(STAFF, 'staff', tx => tx`update voxbazaar.event_organizers set status = 'approved' where id = ${org}`)
}
const at = (hours: number) => new Date(Date.now() + hours * 3600e3).toISOString()
const eventBody = (over: Record<string, unknown> = {}) => ({ name: 'Riverfront Makers Market', description: 'A weekend market.',
  startsAt: at(72), endsAt: at(78), timeZone: 'America/New_York', city: 'Pittsburgh', state: 'PA', ...over })
async function openEvent(owner: string, over: Record<string, unknown> = {}) {
  const created = await call('POST', '/api/organizer/events', owner, eventBody(over))
  if (created.status !== 201) throw new Error('fixture event: ' + JSON.stringify(created))
  const id = created.data.id
  for (const body of [{ status: 'published' }, { applicationsOpen: true }]) {
    const r = await call('PATCH', `/api/organizer/events/${id}`, owner, body)
    if (r.status !== 200) throw new Error('fixture event: ' + JSON.stringify(r))
  }
  return { id, slug: created.data.slug as string }
}
const apply = (slug: string, as: string, stale = false) => call('POST', `/api/events/${slug}/applications`, as, { sellsDescription: 'Hand-thrown mugs' }, stale)

// ---------- 0. Every INSERT … RETURNING of the store, through its route ----------
// event-store.ts has three inserts: events (RETURNING the shared e.-prefixed column list), applications and booths
// (RETURNING plain column lists). Each must return the row a client sees; the event insert must stop on failure,
// because every later check needs an event.
{
  const created = await call('POST', '/api/organizer/events', 'usr_apio1', eventBody({ capacityBooths: 3 }))
  check('organizer creates an event through the API (insert into events … returning)',
    created.status === 201 && typeof created.data?.id === 'string' && created.data?.status === 'draft', { status: created.status, error: created.error })
  if (created.status !== 201) {
    console.log(`API RESULT FAIL passed=${passed} failed=${failed} (stopped: no event can be created)`)
    await Promise.all([sql.close(), su.close()])
    process.exit(1)
  }
  const id = created.data.id
  await call('PATCH', `/api/organizer/events/${id}`, 'usr_apio1', { status: 'published' })
  await call('PATCH', `/api/organizer/events/${id}`, 'usr_apio1', { applicationsOpen: true })
  const applied = await apply(created.data.slug, 'usr_apit3')
  check('member applies through the API (insert into event_tenant_applications … returning)',
    applied.status === 201 && applied.data?.status === 'pending', { status: applied.status, error: applied.error })
  await call('PATCH', `/api/organizer/events/${id}/applications/${applied.data?.id}`, 'usr_apio1', { status: 'accepted' })
  const booth = await call('POST', `/api/organizer/events/${id}/booths`, 'usr_apio1', { boothCode: 'D1', applicationId: applied.data?.id, sellsDescription: 'Mugs' })
  check('organizer assigns a booth through the API (insert into event_booths … returning)',
    booth.status === 201 && booth.data?.boothCode === 'D1' && booth.data?.status === 'assigned', { status: booth.status, error: booth.error, data: booth.data })
}

/** Holds the event row lock until `ready` sees the expected number of sessions waiting on it, then releases it. */
async function underHeldEventLock(eventId: string, waiting: number, start: () => Promise<Res>[]) {
  const holder = new SQL({ path: socket + '/.s.PGSQL.' + port, username: 'supabase_admin', database: 'postgres', max: 1 })
  let release!: () => void
  const released = new Promise<void>(r => (release = r))
  let locked!: () => void
  const lockTaken = new Promise<void>(r => (locked = r))
  const held = holder.begin(async (tx: any) => {
    await tx`select id from voxbazaar.events where id = ${eventId} for update`
    locked()
    await released
  })
  await lockTaken
  const requests = start()
  let seen = 0
  for (let i = 0; i < 200 && seen < waiting; i++) {
    const [{ n }] = await su`select count(*)::int as n from pg_stat_activity
      where usename = 'vb_app' and wait_event_type = 'Lock' and state = 'active'`
    seen = n
    if (seen < waiting) await Bun.sleep(25)
  }
  release()
  await held
  await holder.close()
  return { seen, results: await Promise.all(requests) }
}

// ---------- 1. Concurrent accept for the last booth ----------
for (let round = 1; round <= 3; round++) {
  const ev = await openEvent('usr_apio1', { capacityBooths: 1 })
  const a1 = await apply(ev.slug, 'usr_apit1'), a2 = await apply(ev.slug, 'usr_apit2')
  if (a1.status !== 201 || a2.status !== 201) { bad(`race round ${round}: fixtures`, JSON.stringify([brief(a1), brief(a2)])); continue }
  const accept = (appId: string) => call('PATCH', `/api/organizer/events/${ev.id}/applications/${appId}`, 'usr_apio1', { status: 'accepted' })
  const { seen, results } = await underHeldEventLock(ev.id, 2, () => [accept(a1.data.id), accept(a2.data.id)])
  const statuses = results.map(r => r.status).sort()
  const codes = results.filter(r => r.status !== 200).map(r => r.error?.code)
  const [{ accepted, hist }] = await su`select
    (select count(*)::int from voxbazaar.event_tenant_applications where event_id = ${ev.id} and status = 'accepted') as accepted,
    (select count(*)::int from voxbazaar.event_tenant_application_history h join voxbazaar.event_tenant_applications a on a.id = h.application_id
      where a.event_id = ${ev.id} and h.to_status = 'accepted') as hist`
  check(`concurrent accept round ${round}: both requests waited on the event lock`, seen === 2, { seen })
  check(`concurrent accept round ${round}: one 200, one 409 CAPACITY_REACHED`,
    JSON.stringify(statuses) === '[200,409]' && codes[0] === 'CAPACITY_REACHED', results.map(brief))
  check(`concurrent accept round ${round}: database holds exactly 1 accepted, 1 history row`, accepted === 1 && hist === 1, { accepted, hist })
}

// Two booth assignments with the same code, under the same held lock: one wins, the other is BOOTH_TAKEN.
{
  const ev = await openEvent('usr_apio1', { capacityBooths: 2 })
  const ids: string[] = []
  for (const t of ['usr_apit1', 'usr_apit2']) {
    const a = await apply(ev.slug, t)
    await call('PATCH', `/api/organizer/events/${ev.id}/applications/${a.data.id}`, 'usr_apio1', { status: 'accepted' })
    ids.push(a.data.id)
  }
  const assign = (appId: string) => call('POST', `/api/organizer/events/${ev.id}/booths`, 'usr_apio1', { boothCode: 'B1', applicationId: appId, sellsDescription: 'Mugs' })
  const { seen, results } = await underHeldEventLock(ev.id, 2, () => ids.map(assign))
  const [{ n }] = await su`select count(*)::int as n from voxbazaar.event_booths where event_id = ${ev.id} and booth_code = 'B1' and status = 'assigned'`
  check('concurrent booth code: both waited, one 201, one 409 BOOTH_TAKEN, one row',
    seen === 2 && JSON.stringify(results.map(r => r.status).sort()) === '[201,409]' && results.some(r => r.error?.code === 'BOOTH_TAKEN') && n === 1,
    { seen, results: results.map(brief), n })
}

// ---------- 2. Isolation between organizers ----------
{
  const ev = await openEvent('usr_apio1', { capacityBooths: 5 })
  const app1 = await apply(ev.slug, 'usr_apit3')
  await call('PATCH', `/api/organizer/events/${ev.id}/applications/${app1.data.id}`, 'usr_apio1', { status: 'accepted' })
  const booth = await call('POST', `/api/organizer/events/${ev.id}/booths`, 'usr_apio1', { boothCode: 'C1', applicationId: app1.data.id, sellsDescription: 'Mugs' })
  const other = await openEvent('usr_apio2')
  const otherApp = await apply(other.slug, 'usr_apit1')
  const snapshot = async () => JSON.stringify(await su`select
    (select row_to_json(e) from voxbazaar.events e where id = ${ev.id}) as event,
    (select json_agg(a order by a.id) from voxbazaar.event_tenant_applications a where event_id = ${ev.id}) as apps,
    (select json_agg(b order by b.id) from voxbazaar.event_booths b where event_id = ${ev.id}) as booths,
    (select count(*)::int from voxbazaar.event_status_history where event_id = ${ev.id}) as eh`)
  const before = await snapshot()
  const probes: [string, string, unknown?][] = [
    ['PUT', `/api/organizer/events/${ev.id}`, eventBody({ name: 'Taken over' })],
    ['PATCH', `/api/organizer/events/${ev.id}`, { status: 'cancelled', reason: 'mine now' }],
    ['PATCH', `/api/organizer/events/${ev.id}`, { applicationsOpen: false }],
    ['GET', `/api/organizer/events/${ev.id}/applications`],
    ['PATCH', `/api/organizer/events/${ev.id}/applications/${app1.data.id}`, { status: 'rejected', reason: 'no' }],
    ['GET', `/api/organizer/events/${ev.id}/booths`],
    ['POST', `/api/organizer/events/${ev.id}/booths`, { boothCode: 'Z9', applicationId: app1.data.id, sellsDescription: 'x' }],
    ['PATCH', `/api/organizer/events/${ev.id}/booths/${booth.data.id}`, { status: 'released' }],
  ]
  const results: { m: string; p: string; status: number; code: any }[] = []
  for (const [m, p, b] of probes) results.push({ m, p: p.replace(ev.id, ':event'), ...brief(await call(m, p, 'usr_apio2', b)) })
  check('organizer 2 gets 404 on every route of organizer 1\'s event (8 routes)', results.every(r => r.status === 404), results)
  const list = await call('GET', '/api/organizer/events', 'usr_apio2')
  check('organizer 2\'s own list never contains organizer 1\'s events',
    list.status === 200 && list.data.length > 0 && list.data.every((e: any) => e.id !== ev.id), { status: list.status, ids: list.data?.map((e: any) => e.id) })
  const cross = await call('PATCH', `/api/organizer/events/${ev.id}/applications/${otherApp.data.id}`, 'usr_apio1', { status: 'accepted' })
  check('organizer 1 cannot decide an application of organizer 2\'s event through its own event (404)', cross.status === 404, brief(cross))
  const crossBooth = await call('POST', `/api/organizer/events/${ev.id}/booths`, 'usr_apio1', { boothCode: 'X1', applicationId: otherApp.data.id, sellsDescription: 'x' })
  check('organizer 1 cannot give its booth to organizer 2\'s applicant (404)', crossBooth.status === 404, brief(crossBooth))
  const withdraw = await call('PATCH', `/api/events/my-applications/${app1.data.id}`, 'usr_apit1', { status: 'withdrawn' })
  check('a member cannot withdraw another member\'s application (404)', withdraw.status === 404, brief(withdraw))
  const mine = await call('GET', '/api/events/my-applications', 'usr_apit1')
  check('my-applications lists only the member\'s own rows', mine.status === 200 && mine.data.every((a: any) => a.id !== app1.data.id), { n: mine.data?.length })
  check('nothing changed in the database for organizer 1\'s event', (await snapshot()) === before, 'snapshot differs')
}

// ---------- 3. Mismatched actors are refused by the database ----------
{
  const ev = await openEvent('usr_apio1')
  const dbError = async (actor: any, fn: (tx: any) => Promise<unknown>) => {
    try { await eventStore.transaction(actor, fn); return 'succeeded' } catch (e: any) { return String(e?.message ?? e) }
  }
  const e1 = await dbError({ id: 'usr_apit1', kind: 'staff' }, tx => tx.setEventStatus(ev.id, 'draft', 'pretending to be staff'))
  check('store bypassing the API: a member acting as staff is refused (VBX_ACTOR_NOT_AUTHORIZED)', e1.includes('VBX_ACTOR_NOT_AUTHORIZED'), e1)
  const e2 = await dbError({ id: 'usr_apio2', kind: 'organizer' }, tx => tx.setEventStatus(ev.id, 'cancelled', 'not my event'))
  check('store bypassing the API: another organizer as actor is refused (VBX_NOT_YOURS)', e2.includes('VBX_NOT_YOURS'), e2)
  const e3 = await dbError({ id: 'usr_ghost9', kind: 'organizer' }, tx => tx.setApplicationsOpen(ev.id, false, null))
  check('store bypassing the API: an unknown member as actor is refused', e3.includes('VBX_ACTOR_NOT_AUTHORIZED'), e3)
  const e4 = await dbError({ id: 'cron', kind: 'system' }, tx => tx.setEventStatus(ev.id, 'completed', ''))
  check('store bypassing the API: an unnamed system job is refused', e4.includes('VBX_ACTOR_NOT_AUTHORIZED'), e4)
  const e5 = await dbError({ id: 'usr_apio1', kind: 'tenant' }, tx => tx.setEventStatus(ev.id, 'cancelled', 'wrong kind'))
  check('store bypassing the API: the owner acting with the wrong kind (tenant) is refused', e5 !== 'succeeded', e5)

  // A session resolved just before the member was disabled: the route lets it through, the database does not.
  await su`update voxbazaar.users set status = 'disabled' where id = 'usr_apix1'`
  const stale = await apply(ev.slug, 'usr_apix1', true)
  check('stale session of a disabled member: application refused by the database (403 FORBIDDEN)', stale.status === 403 && stale.error?.code === 'FORBIDDEN', brief(stale))
  const fresh = await apply(ev.slug, 'usr_apix1')
  check('disabled member with a normal session: 401', fresh.status === 401, brief(fresh))
  const notOrg = await call('POST', '/api/organizer/events', 'usr_apit2', eventBody())
  check('a member who is not an organizer cannot create an event (403)', notOrg.status === 403, brief(notOrg))
  const [{ rows }] = await su`select count(*)::int as rows from voxbazaar.event_tenant_applications where applicant_user_id = 'usr_apix1'`
  check('no row was written for the refused actors', rows === 0, { rows })

  // The actor is transaction-local: after many API transactions, no pooled connection still carries one.
  const leaks = await Promise.all(Array.from({ length: 8 }, () => sql`select coalesce(current_setting('vbx.actor', true), '') as a, coalesce(current_setting('vbx.actor_type', true), '') as k`))
  const leaked = leaks.map(r => r[0]).filter((r: any) => r.a !== '' || r.k !== '')
  check('no pooled connection keeps vbx.actor after its transaction', leaked.length === 0, leaked)
  const history = await su`select actor, actor_type from voxbazaar.event_status_history where event_id = ${ev.id} order by id`
  check('event history names the session user as organizer for every API change',
    history.length >= 2 && history.every((h: any) => h.actor === 'usr_apio1' && h.actor_type === 'organizer'), history)
}

console.log(`API RESULT ${failed ? 'FAIL' : 'PASS'} passed=${passed} failed=${failed}`)
await Promise.all([sql.close(), su.close()])
process.exit(failed ? 1 : 0)
