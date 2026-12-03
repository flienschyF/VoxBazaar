// Event Bazaar migrations 0015-0016: real-database checks. Runs ONLY against the disposable cluster that
// docs/database/audit/tools/verify-event-bazaar.sh creates (it checks cluster_name = 'vbx-event-verify'). Fixtures are
// written as the local bootstrap superuser; everything under test runs as vb_app with a transaction-local actor, as the API
// will. Not discovered by `bun test`.
import { SQL } from 'bun'

const port = Number(process.env.VBX_EV_PORT), socket = process.env.VBX_EV_SOCKET!, appPw = process.env.VBX_EV_APP_PASSWORD!
const su = new SQL({ path: socket + '/.s.PGSQL.' + port, username: 'supabase_admin', database: 'postgres', max: 2 })
const app = () => new SQL({ hostname: '127.0.0.1', port, username: 'vb_app', password: appPw, database: 'postgres', max: 1, tls: false })
const A = app(), B = app()
let passed = 0, failed = 0
const ok = (name: string) => { passed++; console.log('PASS ' + name) }
const bad = (name: string, info: string) => { failed++; console.log('FAIL ' + name + ' :: ' + info) }
type Kind = 'organizer' | 'tenant' | 'staff' | 'system' | null
async function act<T>(who: string | null, kind: Kind, fn: (tx: any) => Promise<T>, conn = A): Promise<T> {
  return conn.begin(async (tx: any) => {
    if (who) await tx`select set_config('vbx.actor', ${who}, true)`
    if (kind) await tx`select set_config('vbx.actor_type', ${kind}, true)`
    return fn(tx)
  })
}
async function expectOk(name: string, fn: () => Promise<unknown>) {
  try { await fn(); ok(name) } catch (e: any) { bad(name, String(e?.message ?? e)) }
}
async function expectErr(name: string, needle: string, fn: () => Promise<unknown>) {
  try { await fn(); bad(name, 'succeeded, expected ' + needle) }
  catch (e: any) { const m = String(e?.message ?? e) + ' ' + String(e?.errno ?? e?.code ?? ''); m.includes(needle) ? ok(name) : bad(name, m) }
}
const one = async (q: Promise<any[]>) => (await q)[0]
const hist = async (table: string, col: string, id: string) =>
  [...await su.unsafe(`select from_status, to_status, actor, actor_type, reason from voxbazaar.${table} where ${col} = $1 order by id`, [id])]

const [{ cluster }] = await su`select current_setting('cluster_name') as cluster`
if (cluster !== 'vbx-event-verify') throw new Error('not the disposable event-verify cluster; refusing')
const [{ v }] = await su`select current_setting('server_version_num')::int as v`
console.log('server_version_num ' + v)

// Fixtures (superuser): members, one seller with a shop.
const H = '$argon2id$v=19$m=65536,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNo'
for (const [id, email] of [['usr_org1', 'org1@example.test'], ['usr_org2', 'org2@example.test'], ['usr_ten1', 'ten1@example.test'],
  ['usr_ten2', 'ten2@example.test'], ['usr_ten3', 'ten3@example.test'], ['usr_off', 'off@example.test']])
  await su`insert into voxbazaar.users (id, email, password_hash, full_name) values (${id}, ${email}, ${H}, ${'Member ' + id})`
await su`update voxbazaar.users set status = 'disabled' where id = 'usr_off'`
await su`insert into voxbazaar.shops (id, slug, owner_id, name, city, state) values ('shp_ten1', 'ten1-shop', 'usr_ten1', 'Ten One', 'Pittsburgh', 'PA')`
await su`update voxbazaar.users set role = 'seller', shop_id = 'shp_ten1' where id = 'usr_ten1'`
// The synthetic Super Admin that build-local-replica.sh's operator step A created.
const [{ id: STAFF }] = await su`select id from voxbazaar.users where staff_role = 'super_admin' and status = 'active' order by id limit 1`
const future = (days: number) => new Date(Date.now() + days * 86400e3).toISOString()

// ---------- E1: organizers ----------
const orgIns = (id: string, user: string) => (tx: any) =>
  tx`insert into voxbazaar.event_organizers (id, user_id, public_name, contact_email, city, state) values (${id}, ${user}, 'Market Folks', ${user + '@example.test'}, 'Pittsburgh', 'PA')`
await expectErr('organizer apply without actor is refused', 'VBX_ACTOR_REQUIRED', () => act(null, null, orgIns('org_one1', 'usr_org1')))
await expectErr('organizer apply for another user is refused', 'VBX_NOT_YOURS', () => act('usr_org2', 'organizer', orgIns('org_one1', 'usr_org1')))
await expectErr('disabled member cannot apply', 'VBX_ACTOR_NOT_AUTHORIZED', () => act('usr_off', 'organizer', orgIns('org_off1', 'usr_off')))
// Actors must exist, be active and hold the role (owner condition 2026-11-30).
await expectErr('unknown member as organizer is refused', 'VBX_ACTOR_NOT_AUTHORIZED', () => act('usr_ghost', 'organizer', orgIns('org_gho1', 'usr_ghost')))
await expectErr('a member posing as staff is refused', 'VBX_ACTOR_NOT_AUTHORIZED', () => act('usr_ten2', 'staff', orgIns('org_one1', 'usr_org1')))
await expectOk('member applies as organizer', () => act('usr_org1', 'organizer', orgIns('org_one1', 'usr_org1')))
await expectErr('vb_app cannot insert status directly', 'permission denied', () => act('usr_org2', 'organizer', (tx: any) =>
  tx`insert into voxbazaar.event_organizers (id, user_id, public_name, contact_email, city, state, status) values ('org_two2', 'usr_org2', 'X Y', 'a@b.c', 'Erie', 'PA', 'approved')`))
await expectErr('organizer cannot approve itself', 'VBX_INVALID_TRANSITION', () => act('usr_org1', 'organizer', (tx: any) => tx`update voxbazaar.event_organizers set status = 'approved' where id = 'org_one1'`))
await expectErr('a member cannot approve as staff', 'VBX_ACTOR_NOT_AUTHORIZED', () => act('usr_ten2', 'staff', (tx: any) => tx`update voxbazaar.event_organizers set status = 'approved' where id = 'org_one1'`))
await expectOk('staff approves organizer', () => act(STAFF, 'staff', (tx: any) => tx`update voxbazaar.event_organizers set status = 'approved' where id = 'org_one1'`))
{ const h = await hist('event_organizer_status_history', 'organizer_id', 'org_one1')
  JSON.stringify(h.map(r => [r.from_status, r.to_status, r.actor_type])) === JSON.stringify([[null, 'pending', 'organizer'], ['pending', 'approved', 'staff']])
    ? ok('organizer history has both steps with actors') : bad('organizer history', JSON.stringify(h)) }
await expectOk('second member applies', () => act('usr_org2', 'organizer', orgIns('org_two2', 'usr_org2')))
await expectErr('reject needs a reason', 'VBX_REASON_REQUIRED', () => act(STAFF, 'staff', (tx: any) => tx`update voxbazaar.event_organizers set status = 'rejected' where id = 'org_two2'`))
await expectOk('staff rejects with reason', () => act(STAFF, 'staff', (tx: any) => tx`update voxbazaar.event_organizers set status = 'rejected', status_reason = 'Need more detail' where id = 'org_two2'`))
await expectOk('rejected member re-applies (rejected -> pending)', () => act('usr_org2', 'organizer', (tx: any) => tx`update voxbazaar.event_organizers set status = 'pending', description = 'We run 4 markets a year' where id = 'org_two2'`))
await expectErr('vb_app cannot change user_id', 'permission denied', () => act(STAFF, 'staff', (tx: any) => tx`update voxbazaar.event_organizers set user_id = 'usr_ten1' where id = 'org_two2'`))

// ---------- E1: events ----------
const evIns = (id: string, org: string, extra: Record<string, unknown> = {}) => (tx: any) => tx`insert into voxbazaar.events ${tx({
  id, organizer_id: org, slug: id.replace('evt_', 'market-'), name: 'Spring Makers Market', starts_at: future(10), ends_at: future(11),
  time_zone: 'America/New_York', city: 'Pittsburgh', state: 'PA', ...extra })}`
await expectErr('unapproved organizer cannot create an event', 'VBX_NOT_YOURS', () => act('usr_org2', 'organizer', evIns('evt_two1', 'org_two2')))
await expectErr('unknown time zone is refused', 'VBX_INVALID_TIME_ZONE', () => act('usr_org1', 'organizer', evIns('evt_tz01', 'org_one1', { time_zone: 'Mars/Olympus' })))
await expectErr('ends before start is refused', '23514', () => act('usr_org1', 'organizer', evIns('evt_bad1', 'org_one1', { ends_at: future(9) })))
await expectErr('address without confirmation is refused', '23514', () => act('usr_org1', 'organizer', evIns('evt_adr1', 'org_one1', { venue_name: 'Market Hall', venue_address: '1 Market Sq' })))
await expectErr('address without venue name is refused', '23514', () => act('usr_org1', 'organizer', evIns('evt_adr2', 'org_one1',
  { venue_address: '1 Market Sq', public_venue_confirmed_at: new Date().toISOString(), public_venue_confirmed_by: 'usr_org1' })))
await expectErr('confirmation by another user is refused', 'VBX_CONFIRMATION_NOT_ATTRIBUTED', () => act('usr_org1', 'organizer', evIns('evt_adr3', 'org_one1',
  { venue_name: 'Market Hall', venue_address: '1 Market Sq', public_venue_confirmed_at: new Date().toISOString(), public_venue_confirmed_by: 'usr_ten1' })))
await expectOk('organizer creates a draft event with a confirmed public venue', () => act('usr_org1', 'organizer', evIns('evt_one1', 'org_one1',
  { venue_name: 'Market Hall', venue_address: '1 Market Sq', public_venue_confirmed_at: new Date().toISOString(), public_venue_confirmed_by: 'usr_org1', capacity_booths: 1 })))
await expectErr('changing the address without a new confirmation is refused', 'VBX_PUBLIC_VENUE_CONFIRMATION_REQUIRED', () =>
  act('usr_org1', 'organizer', (tx: any) => tx`update voxbazaar.events set venue_address = '2 Market Sq' where id = 'evt_one1'`))
await expectOk('changing the address with a new confirmation works', () => act('usr_org1', 'organizer', (tx: any) =>
  tx`update voxbazaar.events set venue_address = '2 Market Sq', public_venue_confirmed_at = now() + interval '1 second', public_venue_confirmed_by = 'usr_org1' where id = 'evt_one1'`))
await expectErr('staff cannot publish (organizer only)', 'VBX_INVALID_TRANSITION', () => act(STAFF, 'staff', (tx: any) => tx`update voxbazaar.events set status = 'published' where id = 'evt_one1'`))
await expectErr('another member cannot edit the event', 'VBX_NOT_YOURS', () => act('usr_org2', 'organizer', (tx: any) => tx`update voxbazaar.events set name = 'Mine now' where id = 'evt_one1'`))
await expectOk('organizer publishes', () => act('usr_org1', 'organizer', (tx: any) => tx`update voxbazaar.events set status = 'published' where id = 'evt_one1'`))
await expectErr('slug is locked once published', 'VBX_SLUG_LOCKED', () => act('usr_org1', 'organizer', (tx: any) => tx`update voxbazaar.events set slug = 'renamed' where id = 'evt_one1'`))
await expectErr('organizer cannot unpublish (staff only)', 'VBX_INVALID_TRANSITION', () => act('usr_org1', 'organizer', (tx: any) => tx`update voxbazaar.events set status = 'draft', status_reason = 'x' where id = 'evt_one1'`))
await expectErr('staff unpublish needs a reason', 'VBX_REASON_REQUIRED', () => act(STAFF, 'staff', (tx: any) => tx`update voxbazaar.events set status = 'draft' where id = 'evt_one1'`))
await expectOk('staff unpublishes with a reason', () => act(STAFF, 'staff', (tx: any) => tx`update voxbazaar.events set status = 'draft', status_reason = 'Address is not the venue' where id = 'evt_one1'`))
await expectOk('organizer republishes', () => act('usr_org1', 'organizer', (tx: any) => tx`update voxbazaar.events set status = 'published' where id = 'evt_one1'`))
await expectErr('system actor must be a named job', 'VBX_ACTOR_NOT_AUTHORIZED', () => act('cron', 'system', (tx: any) => tx`update voxbazaar.events set status = 'completed' where id = 'evt_one1'`))
await expectErr('completed only after the end', 'VBX_EVENT_NOT_ENDED', () => act('system:event-completer', 'system', (tx: any) => tx`update voxbazaar.events set status = 'completed' where id = 'evt_one1'`))
await expectErr('vb_app cannot move an event to another organizer', 'permission denied', () => act(STAFF, 'staff', (tx: any) => tx`update voxbazaar.events set organizer_id = 'org_two2' where id = 'evt_one1'`))
await expectErr('vb_app cannot write event history', 'permission denied', () => act(STAFF, 'staff', (tx: any) =>
  tx`insert into voxbazaar.event_status_history (event_id, to_status, actor, actor_type) values ('evt_one1', 'cancelled', 'x', 'staff')`))
await expectErr('vb_app cannot delete events', 'permission denied', () => act(STAFF, 'staff', (tx: any) => tx`delete from voxbazaar.events where id = 'evt_one1'`))
{ const h = await hist('event_status_history', 'event_id', 'evt_one1')
  h.map(r => r.to_status).join(',') === 'draft,published,draft,published' && h[2].reason === 'Address is not the venue' && h[2].actor_type === 'staff'
    ? ok('event history records each transition, actor and reason') : bad('event history', JSON.stringify(h)) }

// ---------- E2: tenant applications ----------
const appIns = (id: string, user: string, ev = 'evt_one1', shop: string | null = null) => (tx: any) =>
  tx`insert into voxbazaar.event_tenant_applications (id, event_id, applicant_user_id, shop_id, sells_description) values (${id}, ${ev}, ${user}, ${shop}, 'Hand-thrown mugs')`
await expectErr('applying while applications are closed is refused', 'VBX_APPLICATIONS_CLOSED', () => act('usr_ten1', 'tenant', appIns('eta_t1a1', 'usr_ten1')))
await expectOk('organizer opens applications', () => act('usr_org1', 'organizer', (tx: any) => tx`update voxbazaar.events set applications_open = true where id = 'evt_one1'`))
await expectErr('tenant cannot apply for someone else', 'VBX_NOT_YOURS', () => act('usr_ten2', 'tenant', appIns('eta_t1a1', 'usr_ten1')))
await expectErr('shop must belong to the applicant', 'VBX_NOT_YOURS', () => act('usr_ten2', 'tenant', appIns('eta_t2x1', 'usr_ten2', 'evt_one1', 'shp_ten1')))
await expectErr('disabled member cannot apply as tenant', 'VBX_ACTOR_NOT_AUTHORIZED', () => act('usr_off', 'tenant', appIns('eta_off1', 'usr_off')))
await expectOk('tenant applies with own shop', () => act('usr_ten1', 'tenant', appIns('eta_t1a1', 'usr_ten1', 'evt_one1', 'shp_ten1')))
await expectErr('second active application is refused', '23505', () => act('usr_ten1', 'tenant', appIns('eta_t1a2', 'usr_ten1')))
await expectOk('tenant withdraws', () => act('usr_ten1', 'tenant', (tx: any) => tx`update voxbazaar.event_tenant_applications set status = 'withdrawn' where id = 'eta_t1a1'`))
await expectErr('withdrawn is terminal', 'VBX_APPLICATION_CLOSED', () => act('usr_ten1', 'tenant', (tx: any) => tx`update voxbazaar.event_tenant_applications set status = 'pending' where id = 'eta_t1a1'`))
await expectOk('tenant re-applies with a new row', () => act('usr_ten1', 'tenant', appIns('eta_t1a2', 'usr_ten1')))
await expectErr('reject needs a reason', 'VBX_REASON_REQUIRED', () => act('usr_org1', 'organizer', (tx: any) => tx`update voxbazaar.event_tenant_applications set status = 'rejected' where id = 'eta_t1a2'`))
await expectOk('organizer rejects with reason', () => act('usr_org1', 'organizer', (tx: any) => tx`update voxbazaar.event_tenant_applications set status = 'rejected', status_reason = 'Category full' where id = 'eta_t1a2'`))
await expectOk('third application allowed', () => act('usr_ten1', 'tenant', appIns('eta_t1a3', 'usr_ten1')))
await expectOk('third application withdrawn', () => act('usr_ten1', 'tenant', (tx: any) => tx`update voxbazaar.event_tenant_applications set status = 'withdrawn' where id = 'eta_t1a3'`))
await expectErr('fourth application is refused (max 3)', 'VBX_APPLICATION_LIMIT', () => act('usr_ten1', 'tenant', appIns('eta_t1a4', 'usr_ten1')))
await expectErr('another organizer cannot decide', 'VBX_NOT_YOURS', () => act('usr_org2', 'organizer', (tx: any) => tx`update voxbazaar.event_tenant_applications set status = 'accepted' where id = 'eta_t1a3'`))
await expectErr('tenant cannot accept itself', 'VBX_INVALID_TRANSITION', async () => {
  await act('usr_ten2', 'tenant', appIns('eta_t2a1', 'usr_ten2'))
  await act('usr_ten2', 'tenant', (tx: any) => tx`update voxbazaar.event_tenant_applications set status = 'accepted' where id = 'eta_t2a1'`) })
await act('usr_ten3', 'tenant', appIns('eta_t3a1', 'usr_ten3'))

// Capacity 1, two organizers' sessions accepting at the same time: exactly one wins (lock on the event row).
{
  let release!: () => void; const gate = new Promise<void>(r => (release = r))
  const first = act('usr_org1', 'organizer', async (tx: any) => { await tx`update voxbazaar.event_tenant_applications set status = 'accepted' where id = 'eta_t2a1'`; await gate }, A)
  await Bun.sleep(300)
  const second = act('usr_org1', 'organizer', (tx: any) => tx`update voxbazaar.event_tenant_applications set status = 'accepted' where id = 'eta_t3a1'`, B)
    .then(() => 'ok', (e: any) => String(e?.message))
  await Bun.sleep(300); release()
  await first; const r2 = await second
  r2.includes('VBX_CAPACITY_REACHED') ? ok('concurrent accepts under capacity 1: second waits, then is refused') : bad('capacity race', r2)
}

// ---------- E2: booths ----------
const boothIns = (id: string, app: string, code: string, ev = 'evt_one1') => (tx: any) =>
  tx`insert into voxbazaar.event_booths (id, event_id, application_id, booth_code) values (${id}, ${ev}, ${app}, ${code})`
await expectErr('booth for a non-accepted application is refused', 'VBX_INVALID_BOOTH', () => act('usr_org1', 'organizer', boothIns('bth_b0001', 'eta_t3a1', 'A-1')))
await expectErr('tenant cannot assign a booth', 'VBX_INVALID_BOOTH', () => act('usr_ten2', 'tenant', boothIns('bth_b0001', 'eta_t2a1', 'A-1')))
await expectOk('organizer assigns booth A-1', () => act('usr_org1', 'organizer', boothIns('bth_b0001', 'eta_t2a1', 'A-1')))
await expectOk('capacity raised to 3, second tenant accepted', async () => {
  await act('usr_org1', 'organizer', (tx: any) => tx`update voxbazaar.events set capacity_booths = 3 where id = 'evt_one1'`)
  await act('usr_org1', 'organizer', (tx: any) => tx`update voxbazaar.event_tenant_applications set status = 'accepted' where id = 'eta_t3a1'`) })
await expectErr('duplicate booth code is refused', '23505', () => act('usr_org1', 'organizer', boothIns('bth_b0002', 'eta_t3a1', 'A-1')))
await expectErr('second booth for one application is refused', '23505', () => act('usr_org1', 'organizer', boothIns('bth_b0003', 'eta_t2a1', 'A-9')))
// A second event of the same organizer, to prove a booth cannot point at another event's application.
await act('usr_org1', 'organizer', evIns('evt_one2', 'org_one1'))
await act('usr_org1', 'organizer', (tx: any) => tx`update voxbazaar.events set status = 'published' where id = 'evt_one2'`)
await expectErr('booth with an application of another event is refused (FK)', '23503', () => act('usr_org1', 'organizer', boothIns('bth_b0004', 'eta_t3a1', 'B-1', 'evt_one2')))
await expectOk('organizer assigns booth A-2', () => act('usr_org1', 'organizer', boothIns('bth_b0005', 'eta_t3a1', 'A-2')))
await expectErr('vb_app cannot move a booth to another application', 'permission denied', () => act('usr_org1', 'organizer', (tx: any) =>
  tx`update voxbazaar.event_booths set application_id = 'eta_t3a1' where id = 'bth_b0001'`))
await expectOk('tenant cancels accepted application: its booth is released in the same transaction', () =>
  act('usr_ten2', 'tenant', (tx: any) => tx`update voxbazaar.event_tenant_applications set status = 'cancelled' where id = 'eta_t2a1'`))
{ const [b] = await su`select status, released_at from voxbazaar.event_booths where id = 'bth_b0001'`
  const h = await hist('event_booth_status_history', 'booth_id', 'bth_b0001')
  b.status === 'released' && b.released_at && h.at(-1)?.actor_type === 'tenant' ? ok('cascade released the booth, history names the tenant') : bad('cascade', JSON.stringify({ b, h })) }
await expectErr('released booth is terminal', 'VBX_BOOTH_RELEASED', () => act('usr_org1', 'organizer', (tx: any) => tx`update voxbazaar.event_booths set booth_code = 'Z-1' where id = 'bth_b0001'`))
await expectOk('released code A-1 can be used again', async () => {
  await act('usr_ten2', 'tenant', appIns('eta_t2a2', 'usr_ten2'))
  await act('usr_org1', 'organizer', (tx: any) => tx`update voxbazaar.event_tenant_applications set status = 'accepted' where id = 'eta_t2a2'`)
  await act('usr_org1', 'organizer', boothIns('bth_b0006', 'eta_t2a2', 'A-1')) })
await expectErr('event cancel needs a reason', 'VBX_REASON_REQUIRED', () => act('usr_org1', 'organizer', (tx: any) => tx`update voxbazaar.events set status = 'cancelled' where id = 'evt_one1'`))
await expectOk('organizer cancels the event: every booth is released', () => act('usr_org1', 'organizer', (tx: any) =>
  tx`update voxbazaar.events set status = 'cancelled', status_reason = 'Venue closed' where id = 'evt_one1'`))
{ const [c] = await su`select count(*)::int as n from voxbazaar.event_booths where event_id = 'evt_one1' and status = 'assigned'`
  const [e] = await su`select applications_open from voxbazaar.events where id = 'evt_one1'`
  c.n === 0 && e.applications_open === false ? ok('no assigned booths and applications closed after cancel') : bad('event cancel cascade', JSON.stringify({ c, e })) }
await expectErr('cancelled event is terminal', 'VBX_EVENT_NOT_EDITABLE', () => act(STAFF, 'staff', (tx: any) => tx`update voxbazaar.events set name = 'Back again' where id = 'evt_one1'`))

// ---------- Privileges ----------
{ const [p] = await su`select
    (select count(*)::int from pg_proc f join pg_namespace n on n.oid = f.pronamespace where n.nspname = 'voxbazaar' and has_function_privilege('public', f.oid, 'EXECUTE')) as public_execute,
    (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'voxbazaar' and c.relname like 'event%' and c.relkind = 'r'
       and (has_table_privilege('vb_mailer', c.oid, 'SELECT') or has_table_privilege('anon', c.oid, 'SELECT') or has_table_privilege('authenticated', c.oid, 'SELECT'))) as others_read,
    (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'voxbazaar' and c.relname like 'event%' and c.relkind = 'r'
       and has_table_privilege('vb_app', c.oid, 'DELETE')) as app_delete,
    (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'voxbazaar' and c.relname like 'event%' and c.relkind = 'r') as tables`
  p.public_execute === 0 && p.others_read === 0 && p.app_delete === 0 && p.tables === 8 && p.public_execute === 0
    ? ok('8 new tables; no PUBLIC EXECUTE; no access for vb_mailer/anon/authenticated; vb_app has no DELETE') : bad('privileges', JSON.stringify(p)) }

console.log(`RESULT ${failed ? 'FAIL' : 'PASS'} passed=${passed} failed=${failed}`)
await Promise.all([A.close(), B.close(), su.close()])
process.exit(failed ? 1 : 0)
