// LOCAL-ONLY rehearsal of the hosted executor against a brand-new, disposable PostgreSQL 17 cluster that imitates the
// relevant Supabase setup. Never accepts a server address; never discovered by `bun test`.
// Usage (from apps/api): VBX_PG17_BIN=<PostgreSQL 17 bin directory> bun --no-env-file test/hosted-executor.rehearsal.ts --run
//
// What is imitated: a bootstrap superuser named supabase_admin; a non-superuser CREATEROLE `postgres` operator that owns
// the `postgres` database; anon/authenticated/service_role/authenticator; PUBLIC CONNECT/TEMP left intact; Supabase-style
// default ACLs for objects `postgres` creates in public; a PostgREST-style ddl_command_end event trigger; and pgcrypto in a
// provider-owned "extensions" schema that `postgres` may grant on.
// Flow (docs/database/migrations/SUPABASE_DEV_ROLLOUT.md, as run on 2026-11-25): bootstrap (H3) and logins (H4), the
// staged apply --to 0009 (H6), operator steps A and B with synthetic values (H7, H8), the full apply 0010 -> end (H9),
// then vb_migrator NOLOGIN and the final checks.
// What is NOT imitated: Supavisor, TLS hostname verification, provider-managed roles beyond these, network.
import { SQL } from 'bun'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import assert from 'node:assert/strict'
import { loadMigrations } from '../db/migration-plan'
import { prepareHostedMigrationPlan, projectRefSha256, type HostedIdentityPin } from '../db/hosted-migration-plan'
import { assertActiveTrustPolicy, assessHostedPrivileges, HOSTED_FACTS_SQL } from '../db/hosted-trust-policy'
import { applyHosted, main as applyMain, HostedApplyRefusal, parseHostedApplyArgs } from '../db/apply-hosted'
import { loadDatabaseConfig } from '../src/lib/database-config'
import { createDatabaseClient } from '../src/lib/database-client'
import { operatorStepsBetween0009And0010 } from './helpers/auth-operator-steps'

if (!import.meta.main || !process.argv.includes('--run')) {
  console.log('Local-only hosted executor rehearsal. Set VBX_PG17_BIN and pass --run. It creates and destroys its own cluster.')
  process.exit(0)
}
const bin = process.env.VBX_PG17_BIN
if (!bin || !existsSync(join(bin, 'postgres.exe')) && !existsSync(join(bin, 'postgres'))) throw new Error('VBX_PG17_BIN must point to PostgreSQL 17 binaries')
const exe = (name: string) => join(bin!, process.platform === 'win32' ? name + '.exe' : name)

const run = randomBytes(4).toString('hex')
const pw = () => 'Vb7!' + randomBytes(24).toString('base64url')
const secrets = { superuser: pw(), operator: pw(), migrator: pw(), app: pw(), mailer: pw() }
const redact = (s: unknown) => { let t = String(s); for (const v of Object.values(secrets)) t = t.split(v).join('[REDACTED]'); return t.slice(0, 600) }
const results: { name: string; status: 'PASS' | 'FAIL'; detail?: string }[] = []
async function check(name: string, fn: () => Promise<void>) {
  try { await fn(); results.push({ name, status: 'PASS' }); console.log('PASS ' + name) }
  catch (e: any) { const detail = redact(e instanceof HostedApplyRefusal ? e.category + ' ' + e.details.join(',') : e?.message || e); results.push({ name, status: 'FAIL', detail }); console.log('FAIL ' + name + ' :: ' + detail) }
}
const freePort = () => new Promise<number>((ok, fail) => { const s = createServer(); s.once('error', fail); s.listen(0, '127.0.0.1', () => { const p = (s.address() as any).port; s.close(() => ok(p)) }) })

const root = mkdtempSync(join(tmpdir(), 'vbx-hosted-rehearsal-'))
const data = join(root, 'cluster'), marker = join(root, 'rehearsal-marker.txt')
writeFileSync(marker, run + '\n')
const pools: SQL[] = []
let started = false, port = 0
const client = (user: string, password: string) => { const c = new SQL({ hostname: '127.0.0.1', port, username: user, password, database: 'postgres', tls: false, max: 2, connectionTimeout: 5, idleTimeout: 2 }); pools.push(c); return c }

// Synthetic, never-real review target and its own pin; the committed pin is never satisfied here.
const REF = 'rehearsal' + run + 'abc'.slice(0, 20 - 9 - run.length)
const target = { format: 'voxbazaar-supabase-review-v1', projectName: 'voxbazaar-development-us-east-1', projectRef: REF, region: 'us-east-1',
  environment: 'development', dedicatedProject: true, database: 'postgres', schema: 'voxbazaar', sessionPoolerHostname: 'aws-0-us-east-1.pooler.supabase.com' }
const pin: HostedIdentityPin = { projectName: target.projectName, projectRefSha256: projectRefSha256(REF), sessionPoolerHostname: target.sessionPoolerHostname }
const now = new Date()
const approved = { format: 'voxbazaar-dev-admin-temp-acceptance-v1', status: 'APPROVED', scope: 'development', productionExcluded: true,
  projectName: pin.projectName, projectRefSha256: pin.projectRefSha256, operatorRole: 'postgres', bootstrapSuperuser: 'supabase_admin',
  // Synthetic record for the synthetic rehearsal project only; the validator accepts only the owner as approver.
  accepted: { publicTempInheritance: true, creatorAdminMemberships: true }, approvedBy: 'flienschyF',
  approvedAt: new Date(now.getTime() - 60_000).toISOString().replace(/\.\d+Z$/, 'Z'), expiresAt: new Date(now.getTime() + 86400_000).toISOString().replace(/\.\d+Z$/, 'Z') }
const hostedEnv = { NODE_ENV: 'staging', DATABASE_SCHEMA: 'voxbazaar', DATABASE_CONNECTION_MODE: 'session', DATABASE_SSL_CA_FILE: join(root, 'unused-ca.crt'),
  MIGRATION_DATABASE_URL: `postgres://vb_migrator.${REF}:${encodeURIComponent(secrets.migrator)}@${target.sessionPoolerHostname}:5432/postgres` }
let connects = 0
const localMigrator = (user = 'vb_migrator', password = secrets.migrator) => async () => {
  connects++
  const c = createDatabaseClient(loadDatabaseConfig({ NODE_ENV: 'test', DATABASE_SCHEMA: 'voxbazaar', DATABASE_SSL_MODE: 'disable',
    MIGRATION_DATABASE_URL: `postgres://${user}:${encodeURIComponent(password)}@127.0.0.1:${port}/postgres` }, 'migration'), { NODE_ENV: 'test' })
  return c
}

try {
  port = await freePort()
  const pwfile = join(root, 'pwfile'); writeFileSync(pwfile, secrets.superuser + '\n')
  const init = spawnSync(exe('initdb'), ['-D', data, '-U', 'supabase_admin', '--pwfile=' + pwfile, '--auth=scram-sha-256', '--encoding=UTF8', '--no-instructions'], { stdio: 'ignore' })
  rmSync(pwfile)
  if (init.status !== 0) throw new Error('initdb failed')
  const start = spawnSync(exe('pg_ctl'), ['-D', data, '-l', join(root, 'server.log'), '-w', '-t', '60',
    '-o', `-c listen_addresses=127.0.0.1 -c port=${port} -c cluster_name=vbx_hosted_${run}`, 'start'], { stdio: 'ignore' })
  if (start.status !== 0) throw new Error('pg_ctl start failed')
  started = true
  const su = client('supabase_admin', secrets.superuser)

  await check('Connected to the cluster this run created (cluster_name, data_directory, PostgreSQL 17)', async () => {
    const [r] = await su`select current_setting('cluster_name') as name, current_setting('data_directory') as dir, current_setting('server_version_num')::int as v, (select oid from pg_roles where rolname = current_user)::int as su_oid`
    assert.equal(r.name, 'vbx_hosted_' + run); assert.equal(resolve(r.dir).toLowerCase(), resolve(data).toLowerCase())
    assert(r.v >= 170000 && r.v < 180000); assert.equal(r.su_oid, 10)
  })

  await check('Supabase-like setup: non-superuser postgres operator, API roles, PUBLIC TEMP, default ACLs, DDL event trigger', async () => {
    const lit = (s: string) => "'" + s.replace(/'/g, "''") + "'"
    await su.unsafe(`CREATE ROLE postgres LOGIN NOSUPERUSER CREATEROLE CREATEDB REPLICATION BYPASSRLS INHERIT PASSWORD ${lit(secrets.operator)}`)
    await su.unsafe('ALTER DATABASE postgres OWNER TO postgres')
    for (const statement of ['CREATE ROLE anon NOLOGIN NOINHERIT', 'CREATE ROLE authenticated NOLOGIN NOINHERIT',
      'CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS', 'CREATE ROLE authenticator LOGIN NOINHERIT']) await su.unsafe(statement)
    await su.unsafe('GRANT anon, authenticated, service_role TO authenticator')
    await su.unsafe('GRANT anon, authenticated, service_role, authenticator TO postgres WITH ADMIN OPTION')
    await su.unsafe('GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role')
    await su.unsafe('ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role')
    await su.unsafe('ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role')
    await su.unsafe(`CREATE FUNCTION public.pgrst_ddl_watch() RETURNS event_trigger LANGUAGE plpgsql AS $w$ BEGIN PERFORM pg_notify('pgrst', 'reload schema'); END $w$`)
    await su.unsafe('CREATE EVENT TRIGGER pgrst_ddl_watch ON ddl_command_end EXECUTE FUNCTION public.pgrst_ddl_watch()')
    // Supabase ships pgcrypto in a provider-owned "extensions" schema; postgres may grant USAGE on it.
    await su.unsafe('CREATE SCHEMA extensions')
    await su.unsafe('CREATE EXTENSION pgcrypto SCHEMA extensions')
    await su.unsafe('GRANT USAGE ON SCHEMA extensions TO postgres WITH GRANT OPTION')
    const [t] = await su.unsafe(HOSTED_FACTS_SQL.temp.replace("r.rolname = 'vb_app'", "r.rolname = 'postgres'"))
    assert.equal(t.public_temp, true)
  })

  await check('Reviewed bootstrap/roles.sql commits under the non-superuser postgres operator', async () => {
    const roles = resolve(import.meta.dir, '../db/bootstrap/roles.sql')
    const r = spawnSync(exe('psql'), ['-X', '-h', '127.0.0.1', '-p', String(port), '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-f', roles],
      { encoding: 'utf8', env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, PGPASSWORD: secrets.operator, PGSSLMODE: 'disable', PGCONNECT_TIMEOUT: '5' } })
    if (r.status !== 0) throw new Error('psql exit ' + r.status + ' ' + redact(r.stderr))
    // Passwords are provisioned by the operator, as on the hosted project (there with psql \password).
    const op = client('postgres', secrets.operator)
    await op.unsafe(`ALTER ROLE vb_migrator PASSWORD '${secrets.migrator}'`)
    await op.unsafe(`ALTER ROLE vb_app PASSWORD '${secrets.app}'`)
    await op.unsafe(`ALTER ROLE vb_mailer PASSWORD '${secrets.mailer}'`)
    // H3 on Supabase: vb_owner had no USAGE on "extensions", so the operator granted it (bootstrap/extensions.sql).
    const [e] = await op`select has_schema_privilege('vb_owner', 'extensions', 'USAGE') as usage`
    if (!e.usage) await op.unsafe('GRANT USAGE ON SCHEMA extensions TO vb_owner')
    const [after] = await op`select has_schema_privilege('vb_owner', 'extensions', 'USAGE') as usage`
    assert.equal(after.usage, true)
  })

  const policy = assertActiveTrustPolicy(approved, pin, now)
  await check('Bootstrap produces exactly the membership shape the trust policy accepts (creator ADMIN from supabase_admin)', async () => {
    const memberships = [...await su.unsafe(HOSTED_FACTS_SQL.memberships)].map((m: any) => ({ ...m }))
    const [t] = await su.unsafe(HOSTED_FACTS_SQL.temp)
    const r = assessHostedPrivileges({ migrator_owner: true, app_owner: false, app_migrator: false, app_memberships: false, app_ddl: false,
      app_other_ddl: false, app_db_ddl: false, app_temp: true, public_temp: t.public_temp, app_direct_temp: t.app_direct_temp, memberships }, policy)
    assert.deepEqual(r.violations, [], JSON.stringify(memberships))
  })

  const dir = mkdtempSync(join(root, 'review-'))
  const targetFile = join(dir, 'target.json'); writeFileSync(targetFile, JSON.stringify(target))
  const digest = prepareHostedMigrationPlan(await loadMigrations(), target, pin).reviewDigest
  const parsed = parseHostedApplyArgs(['--apply', '--confirm-reviewed-migrations', '--target-review-file', targetFile, '--review-digest', digest])
  const expectRefusal = async (category: string, detail: string | null, deps: any) => {
    try { await applyHosted(parsed, hostedEnv, { pin, now: () => now, ...deps }) }
    catch (e) { assert(e instanceof HostedApplyRefusal, redact(e)); assert.equal(e.category, category, e.details.join(',')); if (detail) assert(e.details.includes(detail), e.details.join(',')); return }
    throw new Error('Expected refusal ' + category)
  }
  const historyExists = async () => (await su`select to_regclass('voxbazaar.schema_migrations') is not null as present`)[0].present

  await check('The committed record (bound to the real project) cannot authorize the rehearsal project; refused before any connection', async () => {
    const before = connects
    await expectRefusal('TRUST_POLICY_NOT_ACTIVE', null, { connect: localMigrator() })
    assert.equal(connects, before); assert.equal(await historyExists(), false)
  })
  await check('An unexpected membership (vb_app granted to authenticator) is refused before history DDL', async () => {
    await su.unsafe('GRANT vb_app TO authenticator')
    try { await expectRefusal('PRIVILEGES', null, { trustPolicy: approved, connect: localMigrator() }) }
    finally { await su.unsafe('REVOKE vb_app FROM authenticator') }
    assert.equal(await historyExists(), false)
  })
  await check('A direct TEMP grant to vb_app is refused before history DDL', async () => {
    await su.unsafe('GRANT TEMPORARY ON DATABASE postgres TO vb_app')
    try { await expectRefusal('PRIVILEGES', 'runtime-direct-temp-grant', { trustPolicy: approved, connect: localMigrator() }) }
    finally { await su.unsafe('REVOKE TEMPORARY ON DATABASE postgres FROM vb_app') }
    assert.equal(await historyExists(), false)
  })
  await check('Data API role access to voxbazaar is refused at the identity check', async () => {
    await su.unsafe('GRANT USAGE ON SCHEMA voxbazaar TO anon')
    try { await expectRefusal('IDENTITY', 'data-api-role-access-to-voxbazaar', { trustPolicy: approved, connect: localMigrator() }) }
    finally { await su.unsafe('REVOKE USAGE ON SCHEMA voxbazaar FROM anon') }
  })
  await check('Connecting as the postgres operator instead of vb_migrator is refused', async () => {
    // A raw client: the application's migration config would already refuse a non-vb_migrator role before connecting.
    const asOperator = async () => { connects++; return new SQL({ hostname: '127.0.0.1', port, username: 'postgres', password: secrets.operator, database: 'postgres', tls: false, max: 1 }) }
    await expectRefusal('IDENTITY', 'not-vb_migrator', { trustPolicy: approved, connect: asOperator })
    assert.equal(await historyExists(), false)
  })
  const migrationsAll = await loadMigrations()
  const upTo = (id: string) => migrationsAll.filter(m => m.id <= id)
  const history = async () => [...await su`select id, name, sha256 from voxbazaar.schema_migrations order by id`].map(({ id, name, sha256 }: any) => ({ id, name, sha256 }))
  const args = (extra: string[] = []) => ['--apply', '--confirm-reviewed-migrations', '--target-review-file', targetFile, '--review-digest', digest, ...extra]
  const deps = () => ({ pin, trustPolicy: approved, connect: localMigrator(), now: () => now })
  const secretFree = (file: string) => { const text = readFileSync(file, 'utf8'); for (const v of [...Object.values(secrets), REF, 'postgres://', '127.0.0.1']) assert(!text.includes(v), 'evidence leaked a sensitive value') }

  await check('H6: --to 0009 applies exactly 0001-0009, records the stop point and secret-free evidence', async () => {
    const file = join(dir, 'evidence-h6.json')
    const evidence = await applyMain(args(['--to', '0009', '--evidence-file', file]), hostedEnv, deps())
    assert.equal(evidence.result, 'APPLIED')
    assert.deepEqual(evidence.migrationsApplied, upTo('0009').map(m => m.name))
    assert.equal(evidence.historyThrough, '0009'); assert.equal(evidence.stoppedAfter, '0009')
    assert.deepEqual(evidence.pendingAfterStop, migrationsAll.filter(m => m.id > '0009').map(m => m.id))
    assert(evidence.serverVersionNum >= 170000 && evidence.serverVersionNum < 180000)
    secretFree(file)
    assert.deepEqual(await history(), upTo('0009').map(({ id, name, sha256 }) => ({ id, name, sha256 })))
  })
  await check('H6 check: vb_mailer may claim mail, vb_app cannot write migration history', async () => {
    const [r] = await su`select has_function_privilege('vb_mailer', 'voxbazaar.claim_outbox(integer)', 'EXECUTE') as mailer_claim,
      has_table_privilege('vb_app', 'voxbazaar.schema_migrations', 'INSERT') as app_history`
    assert.deepEqual({ ...r }, { mailer_claim: true, app_history: false })
  })
  await check('A rerun with --to 0009 is a checksum-verified no-op', async () => {
    const evidence = await applyHosted(parseHostedApplyArgs(args(['--to', '0009'])), hostedEnv, deps())
    assert.equal(evidence.result, 'NO_PENDING'); assert.deepEqual(evidence.migrationsApplied, []); assert.equal(evidence.stoppedAfter, '0009')
  })
  await check('--to an earlier migration than the history is refused (history-past-to) and changes nothing', async () => {
    try { await applyHosted(parseHostedApplyArgs(args(['--to', '0007'])), hostedEnv, deps()); throw new Error('Expected refusal MIGRATION history-past-to') }
    catch (e) { assert(e instanceof HostedApplyRefusal, redact(e)); assert.equal(e.category, 'MIGRATION'); assert(e.details.includes('history-past-to'), e.details.join(',')) }
    assert.equal((await history()).length, 9)
  })
  await check('Without operator steps A and B the full apply is refused at 0010 and the history stays at 0009', async () => {
    try { await applyHosted(parsed, hostedEnv, deps()); throw new Error('Expected refusal MIGRATION') }
    catch (e) { assert(e instanceof HostedApplyRefusal, redact(e)); assert.equal(e.category, 'MIGRATION') }
    assert.deepEqual((await history()).map(h => h.id), upTo('0009').map(m => m.id))
  })
  await check('H7/H8: operator steps A (Super Admin with a confirmed second factor) and B (canary sent by vb_mailer), synthetic', async () => {
    const r = await operatorStepsBetween0009And0010({ migrator: client('vb_migrator', secrets.migrator), app: client('vb_app', secrets.app), mailer: client('vb_mailer', secrets.mailer) }, run)
    assert(r.superAdminId && r.canaryMailId)
    const [c] = await su`select (select count(*)::int from voxbazaar.users u join voxbazaar.staff_mfa m on m.user_id = u.id and m.confirmed_at is not null
        where u.staff_role = 'super_admin' and u.status = 'active') as admins,
      (select count(*)::int from voxbazaar.mail_outbox where template = 'password_reset' and sent_at > now() - interval '24 hours') as sent`
    assert.deepEqual({ ...c }, { admins: 1, sent: 1 })
  })
  const evidenceFile = join(dir, 'evidence-h9.json')
  await check('H9: the full apply (no --to) applies the rest of the manifest with the same digest', async () => {
    const evidence = await applyMain(args(['--evidence-file', evidenceFile]), hostedEnv, deps())
    assert.equal(evidence.result, 'APPLIED')
    assert.deepEqual(evidence.migrationsApplied, migrationsAll.filter(m => m.id > '0009').map(m => m.name))
    assert.equal(evidence.historyThrough, migrationsAll.at(-1)!.id); assert.equal(evidence.stoppedAfter, null); assert.deepEqual(evidence.pendingAfterStop, [])
    secretFree(evidenceFile)
    assert.deepEqual(await history(), migrationsAll.map(({ id, name, sha256 }) => ({ id, name, sha256 })))
  })
  await check('A full rerun is a checksum-verified no-op', async () => {
    const evidence = await applyHosted(parsed, hostedEnv, deps())
    assert.equal(evidence.result, 'NO_PENDING'); assert.deepEqual(evidence.migrationsApplied, [])
  })
  await check('Post-migration: every voxbazaar relation is vb_owner-owned, RLS stays off, and API roles have no access', async () => {
    const rows = await su`select c.relname, c.relkind, pg_get_userbyid(c.relowner) as owner, c.relrowsecurity as rls, c.relacl::text as acl
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'voxbazaar' and c.relkind in ('r','S')`
    assert.equal(rows.filter((r: any) => r.relkind === 'r').length, 35)   // 27 after 0014 (H9 check 2026-11-25) + 8 Event Bazaar tables (0015-0016)
    for (const r of rows) { assert.equal(r.owner, 'vb_owner'); assert.equal(r.rls, false); assert(!/\b(anon|authenticated|service_role|authenticator)=/.test(r.acl || ''), r.relname) }
    const [api] = await su`select bool_or(has_schema_privilege(r.oid, 'voxbazaar', 'USAGE') or has_schema_privilege(r.oid, 'voxbazaar', 'CREATE')) as any_access
      from pg_roles r where r.rolname in ('anon','authenticated','service_role','authenticator')`
    assert.equal(api.any_access, false)
  })
  await check('Post-migration (H9 checks): no PUBLIC EXECUTE, no full address in audit_log, vb_app cannot read tokens or set roles', async () => {
    const [p] = await su`select
      (select count(*)::int from pg_proc f join pg_namespace n on n.oid = f.pronamespace where n.nspname = 'voxbazaar' and has_function_privilege('public', f.oid, 'EXECUTE')) as public_execute,
      (select count(*)::int from voxbazaar.audit_log where actor ~ '[A-Za-z0-9._%+-]@[A-Za-z0-9][A-Za-z0-9-]*[.][A-Za-z0-9]'
         or action ~ '[A-Za-z0-9._%+-]@[A-Za-z0-9][A-Za-z0-9-]*[.][A-Za-z0-9]') as audit_full_addresses,
      has_table_privilege('vb_app','voxbazaar.refresh_tokens','SELECT') as app_reads_tokens, has_column_privilege('vb_app','voxbazaar.users','role','INSERT') as app_sets_role,
      has_table_privilege('vb_app','voxbazaar.schema_migrations','INSERT') as app_history, has_schema_privilege('vb_app','voxbazaar','CREATE') as schema_create,
      has_database_privilege('vb_app','postgres','CREATE') as db_create, has_database_privilege('vb_app','postgres','TEMP') as temp`
    assert.deepEqual({ ...p }, { public_execute: 0, audit_full_addresses: 0, app_reads_tokens: false, app_sets_role: false, app_history: false,
      schema_create: false, db_create: false, temp: true })
  })
  await check('Post-migration: the membership shape is unchanged and the DDL event trigger was present throughout', async () => {
    const memberships = [...await su.unsafe(HOSTED_FACTS_SQL.memberships)].map((m: any) => ({ ...m }))
    const [t] = await su.unsafe(HOSTED_FACTS_SQL.temp)
    assert.deepEqual(assessHostedPrivileges({ migrator_owner: true, app_owner: false, app_migrator: false, app_memberships: false, app_ddl: false,
      app_other_ddl: false, app_db_ddl: false, app_temp: true, public_temp: t.public_temp, app_direct_temp: t.app_direct_temp, memberships }, policy).violations, [])
    assert.equal((await su`select count(*)::int as n from pg_event_trigger where evtname = 'pgrst_ddl_watch' and evtenabled = 'O'`)[0].n, 1)
  })
  await check('After H9: ALTER ROLE vb_migrator NOLOGIN as the postgres operator; vb_migrator can no longer connect', async () => {
    await client('postgres', secrets.operator).unsafe('ALTER ROLE vb_migrator NOLOGIN')
    const [r] = await su`select rolcanlogin from pg_roles where rolname = 'vb_migrator'`
    assert.equal(r.rolcanlogin, false)
    const c = new SQL({ hostname: '127.0.0.1', port, username: 'vb_migrator', password: secrets.migrator, database: 'postgres', tls: false, max: 1, connectionTimeout: 5 })
    try { await c`select 1`; throw new Error('vb_migrator still logged in') }
    catch (e: any) { assert(!/still logged in/.test(String(e?.message)), 'vb_migrator still logged in') }
    finally { await c.close({ timeout: 2 }).catch(() => {}) }
  })
  await check('The runtime role can log in and sees the private search_path', async () => {
    const app = client('vb_app', secrets.app)
    const [r] = await app`select current_user as role, current_setting('search_path') as path`
    assert.equal(r.role, 'vb_app'); assert.equal(r.path, 'pg_catalog, voxbazaar, pg_temp')
  })
} catch (e: any) {
  results.push({ name: 'Rehearsal prerequisite', status: 'FAIL', detail: redact(e?.message || e) })
  console.log('FAIL rehearsal prerequisite :: ' + redact(e?.message || e))
} finally {
  await Promise.allSettled(pools.map(p => p.close({ timeout: 3 })))
  if (started) spawnSync(exe('pg_ctl'), ['-D', data, '-m', 'fast', '-w', '-t', '60', 'stop'], { stdio: 'ignore' })
  if (readFileSync(marker, 'utf8').trim() === run) rmSync(root, { recursive: true, force: true })
  const totals = { pass: results.filter(r => r.status === 'PASS').length, fail: results.filter(r => r.status === 'FAIL').length }
  console.log('CLEANUP cluster stopped=' + started + ' directory removed=' + !existsSync(root))
  console.log('RESULTS ' + JSON.stringify(totals))
  process.exitCode = totals.fail || existsSync(root) ? 1 : 0
}
