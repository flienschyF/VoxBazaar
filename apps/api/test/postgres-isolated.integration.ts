// Explicit operator-only REAL PostgreSQL checks. Never discovered by the default offline test suite.
// Run only against a newly initialized private cluster with a matching control/PID/system identifier.
import { SQL } from 'bun'
import { r2IntegrityChecks } from './helpers/r2-integrity'
import { pg17CompatibilityChecks } from './helpers/postgres17-compatibility'
import { readFileSync, writeFileSync, realpathSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
import { loadMigrations, executeMigrations, digest } from '../db/migration-plan'
import { migrationDriver, MIGRATION_LOCK } from '../db/migration-driver'
import { loadDatabaseConfig } from '../src/lib/database-config'
import { createDatabaseClient } from '../src/lib/database-client'
import { operatorStepsBetween0009And0010, totp } from './helpers/auth-operator-steps'
import { rollback0013To } from './helpers/rollback-0008-0013'

if (!import.meta.main || !process.argv.includes('--run')) {
  console.log('Explicit isolated PostgreSQL runner: --run --control-file=<private controller file>. Never use an existing application database.')
  process.exit(0)
}
const controlPath = process.argv.find(a => a.startsWith('--control-file='))?.slice('--control-file='.length)
if (!controlPath) throw new Error('A private control file is required')
const c = JSON.parse(readFileSync(controlPath, 'utf8'))
const pg17 = process.argv.includes('--profile=pg17')
const major = pg17 ? 17 : 16
if (process.argv.some(a => a.startsWith('--profile=') && a !== '--profile=pg17')) throw new Error('Unsupported database test profile')
if (pg17) {
  const safety = await import('../db/safety-pg17')
  const environment = JSON.parse(readFileSync(join(c.root,'environment.json'),'utf8'))
  const target = safety.assertPg17DatabaseWrite(environment,'migration')
  assert.equal(c.bin.replace(/\\/g,'/'),safety.POSTGRES17_BIN.replace(/\\/g,'/'))
  assert.equal(target.database,c.database);assert.equal(target.pid,c.pid)
  assert.equal(target.systemIdentifier,c.systemIdentifier)
  assert.equal(realpathSync(target.dataDirectory),realpathSync(c.data))
  assert.equal(realpathSync(dirname(environment.DISPOSABLE_DATABASE_EVIDENCE)),realpathSync(c.root))
  assert.equal(c.root.replace(/\\/g,'/').split('/').at(-1),'voxbazaar-pg17-native-'+c.run)
}
const normalized = (p: string) => realpathSync(p).replace(/\\/g, '/').toLowerCase()
assert.match(c.run, /^[a-f0-9]{32}$/)
assert.equal(c.host, '::1')
assert.equal(c.port, 55432)
assert.equal(c.database, (pg17 ? 'vb_pg17_disposable_' : 'vb_isolated_') + c.run.slice(0,12))
assert.equal(normalized(dirname(c.root)), normalized(tmpdir()))
assert.equal(normalized(c.data), normalized(join(c.root,'cluster')))
assert.equal(readFileSync(join(c.root,'isolation-marker.txt'),'utf8').trim(), c.run)
const pid = readFileSync(join(c.data,'postmaster.pid'),'utf8').split(/\r?\n/)
assert.equal(Number(pid[0]), c.pid)
assert.equal(Number(pid[3]), c.port)
const listeners = execFileSync('netstat',['-ano','-p','tcpv6'],{encoding:'utf8'})
assert(listeners.split(/\r?\n/).some(l => l.includes('[::1]:'+c.port) && Number(l.trim().split(/\s+/).at(-1)) === c.pid), 'Private listener PID mismatch')
const nativeMetadata = execFileSync(join(c.bin,'pg_controldata.exe'),['-D',c.data],{encoding:'utf8',env:{...process.env,LC_ALL:'C',LANG:'C'}})
assert.equal(nativeMetadata.match(/Database system identifier:\s*(\d+)/)?.[1], c.systemIdentifier)

const recheck = process.argv.includes('--recheck')
const postflight = process.argv.includes('--postflight')
const results: {name:string;status:'PASS'|'FAIL'|'SKIP'|'RISK';detail?:string;code?:string}[] = []
const secrets: string[] = [c.adminPassword,c.migratorPassword,c.appPassword,c.operatorPassword,c.shadowPassword].filter(Boolean)
const redact = (input: unknown) => {
  let s=String(input)
  for(const value of secrets) s=s.split(value).join('[REDACTED]')
  return s.replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,'[REDACTED_TOKEN]').slice(0,1200)
}
async function check(name:string,fn:()=>Promise<void>) {
  try { await fn();results.push({name,status:'PASS'});console.log('PASS '+name);return true }
  catch(e:any) {results.push({name,status:'FAIL',detail:redact(e?.message||e),code:String(e?.code||'')});console.log('FAIL '+name+' '+redact(e?.message||e));return false}
}
const skip = (name:string,detail:string) => { results.push({name,status:'SKIP',detail});console.log('SKIP '+name+': '+detail) }
const password = () => {const p='Vb7!'+randomBytes(25).toString('base64url');secrets.push(p);return p}
const literal = (value:string) => "'" + value.replace(/'/g,"''") + "'"
const sqlName = (value:string) => {assert.match(value,/^[a-z][a-z0-9_]*$/);return '"'+value+'"'}
const uri = (user:string,pass:string,db=c.database) => 'postgres://'+encodeURIComponent(user)+':'+encodeURIComponent(pass)+'@[::1]:'+c.port+'/'+db
const pools: SQL[] = []
const rawClient = (user:string,pass:string,db:string) => {
  const client=new SQL({hostname:'::1',port:c.port,username:user,password:pass,database:db,tls:false,max:2,connectionTimeout:5,idleTimeout:2})
  pools.push(client);return client
}
const configuredClient = (role:'runtime'|'migration') => {
  const client=createDatabaseClient(loadDatabaseConfig({NODE_ENV:'test',DATABASE_SCHEMA:'voxbazaar',DATABASE_SSL_MODE:'disable',
    DATABASE_URL:uri('vb_app',c.appPassword),MIGRATION_DATABASE_URL:uri('vb_migrator',c.migratorPassword)},role))
  pools.push(client);return client
}
const admin=rawClient(c.adminUser,c.adminPassword,'postgres')
let target: SQL, app: SQL, migrator: SQL
let schemaReady=false
const migrations=await loadMigrations()
// Fresh side databases (concurrency, R2 integrity, PG17 compatibility probes) exercise the runner and 0001-0007 only:
// 0010 and 0011 refuse until the operator steps between 0009 and 0010 have run (migrations PR 0008-0013).
const baseMigrations=migrations.slice(0,7)
const root=resolve(import.meta.dir,'../../..')
const bootstrap=join(root,'apps/api/db/bootstrap/roles.sql')
const bootstrapExtensions=join(root,'apps/api/db/bootstrap/extensions.sql')
const fingerprintSql=readFileSync(join(root,'docs/database/audit/tools/fingerprint.sql'),'utf8')
function psql(user:string,pass:string,db:string,file:string) {
  const r=spawnSync(join(c.bin,'psql.exe'),['-X','-h','::1','-p',String(c.port),'-U',user,'-d',db,'-v','ON_ERROR_STOP=1','-f',file],{
    encoding:'utf8',env:{SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,TEMP:process.env.TEMP,TMP:process.env.TMP,
      PGSSLMODE:'disable',PGCONNECT_TIMEOUT:'5',PGPASSWORD:pass,LC_ALL:'C',LANG:'C'},
  })
  if(r.status!==0)throw new Error('psql bootstrap exit '+r.status+': '+redact(r.stderr||r.error))
}
async function denied(fn:()=>Promise<unknown>) {
  try {await fn()} catch(e:any) {assert.equal(e.errno,'42501',redact(e.message));return}
  throw new Error('Expected PostgreSQL insufficient_privilege')
}
async function permissionChecks() {
  await check('All private tables and sequences are owned by vb_owner; RLS is not accidentally enabled',async()=>{
    const rows=await target`select c.relname,pg_get_userbyid(c.relowner) as owner,c.relrowsecurity as rls
      from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='voxbazaar' and c.relkind in ('r','S')`
    // 22 after 0007 (18 before 0005; plus order_status_history, order_items and their identity sequences). Migrations PR 0008-0013:
    // +10 = staff_mfa, staff_sessions(+seq), login_sessions, login_throttle, password_resets(+seq), mail_outbox(+seq),
    // connect_account_operations.
    assert.equal(rows.filter((r:any)=>r.relname!=='audit_log_id_seq').length,32)
    for(const row of rows){assert.equal(row.owner,'vb_owner');assert.equal(row.rls,false)}
  })
  await check('Effective vb_app grants have no schema/database CREATE, TEMP or owner membership',async()=>{
    const [r]=await target`select pg_has_role('vb_app','vb_owner','MEMBER') as owner,
      pg_has_role('vb_app','vb_migrator','MEMBER') as migrator,
      has_database_privilege('vb_app',current_database(),'CREATE') as db_create,
      has_database_privilege('vb_app',current_database(),'TEMP') as temp,
      exists(select 1 from pg_namespace n where has_schema_privilege('vb_app',n.oid,'CREATE')) as schema_create`
    for(const value of Object.values(r))assert.equal(value,false)
  })
  for(const role of ['anon','authenticated','service_role','authenticator'])await check(role+' cannot read private application records',async()=>{
    await denied(()=>target.begin(async tx=>{await tx.unsafe('SET LOCAL ROLE '+sqlName(role));await tx.unsafe('SELECT * FROM voxbazaar.users')}))
  })
  const deniedQueries=[
    ['CREATE in private schema','CREATE TABLE voxbazaar.forbidden_probe (id integer)'],
    ['CREATE in public schema','CREATE TABLE public.forbidden_probe (id integer)'],
    ['CREATE TEMP table','CREATE TEMP TABLE forbidden_probe (id integer)'],
    ['TRUNCATE history','TRUNCATE voxbazaar.schema_migrations'],
    ['DROP history','DROP TABLE voxbazaar.schema_migrations'],
    ['ALTER history','ALTER TABLE voxbazaar.schema_migrations ADD COLUMN forbidden integer'],
    ['INSERT history',"INSERT INTO voxbazaar.schema_migrations(id,name,sha256) VALUES ('9998','forbidden','"+'0'.repeat(64)+"')"],
    ['UPDATE history',"UPDATE voxbazaar.schema_migrations SET name='forbidden' WHERE false"],
    ['DELETE history','DELETE FROM voxbazaar.schema_migrations WHERE false'],
    ['UPDATE audit','UPDATE voxbazaar.audit_log SET actor=actor WHERE false'],
    ['DELETE audit','DELETE FROM voxbazaar.audit_log WHERE false'],
    ['UPDATE refunds','UPDATE voxbazaar.refunds SET reason=reason WHERE false'],
    ['DELETE refunds','DELETE FROM voxbazaar.refunds WHERE false'],
    ['UPDATE transfer amount','UPDATE voxbazaar.seller_transfer_operations SET amount_cents=1 WHERE false'],
    ['UPDATE transfer key',"UPDATE voxbazaar.seller_transfer_operations SET idempotency_key='forbidden' WHERE false"],
    ['UPDATE webhook identity',"UPDATE voxbazaar.stripe_webhook_events SET event_id='evt_forbidden' WHERE false"],
    // 0005-0007: history and line items are written only by vb_owner triggers.
    ['INSERT status history',"INSERT INTO voxbazaar.order_status_history(vendor_order_id,order_id,to_status,actor,actor_type) VALUES ('x','x','shipped','forged','system')"],
    ['UPDATE status history',"UPDATE voxbazaar.order_status_history SET actor='forged' WHERE false"],
    ['DELETE status history','DELETE FROM voxbazaar.order_status_history WHERE false'],
    ['INSERT order items',"INSERT INTO voxbazaar.order_items(vendor_order_id,order_id,shop_id,line_no,product_id,title,quantity,unit_cents,line_cents) VALUES ('x','x','x',1,'x','x',1,1,1)"],
    ['UPDATE order items','UPDATE voxbazaar.order_items SET unit_cents=0 WHERE false'],
    ['DELETE order items','DELETE FROM voxbazaar.order_items WHERE false'],
    ['UPDATE vendor order items','UPDATE voxbazaar.vendor_orders SET items=items WHERE false'],
    ['Call item derivation directly','SELECT voxbazaar.derive_order_items(NULL::voxbazaar.vendor_orders)'],
    // Migrations PR 0008-0013: direct auth writes revoked by 0010, journal deletes (0012), the counter-less confirm (0013).
    // 0010 keeps a column INSERT on users for sign-up (id, email, password_hash, full_name, created_at) and on shops for
    // opening a shop. The columns below are set only inside the owner's functions: one probe per column, naming only that
    // column, so each refusal proves that column's INSERT privilege is absent.
    ...['role','staff_role','status','shop_id'].map(col=>['INSERT user '+col+' directly (0010)','INSERT INTO voxbazaar.users('+col+') VALUES (DEFAULT)']),
    ['UPDATE password hash directly (0010)',"UPDATE voxbazaar.users SET password_hash=password_hash WHERE false"],
    ['UPDATE role directly (0010)',"UPDATE voxbazaar.users SET role=role WHERE false"],
    ['READ refresh tokens (0010)','SELECT * FROM voxbazaar.refresh_tokens LIMIT 1'],
    ...['status','status_reason','featured'].map(col=>['INSERT shop '+col+' directly (0010)','INSERT INTO voxbazaar.shops('+col+') VALUES (DEFAULT)']),
    ['READ staff second factors (0008)','SELECT * FROM voxbazaar.staff_mfa LIMIT 1'],
    ['READ mail outbox (0009)','SELECT * FROM voxbazaar.mail_outbox LIMIT 1'],
    ['DELETE Connect journal (0012)','DELETE FROM voxbazaar.connect_account_operations WHERE false'],
    ['Call the counter-less staff_mfa_confirm (0013)',"SELECT voxbazaar.staff_mfa_confirm('x','000000')"],
  ]
  for(const [label,statement]of deniedQueries)await check('Runtime denied: '+label,async()=>{
    await denied(()=>app.begin(async tx=>{await tx.unsafe(statement!);throw new Error('Unexpected privilege; rolling back test probe')}))
  })
  await check('Runtime can append audit using its sequence and update allowed financial columns',async()=>{
    const before=(await app`select id from audit_log where action='ACL audit insertion'`).length
    await app`insert into audit_log(actor,action) values ('isolated-test','ACL audit insertion')`
    await app`update seller_transfer_operations set state=state,attempt_count=attempt_count,lease_expires_at=lease_expires_at,
      last_error_code=last_error_code,stripe_transfer_id=stripe_transfer_id,completed_at=completed_at,updated_at=updated_at where false`
    await app`update stripe_webhook_events set outcome=outcome where false`
    assert.equal((await app`select id from audit_log where action='ACL audit insertion'`).length,before+1)
  })
}
async function main() {
  // No SQL connection is constructed before the native PID/path/system-identifier checks above.
  const [provenance]=await admin`select current_user as role,current_database() as database,inet_server_addr()::text as host,inet_server_port() as port,
    current_setting('server_version_num')::int as version,current_setting('data_directory') as data,
    (select system_identifier::text from pg_control_system()) as system_id`
  assert.equal(provenance.role,c.adminUser);assert.equal(provenance.database,'postgres')
  assert(['::1','::1/128'].includes(provenance.host), 'Unexpected server address');assert.equal(provenance.port,c.port);assert.equal(provenance.system_id,c.systemIdentifier)
  assert(provenance.version>=major*10000&&provenance.version<(major+1)*10000);assert.equal(normalized(provenance.data),normalized(c.data))
  results.push({name:'Native and SQL server provenance matches the fresh PostgreSQL ' + major + ' cluster',status:'PASS'})
  if(postflight) {
    target=rawClient(c.adminUser,c.adminPassword,c.database)
    const roles=await target`select rolname,rolcanlogin,rolinherit,rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls
      from pg_roles where rolname in ('vb_owner','vb_migrator','vb_app') order by rolname`
    const [membership]=await target`select pg_has_role('vb_bootstrap_operator','vb_owner','MEMBER') as operator_owner,
      pg_has_role('vb_migrator','vb_owner','MEMBER') as migrator_owner,pg_has_role('vb_app','vb_owner','MEMBER') as app_owner`
    // PG16 creates a bootstrap-superuser-granted ADMIN-only edge for a non-superuser creator.
    // Zero membership is not a valid expectation. This is NOT risk acceptance: prove and report
    // the ability to regrant owner access, and keep that policy decision explicit.
    await check('Role attributes and intended runtime/migrator separation match the bootstrap',async()=>{
      assert.equal(membership.migrator_owner,true);assert.equal(membership.app_owner,false)
      assert.equal(roles.length,3)
      for(const row of roles){assert.equal(row.rolcanlogin,row.rolname!=='vb_owner');assert.equal(row.rolinherit,false)
        for(const flag of ['rolsuper','rolcreatedb','rolcreaterole','rolreplication','rolbypassrls'])assert.equal(row[flag],false)}
    })
    const [authority]=await target`select pg_has_role('vb_bootstrap_operator','vb_owner','USAGE') as inherits_owner,
      pg_has_role('vb_bootstrap_operator','vb_owner','SET') as can_set_owner,
      has_schema_privilege('vb_bootstrap_operator','voxbazaar','CREATE') as owner_schema_create`
    const creatorGrants=await target`select parent.rolname as granted_role,member.rolname as member,grantor.rolname as grantor,
      grantor.oid::int as grantor_oid,m.admin_option,m.inherit_option,m.set_option from pg_auth_members m join pg_roles parent on parent.oid=m.roleid
      join pg_roles member on member.oid=m.member join pg_roles grantor on grantor.oid=m.grantor
      where parent.rolname='vb_owner' and member.rolname='vb_bootstrap_operator'`
    await check('Bootstrap owner membership exactly matches the PostgreSQL 16+ automatic creator ADMIN grant',async()=>{
      assert.equal(membership.operator_owner,true)
      assert.equal(creatorGrants.length,1)
      const grant=creatorGrants[0]!
      assert.equal(grant.grantor,c.adminUser);assert.equal(grant.grantor_oid,10)
      assert.equal(grant.admin_option,true);assert.equal(grant.inherit_option,false);assert.equal(grant.set_option,false)
    })
    const operator=rawClient('vb_bootstrap_operator',c.operatorPassword,c.database)
    await check('Retained creator ADMIN grant does not automatically inherit or SET owner privileges',async()=>{
      assert.equal(authority.inherits_owner,false);assert.equal(authority.can_set_owner,false);assert.equal(authority.owner_schema_create,false)
      await denied(()=>operator.begin(async tx=>{await tx.unsafe('SET LOCAL ROLE vb_owner')}))
    })
    const riskVerified=await check('Explicit security-risk probe: creator can regrant owner SET authority, then roll back',async()=>{
      await assert.rejects(()=>operator.begin(async tx=>{
        await tx.unsafe('GRANT vb_owner TO vb_bootstrap_operator WITH SET TRUE, INHERIT FALSE')
        const [access]=await tx`select pg_has_role(current_user,'vb_owner','SET') as can_set_owner`
        assert.equal(access.can_set_owner,true)
        await tx.unsafe('SET LOCAL ROLE vb_owner')
        const [identity]=await tx`select current_user as role`;assert.equal(identity.role,'vb_owner')
        throw new Error('Rollback role-authority probe')
      }),(e:any)=>e.message==='Rollback role-authority probe')
      const after=await target`select grantor.rolname as grantor,m.admin_option,m.inherit_option,m.set_option
        from pg_auth_members m join pg_roles grantor on grantor.oid=m.grantor
        where m.roleid='vb_owner'::regrole and m.member='vb_bootstrap_operator'::regrole`
      assert.equal(after.length,1);assert.equal(after[0]!.grantor,c.adminUser)
      assert.equal(after[0]!.admin_option,true);assert.equal(after[0]!.inherit_option,false);assert.equal(after[0]!.set_option,false)
    })
    if(riskVerified) {
      results.push({name:'Bootstrap creator retains regrant authority; dedicated operator policy acceptance is still required',
        status:'RISK',detail:'Expected PG16 behavior, not an application-role bypass. No policy acceptance or hosted cleanup is implied.'})
      console.log('RISK Bootstrap creator ADMIN authority requires explicit policy acceptance; no acceptance recorded.')
    }
    app=configuredClient('runtime');migrator=configuredClient('migration')
    await check('Runtime has no role membership, ADMIN edges, CREATEROLE or inherited owner authority',async()=>{
      const [state]=await target`select
        (select count(*)::int from pg_auth_members where member='vb_app'::regrole) as memberships,
        pg_has_role('vb_app','vb_owner','SET') as can_set_owner,pg_has_role('vb_app','vb_owner','USAGE') as inherits_owner`
      assert.equal(state.memberships,0);assert.equal(state.can_set_owner,false);assert.equal(state.inherits_owner,false)
      assert.equal(roles.find((row:any)=>row.rolname==='vb_app')!.rolcreaterole,false)
    })
    await check('Runtime cannot SET owner, migrator, bootstrap operator or cluster administrator',async()=>{
      for(const role of ['vb_owner','vb_migrator','vb_bootstrap_operator',c.adminUser])
        await denied(()=>app.begin(async tx=>{await tx.unsafe('SET LOCAL ROLE '+sqlName(role))}))
    })
    await check('Runtime cannot self-grant owner/migrator membership or enable CREATEROLE',async()=>{
      for(const statement of ['GRANT vb_owner TO vb_app','GRANT vb_migrator TO vb_app','ALTER ROLE vb_app CREATEROLE'])
        await denied(()=>app.begin(async tx=>{await tx.unsafe(statement);throw new Error('Unexpected authority; rolling back probe')}))
    })
    const migratorGrants=await target`select parent.rolname as granted_role,m.admin_option,m.inherit_option,m.set_option
      from pg_auth_members m join pg_roles parent on parent.oid=m.roleid where m.member='vb_migrator'::regrole`
    await check('Migrator has only the intended non-ADMIN, non-inherited owner SET membership',async()=>{
      assert.equal(migratorGrants.length,1);const grant=migratorGrants[0]!
      assert.equal(grant.granted_role,'vb_owner');assert.equal(grant.admin_option,false)
      assert.equal(grant.inherit_option,false);assert.equal(grant.set_option,true)
    })
    await check('Migrator can explicitly assume owner for migrations; this is trusted DDL authority',async()=>{
      const [before]=await migrator`select current_user as role,pg_has_role(current_user,'vb_owner','USAGE') as inherits_owner`
      assert.equal(before.role,'vb_migrator');assert.equal(before.inherits_owner,false)
      await migrator.begin(async tx=>{
        await tx.unsafe('SET LOCAL ROLE vb_owner')
        const [after]=await tx`select current_user as role`;assert.equal(after.role,'vb_owner')
        await tx`select id from voxbazaar.schema_migrations limit 1`
      })
    })
    await check('Migrator cannot grant owner membership, create roles or assume bootstrap/admin roles',async()=>{
      for(const statement of ['GRANT vb_owner TO vb_app','CREATE ROLE forbidden_role_probe NOLOGIN',
        'SET LOCAL ROLE vb_bootstrap_operator','SET LOCAL ROLE '+sqlName(c.adminUser)])
        await denied(()=>migrator.begin(async tx=>{await tx.unsafe(statement);throw new Error('Unexpected authority; rolling back probe')}))
    })
    const [history]=await target`select has_table_privilege('vb_app','voxbazaar.schema_migrations','SELECT') as read,
      has_table_privilege('vb_app','voxbazaar.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as writes,
      has_any_column_privilege('vb_app','voxbazaar.schema_migrations','INSERT,UPDATE,REFERENCES') as column_writes`
    await check('Effective history table and column ACLs are read-only after all real tests',async()=>{
      assert.equal(history.read,true);assert.equal(history.writes,false);assert.equal(history.column_writes,false)
    })
    const access=await target`select r.rolname,has_schema_privilege(r.rolname,'voxbazaar','USAGE') as usage
      from pg_roles r where r.rolname in ('anon','authenticated','service_role','authenticator') order by r.rolname`
    await check('All locally simulated Supabase API roles lack private-schema usage',async()=>{for(const row of access)assert.equal(row.usage,false)})
    writeFileSync(join(c.root,'effective-permissions.json'),JSON.stringify({roles:[...roles],membership,authority,creatorGrants:[...creatorGrants],history,migratorGrants:[...migratorGrants],apiRoleSchemaUsage:[...access]},null,2)+'\n',{mode:0o600})
    return
  }
  if(recheck) {
    target=rawClient(c.adminUser,c.adminPassword,c.database);app=configuredClient('runtime')
    const history=await app`select id,name,sha256 from schema_migrations order by id`
    assert.deepEqual([...history].map(({id,name,sha256}:any)=>({id,name,sha256})),migrations.map(({id,name,sha256})=>({id,name,sha256})))
    await permissionChecks()
    await check('Two independent migrators safely apply a fresh database exactly once',async()=>{
      const db=c.database+'_concurrent'
      await admin.unsafe('CREATE DATABASE '+sqlName(db))
      const fresh=rawClient(c.adminUser,c.adminPassword,db)
      await fresh.unsafe('CREATE SCHEMA voxbazaar AUTHORIZATION vb_owner')
      await fresh.unsafe('REVOKE ALL ON SCHEMA voxbazaar FROM PUBLIC')
      await fresh.unsafe('REVOKE TEMPORARY ON DATABASE '+sqlName(db)+' FROM PUBLIC')
      const make=()=>{const client=createDatabaseClient(loadDatabaseConfig({NODE_ENV:'test',DATABASE_SCHEMA:'voxbazaar',DATABASE_SSL_MODE:'disable',
        MIGRATION_DATABASE_URL:uri('vb_migrator',c.migratorPassword,db)},'migration'));pools.push(client);return client}
      const first=make(),second=make()
      const settled=await Promise.allSettled([executeMigrations(migrationDriver(first),baseMigrations),executeMigrations(migrationDriver(second),baseMigrations)])
      const applied=settled.flatMap(r=>r.status==='fulfilled'?r.value:[])
      assert.equal(applied.length,baseMigrations.length)
      for(const r of settled)if(r.status==='rejected')assert.match(String(r.reason),/advisory lock/)
      assert.equal((await fresh`select id from voxbazaar.schema_migrations`).length,baseMigrations.length)
    })
    return
  }
  await admin.unsafe('CREATE DATABASE '+sqlName(c.database))
  target=rawClient(c.adminUser,c.adminPassword,c.database)
  // These are local identity stubs, not a Supabase installation.
  for(const role of ['anon','authenticated','service_role','authenticator'])
    await admin.unsafe('CREATE ROLE '+sqlName(role)+' NOLOGIN NOINHERIT '+(role==='service_role'?'BYPASSRLS':'NOBYPASSRLS'))
  await admin.unsafe('CREATE ROLE vb_bootstrap_operator LOGIN NOINHERIT CREATEROLE NOCREATEDB NOSUPERUSER PASSWORD '+literal(c.operatorPassword))
  await target.unsafe('GRANT CREATE ON DATABASE '+sqlName(c.database)+' TO vb_bootstrap_operator')
  const operatorOk=await check('Committed role bootstrap under a non-superuser operator',async()=>psql('vb_bootstrap_operator',c.operatorPassword,c.database,bootstrap))
  if(operatorOk) await check('pgcrypto bootstrap (extensions.sql) under the same non-superuser operator',async()=>psql('vb_bootstrap_operator',c.operatorPassword,c.database,bootstrapExtensions))
  const existing=await target`select rolname from pg_roles where rolname in ('vb_owner','vb_migrator','vb_app')`
  if(!operatorOk) {
    assert.equal(existing.length,0,'Failed bootstrap must roll back its roles')
    await check('Failed non-superuser bootstrap rolls back all application roles',async()=>assert.equal(existing.length,0))
    if(!await check('Committed bootstrap with isolated cluster administrator (fallback for remaining tests)',async()=>psql(c.adminUser,c.adminPassword,c.database,bootstrap)))return
    if(!await check('pgcrypto bootstrap (extensions.sql) with the isolated cluster administrator',async()=>psql(c.adminUser,c.adminPassword,c.database,bootstrapExtensions)))return
  }
  await admin.unsafe('ALTER ROLE vb_migrator PASSWORD '+literal(c.migratorPassword))
  await admin.unsafe('ALTER ROLE vb_app PASSWORD '+literal(c.appPassword))
  const mailerPassword=password()
  await admin.unsafe('ALTER ROLE vb_mailer PASSWORD '+literal(mailerPassword))
  app=configuredClient('runtime');migrator=configuredClient('migration')
  const mailer=rawClient('vb_mailer',mailerPassword,c.database)
  await check('Application-configured direct connection authenticates as vb_app',async()=>{
    const [r]=await app`select current_user as role,current_setting('search_path') as path,inet_server_port() as port`
    assert.equal(r.role,'vb_app');assert.equal(r.path,'pg_catalog,voxbazaar,pg_temp');assert.equal(r.port,c.port)
  })
  await check('Default inherited PUBLIC TEMP blocks migration preflight',async()=>{
    const [r]=await target`select has_database_privilege('vb_app',current_database(),'TEMP') as temp`
    assert.equal(r.temp,true)
    await assert.rejects(()=>executeMigrations(migrationDriver(migrator),migrations),/TEMP/)
  })
  // Necessary only inside this proven fresh cluster/database. No Supabase infrastructure roles exist here.
  await target.unsafe('REVOKE TEMPORARY ON DATABASE '+sqlName(c.database)+' FROM PUBLIC')
  await check('Private-database TEMP resolution removes the runtime DDL path',async()=>{
    const [r]=await target`select has_database_privilege('vb_app',current_database(),'TEMP') as temp`;assert.equal(r.temp,false)
  })
  if(pg17) await check('PG17: runtime and migration SQL identities match independent native enrollment',async()=>{
    const safety=await import('../db/safety-pg17'),e=JSON.parse(readFileSync(join(c.root,'environment.json'),'utf8'))
    await safety.verifyPg17Connection(migrator,safety.assertPg17DatabaseWrite(e,'migration'))
    const runtime={...e,DATABASE_URL:uri('vb_app',c.appPassword),LOCAL_DATABASE_WRITE_APPROVAL:'integration:'+c.database}
    await safety.verifyPg17Connection(app,safety.assertPg17DatabaseWrite(runtime,'integration'))
  })
  // Staged apply (owner 2026-11-22): 0001-0009 with --to, the operator steps, then 0010-0013. Without the steps 0010 refuses.
  const runner=async(args:string[])=>{
    if(pg17) {const {main}=await import('../db/migrate-pg17');await main(['--apply','--confirm-reviewed-migrations',...args],JSON.parse(readFileSync(join(c.root,'environment.json'),'utf8')))}
    else await executeMigrations(migrationDriver(migrator),migrations,args.length?{to:args[1]}:{})
  }
  schemaReady=await check('Apply 0001-0009 in manifest order with the runner option --to 0009',async()=>{
    await runner(['--to','0009'])
    assert.deepEqual([...await app`select name from schema_migrations order by id`].map(r=>r.name),migrations.slice(0,9).map(m=>m.name))
  })
  if(!schemaReady)return
  schemaReady=await check('0010 refuses before the operator steps (no active Super Admin with a second factor)',async()=>{
    await assert.rejects(()=>executeMigrations(migrationDriver(migrator),migrations,{to:'0010'}),/VBX_PREREQUISITE/)
    assert.equal((await app`select id from schema_migrations`).length,9)
  })
  if(!schemaReady)return
  schemaReady=await check('Operator steps: first Super Admin enrolled with a second factor, canary reset mail delivered',async()=>{
    await operatorStepsBetween0009And0010({migrator,app,mailer})
  })
  if(!schemaReady)return
  schemaReady=await check('Apply the remaining committed migrations 0010-0016 in manifest order',async()=>{
    await runner([])
    assert.deepEqual([...await app`select name from schema_migrations order by id`].map(r=>r.name),migrations.map(m=>m.name))
  })
  if(!schemaReady)return
  await check('Migration history and SHA-256 receipts match the committed manifest',async()=>{
    const rows=await app`select id,name,sha256 from schema_migrations order by id`
    assert.deepEqual([...rows].map(({id,name,sha256}:any)=>({id,name,sha256})),migrations.map(({id,name,sha256})=>({id,name,sha256})))
  })
  await check('Safe no-op rerun preserves vb_app SELECT on migration history',async()=>{
    assert.deepEqual(await executeMigrations(migrationDriver(migrator),migrations),[])
    assert.equal((await app`select id from schema_migrations`).length,migrations.length)
  })
  await check('Applied checksum mismatch fails closed and preserves readiness SELECT',async()=>{
    try {
      await target`update voxbazaar.schema_migrations set sha256 = ${'0'.repeat(64)} where id='0001'`
      await assert.rejects(()=>executeMigrations(migrationDriver(migrator),migrations),/checksum/)
      assert.equal((await app`select id from schema_migrations`).length,migrations.length)
    } finally {
      await target`update voxbazaar.schema_migrations set sha256 = ${migrations[0]!.sha256} where id='0001'`
    }
  })
  await check('A failed migration rolls back DDL and its history receipt together',async()=>{
    const source='CREATE TABLE voxbazaar.rollback_probe (id integer); SELECT 1/0;'
    await assert.rejects(()=>migrationDriver(migrator).locked(async db=>{
      await db.initialize();await db.apply({id:'9999',name:'9999_rollback_probe.sql',sha256:digest(source),sql:source})
    }))
    const [r]=await target`select to_regclass('voxbazaar.rollback_probe') as table`
    assert.equal(r.table,null);assert.equal((await app`select id from schema_migrations where id='9999'`).length,0)
  })
  await check('Real ACL revoke rolls back when a transaction fails before regrant',async()=>{
    await assert.rejects(()=>migrator.begin(async tx=>{
      await tx.unsafe('SET LOCAL ROLE vb_owner')
      await tx.unsafe('REVOKE ALL ON TABLE voxbazaar.schema_migrations FROM vb_app')
      await tx.unsafe('SELECT 1/0')
    }))
    assert.equal((await app`select id from schema_migrations`).length,migrations.length)
  })
  await check('A held advisory lock rejects another migrator without changing history',async()=>{
    const reserved=await target.reserve()
    try {
      await reserved`select pg_advisory_lock(${MIGRATION_LOCK[0]},${MIGRATION_LOCK[1]})`
      await assert.rejects(()=>executeMigrations(migrationDriver(migrator),migrations),/advisory lock/)
    } finally {
      await reserved`select pg_advisory_unlock(${MIGRATION_LOCK[0]},${MIGRATION_LOCK[1]})`;reserved.release()
    }
    assert.equal((await app`select id from schema_migrations`).length,migrations.length)
  })
  await check('Concurrent independent migrators serialize or reject safely',async()=>{
    const second=configuredClient('migration')
    const results=await Promise.allSettled([executeMigrations(migrationDriver(migrator),migrations),executeMigrations(migrationDriver(second),migrations)])
    assert(results.some(r=>r.status==='fulfilled'))
    for(const result of results)if(result.status==='rejected')assert.match(String(result.reason),/advisory lock/)
    assert.equal((await app`select id from schema_migrations`).length,migrations.length)
  })

  await check('Rollback 0016 -> 0008 restores the exact post-0007 schema; staged re-apply reproduces 0016 (separate fresh database)',async()=>{
    const db=c.database+'_rollback'
    await admin.unsafe('CREATE DATABASE '+sqlName(db))
    const owner=rawClient(c.adminUser,c.adminPassword,db),mail=rawClient('vb_mailer',mailerPassword,db)
    const conn=(role:'runtime'|'migration')=>{const client=createDatabaseClient(loadDatabaseConfig({NODE_ENV:'test',DATABASE_SCHEMA:'voxbazaar',DATABASE_SSL_MODE:'disable',
      DATABASE_URL:uri('vb_app',c.appPassword,db),MIGRATION_DATABASE_URL:uri('vb_migrator',c.migratorPassword,db)},role));pools.push(client);return client}
    const rApp=conn('runtime'),rMigrator=conn('migration')
    await owner.unsafe('CREATE SCHEMA voxbazaar AUTHORIZATION vb_owner')
    await owner.unsafe('REVOKE ALL ON SCHEMA voxbazaar FROM PUBLIC')
    await owner.unsafe('REVOKE TEMPORARY ON DATABASE '+sqlName(db)+' FROM PUBLIC')
    psql(c.adminUser,c.adminPassword,db,bootstrapExtensions)
    const fingerprint=async()=>{const [row]=await owner.unsafe(fingerprintSql) as any[];const v:any=Object.values(row)[0]
      const d=typeof v==='string'?JSON.parse(v):{...v};delete d.history;return JSON.stringify(d)}
    await executeMigrations(migrationDriver(rMigrator),migrations,{to:'0007'})
    const after0007=await fingerprint()
    await executeMigrations(migrationDriver(rMigrator),migrations,{to:'0009'})
    await operatorStepsBetween0009And0010({migrator:rMigrator,app:rApp,mailer:mail})
    await executeMigrations(migrationDriver(rMigrator),migrations)
    const after0013=await fingerprint()
    assert.deepEqual(await rollback0013To(rMigrator),['0016_event_applications_and_booths','0015_event_organizers_and_events','0014_audit_log_email_privacy','0013_staff_mfa_lock_and_row_validation','0012_connect_account_operations',
      '0011_password_reset_cutover','0010_revoke_direct_auth_writes','0009_session_lineage_auth_hardening','0008_staff_identity_additive'])
    assert.equal((await owner`select max(id) as last from voxbazaar.schema_migrations`)[0].last,'0007')
    assert.equal(await fingerprint(),after0007)
    await executeMigrations(migrationDriver(rMigrator),migrations,{to:'0009'})
    await operatorStepsBetween0009And0010({migrator:rMigrator,app:rApp,mailer:mail})
    assert.deepEqual(await executeMigrations(migrationDriver(rMigrator),migrations),migrations.slice(9).map(m=>m.name))
    assert.equal(await fingerprint(),after0013)
  })
  // 0014 (PR #93 review): the "gave up" audit row names the outbox row and a masked address; outbox_health is for vb_mailer.
  await check('0014: every audit_log address is masked (trigger and earlier rows); outbox gave-up rows name the outbox; outbox_health is vb_mailer only',async()=>{
    const db=c.database+'_rollback'
    const owner=rawClient(c.adminUser,c.adminPassword,db),mail=rawClient('vb_mailer',mailerPassword,db),rApp=rawClient('vb_app',c.appPassword,db)
    const [sa]=await owner`select email from voxbazaar.users where staff_role='super_admin' and status='active' order by id limit 1`
    assert.ok(sa?.email)
    await owner`select voxbazaar.request_password_reset(${sa.email})`
    const [queued]=await owner`select max(id) as id from voxbazaar.mail_outbox where sent_at is null and dead_at is null`
    for(let i=0;i<5;i++){
      const claimed=[...await mail`select id, claim_token from voxbazaar.claim_outbox(50)`]
      const mine=claimed.find(r=>String(r.id)===String(queued.id));assert.ok(mine,'queued mail offered on attempt '+(i+1))
      for(const r of claimed)await mail`select voxbazaar.fail_outbox(${r.id}, ${r.claim_token}, 'provider_rejected_422')`
    }
    const [row]=await owner`select dead_at is not null as dead, payload = '{}'::jsonb as cleared, attempts from voxbazaar.mail_outbox where id=${queued.id}`
    assert.deepEqual({dead:row.dead,cleared:row.cleared,attempts:row.attempts},{dead:true,cleared:true,attempts:5})
    const audits=[...await owner`select action from voxbazaar.audit_log where action like 'Mail gave up%' order by id`].map(r=>String(r.action))
    assert.ok(audits.includes('Mail gave up after 5 attempts (password_reset): outbox '+queued.id+' to '+sa.email[0]+'***@'+String(sa.email).split('@')[1]![0]+'***'),JSON.stringify(audits))
    for(const a of audits)assert.ok(!a.includes(String(sa.email))&&!/@[^*\s]{2}/.test(a),'full address in audit row')   // masked: '@' + 1 character + '***'
    const [h]=await mail`select * from voxbazaar.outbox_health()`
    assert.ok(h.dead_24h>=1&&h.sent_24h>=1&&Number.isInteger(h.pending)&&Number.isInteger(h.oldest_pending_seconds),JSON.stringify(h))
    await assert.rejects(()=>rApp`select * from voxbazaar.outbox_health()`,/permission denied/)
    const [masks]=await owner`select voxbazaar.mask_email('jane.doe@example.com') as a, voxbazaar.mask_email('nobody') as b, voxbazaar.mask_email('@x.test') as c, voxbazaar.mask_email(null) as d`
    assert.deepEqual({...masks},{a:'j***@e***',b:'***',c:'***',d:'***'})
    await assert.rejects(()=>rApp`select voxbazaar.mask_email('a@b.c')`,/permission denied/)
    // Owner decision 2026-11-24: every address in audit_log is masked, whoever writes it (here vb_app, as the API does).
    const [u]=await owner`select id, email from voxbazaar.users where email like '%@%' order by id limit 1`
    await rApp`insert into audit_log(actor,action) values (${u.email}, ${'Refund note for buyer jane.doe+x@mail.example.com and '+u.email})`
    const [row2]=await owner`select actor, action from voxbazaar.audit_log order by id desc limit 1`
    assert.equal(row2.actor,u.email[0]+'***@'+String(u.email).split('@')[1]![0]+'*** ('+u.id+')')
    assert.equal(row2.action,'Refund note for buyer j***@m*** and '+u.email[0]+'***@'+String(u.email).split('@')[1]![0]+'***')
    // Rows written before 0014 (for example the operator-step audit rows) were rewritten by the migration, in both databases.
    const full="[A-Za-z0-9._%+-]@[A-Za-z0-9][A-Za-z0-9-]*[.][A-Za-z0-9]"
    for(const client of [owner,rawClient(c.adminUser,c.adminPassword,c.database)]){
      const [n]=await client`select count(*)::int as n, (select count(*)::int from voxbazaar.audit_log) as total from voxbazaar.audit_log where actor ~ ${full} or action ~ ${full}`
      assert.equal(n.n,0,'full address left in audit_log');assert.ok(n.total>0)
    }
  })
  await permissionChecks()
  await r2IntegrityChecks({admin, databasePrefix:c.database, migrations:baseMigrations, check,
    connect(role, database) {
      if(role==='admin') return rawClient(c.adminUser,c.adminPassword,database)
      const client=createDatabaseClient(loadDatabaseConfig({NODE_ENV:'test',DATABASE_SCHEMA:'voxbazaar',DATABASE_SSL_MODE:'disable',
        DATABASE_URL:uri('vb_app',c.appPassword,database),MIGRATION_DATABASE_URL:uri('vb_migrator',c.migratorPassword,database)},role))
      pools.push(client);return client
    },
    async verifyCluster() {
      const [row]=await admin`select current_setting('data_directory') as data,(select system_identifier::text from pg_control_system()) as system_id,
        inet_server_addr()::text as host,inet_server_port() as port`
      assert.equal(normalized(row.data),normalized(c.data));assert.equal(row.system_id,c.systemIdentifier)
      assert(['::1','::1/128'].includes(row.host));assert.equal(row.port,55432)
    }
  })
  skip('Separate seed-based API suite','Requires its own enrolled synthetic seed target; this in-process harness does not execute that suite.')
  Object.assign(process.env,{NODE_ENV:'test',DATABASE_URL:uri('vb_app',c.appPassword),DATABASE_SCHEMA:'voxbazaar',
    DATABASE_CONNECTION_MODE:'direct',DATABASE_SSL_MODE:'disable',DATABASE_SSL_CA_FILE:'',DATABASE_POOL_MAX:'4',
    MIGRATION_DATABASE_URL:'',JWT_SECRET:password(),CORS_ORIGINS:'http://test',PUBLIC_API_URL:'http://test',WEB_URL:'http://test',
    STRIPE_SECRET_KEY:'',STRIPE_WEBHOOK_SECRET:'',PAYMENT_SAFETY_ENABLED:'false',ALLOW_UNPAID_TEST_ORDERS:'true',
    RESEND_API_KEY:'',S3_BUCKET:'',S3_ACCESS_KEY_ID:'',S3_SECRET_ACCESS_KEY:''})
  let externalCalls=0
  globalThis.fetch=(async()=>{externalCalls++;throw new Error('External network is forbidden in isolated PostgreSQL tests')}) as unknown as typeof fetch
  const {sql:apiSql}=await import('../src/lib/db');pools.push(apiSql)
  const {env}=await import('../src/lib/env')
  const {handle}=await import('../src/index')
  const {paymentStore}=await import('../src/lib/payment-store')
  const {adjustStock}=await import('../src/lib/inventory')
  const {createRefundService}=await import('../src/lib/refunds')
  const {createSellerTransferService}=await import('../src/lib/transfers')
  const {createStripeWebhookProcessor}=await import('../src/lib/stripe-webhooks')
  const {verifyStripeSignature}=await import('../src/lib/services')
  const suffix=c.run.slice(0,8),id=(s:string)=>s+'_'+suffix
  const identities=[
    {id:id('buyer_a'),email:id('buyer_a')+'@example.test',role:'buyer',staff:null,shop:null},
    {id:id('buyer_b'),email:id('buyer_b')+'@example.test',role:'buyer',staff:null,shop:null},
    {id:id('seller_a'),email:id('seller_a')+'@example.test',role:'seller',staff:null,shop:id('shop_a')},
    {id:id('seller_b'),email:id('seller_b')+'@example.test',role:'seller',staff:null,shop:id('shop_b')},
    {id:id('moderator'),email:id('moderator')+'@example.test',role:'admin',staff:'moderator',shop:null},
    {id:id('support'),email:id('support')+'@example.test',role:'admin',staff:'support',shop:null},
    {id:id('super_admin'),email:id('super_admin')+'@example.test',role:'admin',staff:'super_admin',shop:null},
  ].map(u=>({...u,password:password()}))
  const fixtureOk=await check('Synthetic fixtures commit under runtime grants and deferred user/shop FKs',async()=>{
    // Synthetic fixtures are written by the isolated cluster administrator: since 0010 vb_app cannot set role, staff_role,
    // shop_id or a shop's status directly. The administrator's connection has the default search_path, so the schema is
    // set explicitly. The payout binding is inserted with triggers off (session_replication_role = replica): the 0012
    // trigger otherwise requires a linked Connect operation, which these synthetic accounts do not have.
    await target.begin(async tx=>{
      await tx.unsafe('SET LOCAL search_path = pg_catalog, voxbazaar')
      for(const u of identities)await tx`insert into users(id,email,password_hash,full_name,role,staff_role,shop_id)
        values(${u.id},${u.email},${await Bun.password.hash(u.password,{algorithm:'argon2id'})},${'Synthetic '+u.id},${u.role},${u.staff},${u.shop})`
      await tx`insert into categories(slug,name) values ('isolated-test','Synthetic test')`
      for(const side of ['a','b']){
        await tx`insert into shops(id,slug,owner_id,name,city,state,status,shipping)
          values(${id('shop_'+side)},${id('synthetic-shop-'+side)},${id('seller_'+side)},${'Synthetic Shop '+side},'Test City','VA','approved',
          ${app.json({flatRateCents:100,freeOverCents:null,pickup:true,processingDays:[1,2]})})`
        await tx.unsafe('SET LOCAL session_replication_role = replica')
        await tx`insert into payout_accounts(shop_id,status,stripe_account_id) values(${id('shop_'+side)},'active',${'acct_'+side+'_'+suffix})`
        await tx.unsafe('SET LOCAL session_replication_role = origin')
        await tx`insert into products(id,slug,shop_id,title,category,price_cents,stock,images,status)
          values(${id('product_'+side)},${id('synthetic-product-'+side)},${id('shop_'+side)},${'Synthetic Product '+side},
          'isolated-test',1000,20,${app.json(['http://test/synthetic.png'])},'published')`
      }
      await tx`insert into products(id,slug,shop_id,title,category,price_cents,stock,images,status)
        values(${id('inventory')},${id('inventory')},${id('shop_a')},'Concurrent stock fixture','isolated-test',1000,5,
        ${app.json(['http://test/synthetic.png'])},'published')`
    })
  })
  if(!fixtureOk){skip('Targeted real API/payment regressions','Runtime fixture insertion failed; no production source was patched to bypass it.');return}
  // 0008-0013: staff sign in with a second factor. Each synthetic staff account is enrolled the way an operator would
  // (operator_issue_staff_enrollment as vb_migrator/vb_owner, then staff_mfa_begin and staff_mfa_confirm_v2 as vb_app);
  // the TOTP secrets stay in this process.
  const staffSecrets=new Map<string,string>()
  const staffOk=fixtureOk&&await check('Synthetic staff enrolled with a second factor (staff_mfa_begin + staff_mfa_confirm_v2)',async()=>{
    for(const u of identities.filter(x=>x.role==='admin')){
      const token=await migrator.begin(async tx=>{await tx.unsafe('SET LOCAL ROLE vb_owner')
        const [r]=await tx`select voxbazaar.operator_issue_staff_enrollment(${u.id},${'Disposable test: synthetic staff enrolment'}) as token`;return String(r?.token||'')})
      const [begun]=await app`select secret_base32 from staff_mfa_begin(${token})`
      const [confirmed]=await app`select confirmed, user_id from staff_mfa_confirm_v2(${token},${totp(String(begun?.secret_base32),-1)})`
      assert.equal(confirmed?.confirmed,true);assert.equal(confirmed?.user_id,u.id)
      staffSecrets.set(u.id,String(begun.secret_base32));secrets.push(String(begun.secret_base32),token)
    }
  })
  if(!staffOk){skip('Targeted real API/payment regressions','Staff enrolment failed');return}
  const tokens=new Map<string,string>()
  async function call(method:string,path:string,token?:string,body?:unknown) {
    const response=await handle(new Request('http://test'+path,{method,headers:{
      ...(token?{Authorization:'Bearer '+token}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{})},
      body:body===undefined?undefined:JSON.stringify(body)}))
    return {status:response.status,payload:await response.json() as any}
  }
  await check('Real authentication and sessions for buyers, sellers and staff',async()=>{
    for(const u of identities){
      const second=staffSecrets.get(u.id)
      const reply=await call('POST','/api/auth/login',undefined,{email:u.email,password:u.password,client:'mobile',...(second?{totp:totp(second,0)}:{})})
      assert.equal(reply.status,200,JSON.stringify(reply.payload).slice(0,200));assert.equal(reply.payload.data.user.id,u.id)
      if(second)assert.equal(typeof reply.payload.data.staffToken,'string')
      tokens.set(u.id,reply.payload.data.accessToken);secrets.push(reply.payload.data.accessToken,reply.payload.data.refreshToken)
      if(u.id===id('buyer_a')){
        const fresh=await call('POST','/api/auth/refresh',undefined,{refreshToken:reply.payload.data.refreshToken})
        assert.equal(fresh.status,200)
        secrets.push(fresh.payload.data.accessToken,fresh.payload.data.refreshToken)
        const reused=await call('POST','/api/auth/refresh',undefined,{refreshToken:reply.payload.data.refreshToken})
        assert.equal(reused.status,401)
      }
    }
  })
  const buyerA=tokens.get(id('buyer_a')),buyerB=tokens.get(id('buyer_b'))
  const orderBody={items:[{productId:id('product_a'),quantity:1},{productId:id('product_b'),quantity:1}],
    contact:{email:identities[1]!.email,fullName:'Synthetic Buyer'},address:{line1:'1 Synthetic Street',city:'Test City',state:'VA',zip:'22314'}}
  let buyerOrder:any
  await check('Real multi-vendor checkout persists parent, two vendor orders and inventory',async()=>{
    const reply=await call('POST','/api/orders',buyerA,orderBody)
    assert.equal(reply.status,201);buyerOrder=reply.payload.data
    assert.equal(buyerOrder.order.vendorOrders.length,2)
    assert.equal(buyerOrder.order.buyerId,id('buyer_a'))
    assert.equal((await app`select stock from products where id=${id('product_a')}`)[0].stock,19)
  })
  await check('R2 numeric compatibility: real checkout accepts a ten-digit line amount',async()=>{
    await app`insert into products(id,slug,shop_id,title,category,price_cents,variants,status)
      values(${id('large_variant')},${id('large-variant')},${id('shop_a')},'Synthetic large amount','isolated-test',100,${app.json({name:'Size',options:[{label:'Large',priceCents:20000000}]})},'published')`
    const reply=await call('POST','/api/orders',buyerA,{...orderBody,items:[{productId:id('large_variant'),quantity:50,variant:'Large'}]})
    assert.equal(reply.status,201,JSON.stringify(reply.payload).slice(0,300))
    assert.equal(reply.payload.data.order.itemsCents,1000000000)
    const [line]=await app`select line_cents from order_items where order_id=${reply.payload.data.order.id}`
    assert.equal(line.line_cents,1000000000)
  })
  if(buyerOrder) {
    await check('Another buyer cannot claim an order by matching its contact email',async()=>{
      assert.equal((await call('GET','/api/orders/'+buyerOrder.order.id,buyerB)).status,403)
      assert.equal((await call('GET','/api/orders/'+buyerOrder.order.id,buyerA)).status,200)
      const list=await call('GET','/api/orders',buyerB)
      assert.equal(list.status,200);assert(!list.payload.data.some((o:any)=>o.id===buyerOrder.order.id))
    })
    await check('Seller order access stays scoped to its own shop',async()=>{
      const a=await call('GET','/api/seller/orders',tokens.get(id('seller_a')))
      const b=await call('GET','/api/seller/orders',tokens.get(id('seller_b')))
      assert.equal(a.status,200);assert.equal(b.status,200)
      assert(a.payload.data.every((v:any)=>v.shopId===id('shop_a')))
      assert(b.payload.data.every((v:any)=>v.shopId===id('shop_b')))
      const own=buyerOrder.order.vendorOrders.find((v:any)=>v.shopId===id('shop_a'))
      assert.equal((await call('PATCH','/api/seller/orders/'+own.id,tokens.get(id('seller_b')),{status:'shipped',carrier:'USPS',tracking:'synthetic'})).status,404)
    })
    await check('Staff order permissions remain enforced against real data',async()=>{
      assert.equal((await call('GET','/api/orders/'+buyerOrder.order.id,tokens.get(id('moderator')))).status,403)
      assert.equal((await call('GET','/api/orders/'+buyerOrder.order.id,tokens.get(id('support')))).status,200)
      assert.equal((await call('GET','/api/orders/'+buyerOrder.order.id,tokens.get(id('super_admin')))).status,200)
    })
  }
  await check('Guest message submission cannot retrieve an email-matched history',async()=>{
    const body={shopId:id('shop_a'),productId:id('product_a'),email:identities[1]!.email,body:'First synthetic question'}
    const a=await call('POST','/api/messages',undefined,body),b=await call('POST','/api/messages',undefined,{...body,body:'Second synthetic question'})
    assert.equal(a.status,201);assert.equal(b.status,201);assert.notEqual(a.payload.data.id,b.payload.data.id)
    assert.equal(b.payload.data.messages.length,1);assert.equal(b.payload.data.messages[0].body,'Second synthetic question')
    const list=await call('GET','/api/messages/threads',buyerB);assert.equal(list.status,200);assert.equal(list.payload.data.length,0)
  })
  await check('Concurrent real inventory transactions cannot oversell',async()=>{
    const work=()=>apiSql.begin(tx=>adjustStock(tx,[{productId:id('inventory'),title:'Inventory fixture',quantity:4}],-1))
    const settled=await Promise.allSettled([work(),work()])
    assert.equal(settled.filter(r=>r.status==='fulfilled').length,1)
    assert.equal((await app`select stock from products where id=${id('inventory')}`)[0].stock,1)
  })
  env.paymentSafetyEnabled=true;env.stripeSecretKey='sk_test_database_fixture';env.stripeWebhookSecret='whsec_database_fixture'
  env.stripeTestPublishableKey='pk_test_database_fixture';env.stripeTestAccountId='acct_databasefixture'
  const {stripeTestCredentialDigest}=await import('../src/lib/stripe-test-config');env.stripeTestCredentialDigest=stripeTestCredentialDigest(env)
  async function financialFixture(label:string,status='requires_payment',vendorStatus='awaiting_shipment') {
    const orderId=id('order_'+label),vendorId=id('vo_'+label),intent='pi_'+label+'_'+suffix
    await app.begin(async tx=>{
      await tx`insert into orders(id,email,access_key,contact,items_cents,shipping_cents,tax_cents,total_cents,payment)
        values(${orderId},'synthetic@example.test',${randomBytes(16).toString('hex')},${app.json({fullName:'Synthetic financial fixture'})},1000,100,60,1160,
        ${app.json({provider:'stripe',status,intentId:intent,...(status==='paid'?{chargeId:'ch_'+label+'_'+suffix}:{})})})`
      await tx`insert into vendor_orders(id,order_id,shop_id,items,delivery,processing_days,subtotal_cents,shipping_cents,tax_cents,platform_fee_cents,payout_cents,status,history)
        values(${vendorId},${orderId},${id('shop_a')},${app.json([{productId:id('product_a'),title:'Synthetic Product',quantity:1,unitCents:1000,lineCents:1000}])},'ship',
        ${app.json([1,2])},1000,100,60,50,1050,${vendorStatus},${app.json([])})`
    })
    return{orderId,vendorId,intent}
  }
  const notify=async()=>{}
  const webhook=createStripeWebhookProcessor(paymentStore,verifyStripeSignature,notify,()=>Date.now(),(async()=>{throw new Error('Unexpected provider request')}) as any)
  async function delivery(f:any,type:string,eventId:string) {
    const raw=JSON.stringify({id:eventId,type,livemode:false,data:{object:{id:f.intent,amount:1160,amount_received:1160,currency:'usd',
      latest_charge:'ch_'+f.label+'_'+suffix,status:type.endsWith('succeeded')?'succeeded':type.endsWith('canceled')?'canceled':'requires_payment_method',
      metadata:{order_id:f.orderId}}}})
    const t=String(Math.floor(Date.now()/1000)),key=await crypto.subtle.importKey('raw',new TextEncoder().encode(env.stripeWebhookSecret),{name:'HMAC',hash:'SHA-256'},false,['sign'])
    const signature=Buffer.from(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(t+'.'+raw))).toString('hex')
    return webhook(raw,'t='+t+',v1='+signature)
  }
  await check('Signed concurrent webhook deliveries commit one receipt and payment effect',async()=>{
    const f={...await financialFixture('webhook'),label:'webhook'}
    const event='evt_pg_'+suffix
    await Promise.all(Array.from({length:8},()=>delivery(f,'payment_intent.succeeded',event)))
    assert.equal((await app`select event_id from stripe_webhook_events where event_id=${event}`).length,1)
    assert.equal((await app`select payment->>'status' as status from orders where id=${f.orderId}`)[0].status,'paid')
    assert.equal((await app`select id from audit_log where action=${'Order '+f.orderId+' paid'}`).length,1)
  })
  await check('Out-of-order failure/cancellation/success preserves inventory and reconciliation holds',async()=>{
    const f={...await financialFixture('cancel'),label:'cancel'}
    const before=(await app`select stock from products where id=${id('product_a')}`)[0].stock
    await delivery(f,'payment_intent.payment_failed','evt_fail_'+suffix)
    assert.equal((await app`select stock from products where id=${id('product_a')}`)[0].stock,before)
    await Promise.all([delivery(f,'payment_intent.canceled','evt_cancel_'+suffix),delivery(f,'payment_intent.canceled','evt_cancel_'+suffix)])
    assert.equal((await app`select stock from products where id=${id('product_a')}`)[0].stock,before+1)
    await delivery(f,'payment_intent.succeeded','evt_late_'+suffix)
    const [r]=await app`select payment from orders where id=${f.orderId}`
    assert.equal(r.payment.status,'failed');assert.equal(r.payment.reconciliationRequired,true)
  })
  await check('Concurrent refund reservation records one refund and releases pending state atomically',async()=>{
    const f=await financialFixture('refund','paid')
    let calls=0
    const refunds=createRefundService(paymentStore,(async(_path:any,params:any)=>{calls++;await Bun.sleep(30);return{id:'re_pg_'+suffix,status:'succeeded',amount:params.amount,metadata:{refund_key:params.metadata.refund_key}}}) as any)
    const request={orderId:f.orderId,vendorOrderId:f.vendorId,kind:'admin' as const,amountCents:1160,reason:'Synthetic refund',actor:'isolated-test'}
    const settled=await Promise.allSettled([refunds.refund(request),refunds.refund(request)])
    assert.equal(settled.filter(r=>r.status==='fulfilled').length,1);assert.equal(calls,1)
    assert.equal((await app`select id from refunds where vendor_order_id=${f.vendorId}`).length,1)
    assert.equal((await app`select status from vendor_orders where id=${f.vendorId}`)[0].status,'refunded')
    assert.equal((await app`select payment from orders where id=${f.orderId}`)[0].payment.pendingRefund,undefined)
  })
  await check('Persistent transfer operation uniqueness prevents duplicate mock provider sends',async()=>{
    const f=await financialFixture('transfer','paid','delivered')
    let posts=0
    const service=createSellerTransferService(paymentStore,(async(_path:any,params:any,method:any)=>{
      assert.equal(method,'POST');posts++
      return{id:'tr_pg_'+suffix,object:'transfer',amount:params.amount,currency:params.currency,destination:params.destination,
        source_transaction:params.source_transaction,transfer_group:params.transfer_group,metadata:params.metadata,livemode:false,reversed:false,amount_reversed:0}
    }) as any)
    const queue=()=>paymentStore.transaction(async tx=>{const o=await tx.lockOrder(f.orderId),v=await tx.lockVendorOrder(f.vendorId);await service.enqueue(tx,v,o.payment)})
    await Promise.all(Array.from({length:6},queue))
    assert.equal((await app`select vendor_order_id from seller_transfer_operations where vendor_order_id=${f.vendorId}`).length,1)
    await Promise.all(Array.from({length:6},()=>service.process(f.vendorId)))
    assert.equal(posts,1)
    assert.equal((await app`select state from seller_transfer_operations where vendor_order_id=${f.vendorId}`)[0].state,'succeeded')
  })
  await check('Refunds cannot race an existing durable seller transfer operation',async()=>{
    const f=await financialFixture('coordination','paid','delivered')
    const transfer=createSellerTransferService(paymentStore,(async()=>{throw new Error('No provider send expected')}) as any)
    await paymentStore.transaction(async tx=>{const o=await tx.lockOrder(f.orderId),v=await tx.lockVendorOrder(f.vendorId);await transfer.enqueue(tx,v,o.payment)})
    const refunds=createRefundService(paymentStore,(async()=>{throw new Error('No provider call expected')}) as any)
    await assert.rejects(()=>refunds.refund({orderId:f.orderId,vendorOrderId:f.vendorId,kind:'admin',amountCents:100,reason:'Synthetic race',actor:'test'}),(e:any)=>e.code==='REFUND_REQUIRES_RECONCILIATION')
  })
  // ---------------- Migrations 0005-0007: R2-derived integrity on main's architecture (issue #3) ----------------
  async function constraintViolation(fn:()=>Promise<unknown>,message?:RegExp) {
    try {await fn()} catch(e:any) {assert.equal(e.errno,'23514',redact(e.message));if(message)assert.match(String(e.message),message);return}
    throw new Error('Expected PostgreSQL check_violation (23514)')
  }
  const vendorOrdersOf=async(orderId:string)=>[...await app`select id,status,subtotal_cents,items from vendor_orders where order_id=${orderId} order by id`]
  if(buyerOrder) {
    await check('0006: real checkout derives order_items that match each vendor order',async()=>{
      for(const vo of await vendorOrdersOf(buyerOrder.order.id)){
        const lines=await app`select line_no,product_id,quantity,unit_cents,line_cents from order_items where vendor_order_id=${vo.id} order by line_no`
        assert.equal(lines.length,vo.items.length)
        assert.equal(lines.reduce((a:number,l:any)=>a+l.line_cents,0),vo.subtotal_cents)
        lines.forEach((l:any,i:number)=>{assert.equal(l.product_id,vo.items[i].productId);assert.equal(l.line_cents,vo.items[i].lineCents);assert.equal(l.unit_cents*l.quantity,l.line_cents)})
      }
    })
    await check('0005: real checkout records an initial status row per vendor order',async()=>{
      for(const vo of await vendorOrdersOf(buyerOrder.order.id)){
        const rows=await app`select from_status,to_status,actor,actor_type from order_status_history where vendor_order_id=${vo.id} order by id`
        assert.deepEqual([...rows].map((r:any)=>({...r})),[{from_status:null,to_status:vo.status,actor:'unattributed',actor_type:'unattributed'}])
      }
    })
    await check('0005: seller shipping through the real API appends history; the database refuses invalid transitions',async()=>{
      const own=buyerOrder.order.vendorOrders.find((v:any)=>v.shopId===id('shop_a'))
      const reply=await call('PATCH','/api/seller/orders/'+own.id,tokens.get(id('seller_a')),{status:'shipped',carrier:'USPS',tracking:'synthetic-track'})
      assert.equal(reply.status,200,JSON.stringify(reply.payload).slice(0,300))
      const [last]=await app`select from_status,to_status,carrier,tracking from order_status_history where vendor_order_id=${own.id} order by id desc limit 1`
      assert.deepEqual({...last},{from_status:'awaiting_shipment',to_status:'shipped',carrier:'USPS',tracking:'synthetic-track'})
      await constraintViolation(()=>app`update vendor_orders set status='awaiting_shipment' where id=${own.id}`,/VBX_INVALID_TRANSITION/)
      await constraintViolation(()=>app`update vendor_orders set status='ready_for_pickup' where id=${own.id}`)
      await constraintViolation(()=>app`update vendor_orders set status='lost' where id=${own.id}`)
      assert.equal((await app`select status from vendor_orders where id=${own.id}`)[0].status,'shipped')
    })
    await check('0005: transaction-local actor settings are recorded; unknown actor types are refused',async()=>{
      const own=buyerOrder.order.vendorOrders.find((v:any)=>v.shopId===id('shop_a'))
      await app.begin(async tx=>{
        await tx`select set_config('vbx.actor',${id('seller_a')+'@example.test'},true),set_config('vbx.actor_type','seller',true),set_config('vbx.reason','Delivered by courier',true)`
        await tx`update vendor_orders set status='delivered' where id=${own.id}`
      })
      const [last]=await app`select from_status,to_status,actor,actor_type,reason from order_status_history where vendor_order_id=${own.id} order by id desc limit 1`
      assert.deepEqual({...last},{from_status:'shipped',to_status:'delivered',actor:id('seller_a')+'@example.test',actor_type:'seller',reason:'Delivered by courier'})
      const other=buyerOrder.order.vendorOrders.find((v:any)=>v.shopId===id('shop_b'))
      await constraintViolation(()=>app.begin(async tx=>{
        await tx`select set_config('vbx.actor','someone',true),set_config('vbx.actor_type','robot',true)`
        await tx`update vendor_orders set status='shipped',carrier='USPS',tracking='t' where id=${other.id}`
      }))
      assert.equal((await app`select status from vendor_orders where id=${other.id}`)[0].status,'awaiting_shipment')
    })
  }
  await check('0005: payment cancellation and refunds are recorded in status history',async()=>{
    for(const [label,status] of [['cancel','cancelled'],['refund','refunded']] as const){
      const rows=await app`select from_status,to_status from order_status_history where vendor_order_id=${id('vo_'+label)} order by id`
      assert.deepEqual([...rows].map((r:any)=>({...r})),[{from_status:null,to_status:'awaiting_shipment'},{from_status:'awaiting_shipment',to_status:status}])
    }
  })
  await check('0007: the database caps refunds and rejects refunds for the wrong order',async()=>{
    const f=await financialFixture('cap','paid')
    const refund=(amount:number,orderId=f.orderId)=>app`insert into refunds(id,order_id,vendor_order_id,amount_cents,reason,actor)
      values(${'rfd_'+randomBytes(6).toString('hex')},${orderId},${f.vendorId},${amount},'Synthetic cap','isolated-test')`
    await refund(1000)
    await constraintViolation(()=>refund(161),/VBX_REFUND_EXCEEDS_TOTAL/)
    await constraintViolation(()=>refund(0))
    await constraintViolation(()=>refund(10,id('order_refund')),/VBX_REFUND_ORDER_MISMATCH/)
    await refund(160)
    assert.equal((await app`select coalesce(sum(amount_cents),0)::int as total from refunds where vendor_order_id=${f.vendorId}`)[0].total,1160)
  })
  await check('0007: concurrent direct refunds serialize on the vendor order and never exceed the total',async()=>{
    const f=await financialFixture('caprace','paid')
    const attempt=()=>app.begin(async tx=>{await tx`insert into refunds(id,order_id,vendor_order_id,amount_cents,reason,actor)
      values(${'rfd_'+randomBytes(6).toString('hex')},${f.orderId},${f.vendorId},700,'Synthetic race','isolated-test')`;await Bun.sleep(50)})
    const settled=await Promise.allSettled([attempt(),attempt()])
    assert.equal(settled.filter(r=>r.status==='fulfilled').length,1)
    const failure=settled.find(r=>r.status==='rejected') as PromiseRejectedResult
    assert.equal(failure.reason?.errno,'23514');assert.match(String(failure.reason?.message),/VBX_REFUND_EXCEEDS_TOTAL/)
  })
  await check('0006-0007: inconsistent orders, items and payment shapes are refused',async()=>{
    const order=(suffixId:string,extra:{total?:number,payment?:unknown}={})=>({id:id('bad_'+suffixId),total:extra.total??1160,
      payment:extra.payment??{provider:'stripe',status:'requires_payment',intentId:'pi_bad_'+suffixId}})
    const insertOrder=(tx:any,o:any)=>tx`insert into orders(id,email,access_key,contact,items_cents,shipping_cents,tax_cents,total_cents,payment)
      values(${o.id},'synthetic@example.test',${randomBytes(16).toString('hex')},${app.json({fullName:'Synthetic'})},1000,100,60,${o.total},${app.json(o.payment)})`
    const insertVendor=(tx:any,orderId:string,v:{items?:unknown,subtotal?:number,payout?:number}={})=>tx`insert into vendor_orders(id,order_id,shop_id,items,delivery,processing_days,
      subtotal_cents,shipping_cents,tax_cents,platform_fee_cents,payout_cents,status,history)
      values(${orderId+'-1'},${orderId},${id('shop_a')},${app.json(v.items??[{productId:id('product_a'),title:'Synthetic',quantity:1,unitCents:1000,lineCents:1000}])},'ship',
      ${app.json([1,2])},${v.subtotal??1000},100,60,50,${v.payout??1050},'awaiting_shipment',${app.json([])})`
    await constraintViolation(()=>app.begin(async tx=>insertOrder(tx,order('total',{total:999}))))
    await constraintViolation(()=>app.begin(async tx=>insertOrder(tx,order('payment',{payment:{provider:'stripe',status:'bogus'}}))))
    await constraintViolation(()=>app.begin(async tx=>{const o=order('payout');await insertOrder(tx,o);await insertVendor(tx,o.id,{payout:1110})}))
    await constraintViolation(()=>app.begin(async tx=>{const o=order('lines');await insertOrder(tx,o);
      await insertVendor(tx,o.id,{items:[{productId:id('product_a'),title:'Synthetic',quantity:2,unitCents:1000,lineCents:2000}]})}),/VBX_SUBTOTAL_MISMATCH/)
    await constraintViolation(()=>app.begin(async tx=>{const o=order('shop');await insertOrder(tx,o);
      await insertVendor(tx,o.id,{items:[{productId:id('product_b'),title:'Other shop',quantity:1,unitCents:1000,lineCents:1000}]})}),/VBX_INVALID_ITEMS/)
    await constraintViolation(()=>app.begin(async tx=>{const o=order('incomplete');await insertOrder(tx,o);
      await insertVendor(tx,o.id,{items:[{productId:id('product_a'),title:'No prices',quantity:1}]})}),/VBX_INVALID_ITEMS/)
    await constraintViolation(()=>app.begin(async tx=>{const o=order('totals');await insertOrder(tx,o);
      await insertVendor(tx,o.id,{subtotal:1000});await tx`insert into vendor_orders(id,order_id,shop_id,items,delivery,processing_days,
        subtotal_cents,shipping_cents,tax_cents,platform_fee_cents,payout_cents,status,history)
        values(${o.id+'-2'},${o.id},${id('shop_b')},${app.json([{productId:id('product_b'),title:'Second shop',quantity:1,unitCents:1000,lineCents:1000}])},'ship',
        ${app.json([1,2])},1000,0,0,50,950,'awaiting_shipment',${app.json([])})`}),/VBX_ORDER_TOTAL_MISMATCH/)
    assert.equal((await app`select id from orders where id ~ ${'^bad_[a-z]+_'+suffix+'$'}`).length,0)
  })
  await check('0014: after the real API tests, audit_log holds no full email address (staff, seller and buyer actions)',async()=>{
    const owner=rawClient(c.adminUser,c.adminPassword,c.database), full="[A-Za-z0-9._%+-]@[A-Za-z0-9][A-Za-z0-9-]*[.][A-Za-z0-9]"
    const [n]=await owner`select count(*)::int as n from voxbazaar.audit_log where actor ~ ${full} or action ~ ${full}`
    assert.equal(n.n,0,'full address left in audit_log')
    const [a]=await owner`select count(*)::int as masked_actors from voxbazaar.audit_log where actor like '%***@%'`
    assert.ok(a.masked_actors>0,'expected staff/seller actions with masked actors')
  })
  await check('0005-0007: trigger functions are owned by vb_owner, pin search_path, and are not executable by PUBLIC or vb_app',async()=>{
    const rows=await target`select p.proname,pg_get_userbyid(p.proowner) as owner,p.prosecdef as definer,p.proconfig as config,
      has_function_privilege('vb_app',p.oid,'EXECUTE') as app_exec,
      exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE') as public_exec
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='voxbazaar' order by p.proname`
    // 0008-0013 add the auth, mail and Connect functions (some executable by vb_app by design). Every voxbazaar function is
    // owned by vb_owner and none is executable by PUBLIC (validation S18); the 0005-0007 trigger functions are checked in full.
    for(const r of rows){assert.equal(r.owner,'vb_owner',r.proname);assert.equal(r.public_exec,false,r.proname)}
    const triggers=['derive_order_items','orders_check_totals','refunds_check_cap','validate_existing_financials','vendor_orders_check_transition','vendor_orders_derive_items','vendor_orders_record_status']
    assert.deepEqual([...rows].map((r:any)=>r.proname).filter(n=>triggers.includes(n)),triggers)
    for(const r of rows.filter((x:any)=>triggers.includes(x.proname))){
      assert.equal(r.owner,'vb_owner');assert.equal(r.app_exec,false,r.proname);assert.equal(r.public_exec,false,r.proname)
      assert.deepEqual(r.config,['search_path=pg_catalog, voxbazaar, pg_temp'],r.proname)
      assert.equal(r.definer,!['vendor_orders_check_transition','validate_existing_financials'].includes(r.proname),r.proname)
    }
  })
  if (pg17) await pg17CompatibilityChecks({admin,owner:target,app,migrator,database:c.database,shadowPassword:c.shadowPassword,migrations:baseMigrations,check,
    connect(role,database=c.database) {
      if(role==='admin')return rawClient(c.adminUser,c.adminPassword,database)
      if(role==='shadow')return rawClient('vb_pg17_shadow',c.shadowPassword,database)
      const client=createDatabaseClient(loadDatabaseConfig({NODE_ENV:'test',DATABASE_SCHEMA:'voxbazaar',DATABASE_SSL_MODE:'disable',
        DATABASE_URL:uri('vb_app',c.appPassword,database),MIGRATION_DATABASE_URL:uri('vb_migrator',c.migratorPassword,database)},role))
      pools.push(client);return client
    },
    async verifyCluster() {
      const [r]=await admin`select (select system_identifier::text from pg_control_system()) as id,current_setting('data_directory') as data,
        current_setting('server_version_num')::int as major,inet_server_port() as port`
      assert.equal(r.id,c.systemIdentifier);assert.equal(normalized(r.data),normalized(c.data));assert(r.major>=170000&&r.major<180000);assert.equal(r.port,55432)
    }
  })
  await check('No external fetch/Stripe API was invoked',async()=>assert.equal(externalCalls,0))

}
async function tlsChecks() {
  const ca=join(c.root,'test-ca.crt'),key=join(c.root,'server.key'),cert=join(c.root,'server.crt')
  const reqConfig=join(c.root,'openssl-test.cnf'),ext=join(c.root,'server.ext')
  writeFileSync(reqConfig,'[req]\ndistinguished_name=dn\n[dn]\n',{mode:0o600})
  writeFileSync(ext,'subjectAltName=IP:::1,DNS:localhost\nextendedKeyUsage=serverAuth\n',{mode:0o600})
  const openssl=(args:string[])=>{const r=spawnSync(c.openssl,args,{stdio:'ignore'});if(r.status!==0)throw new Error('Local TLS fixture generation failed')}
  if(!await check('Generate disposable TLS fixtures without changing the OS trust store',async()=>{
    openssl(['req','-x509','-newkey','rsa:2048','-nodes','-keyout',join(c.root,'test-ca.key'),'-out',ca,'-days','1','-subj','/CN=VoxBazaar Disposable Test CA','-config',reqConfig,'-addext','basicConstraints=critical,CA:TRUE'])
    openssl(['req','-newkey','rsa:2048','-nodes','-keyout',key,'-out',join(c.root,'server.csr'),'-subj','/CN=localhost','-config',reqConfig])
    openssl(['x509','-req','-in',join(c.root,'server.csr'),'-CA',ca,'-CAkey',join(c.root,'test-ca.key'),'-CAcreateserial','-out',cert,'-days','1','-extfile',ext])
    await admin.unsafe('ALTER SYSTEM SET ssl_cert_file = '+literal(cert.replace(/\\/g,'/')))
    await admin.unsafe('ALTER SYSTEM SET ssl_key_file = '+literal(key.replace(/\\/g,'/')))
    await admin.unsafe("ALTER SYSTEM SET ssl = 'on'")
    await admin`select pg_reload_conf()`
    await Bun.sleep(300)
  }))return
  const directTls=(name:string,withCa=true)=>{
    const client=new SQL({hostname:'::1',port:c.port,username:'vb_app',password:c.appPassword,database:c.database,max:1,connectionTimeout:3,
      tls:{rejectUnauthorized:true,serverName:name,...(withCa?{ca:Bun.file(ca)}:{})}})
    pools.push(client);return client
  }
  await check('Positive TLS control validates the test CA and certificate identity',async()=>{
    const client=directTls('localhost')
    const [r]=await client`select ssl,version from pg_stat_ssl where pid=pg_backend_pid()`
    assert.equal(r.ssl,true);assert.match(r.version,/^TLS/)
  })
  await check('Application TLS/CA configuration works on the exact IPv6 disposable target',async()=>{
    const client=createDatabaseClient(loadDatabaseConfig({NODE_ENV:'test',DATABASE_URL:uri('vb_app',c.appPassword),
      DATABASE_SCHEMA:'voxbazaar',DATABASE_SSL_MODE:'verify-full',DATABASE_SSL_CA_FILE:ca}))
    pools.push(client)
    const [r]=await client`select ssl from pg_stat_ssl where pid=pg_backend_pid()`;assert.equal(r.ssl,true)
  })
  await check('TLS rejects an untrusted certificate chain',async()=>{
    const client=directTls('localhost',false)
    await assert.rejects(async()=>{await client`select 1`})
  })
  await check('TLS rejects a mismatched certificate identity',async()=>{
    const client=directTls('wrong-identity.example.test')
    await assert.rejects(async()=>{await client`select 1`})
  })
}
try {
  await main()
} catch(e:any) {
  results.push({name:'Integration harness prerequisite',status:'FAIL',detail:redact(e?.message||e),code:String(e?.code||'')})
  console.log('FAIL integration prerequisite '+redact(e?.message||e))
} finally {
  if(!recheck && !postflight && schemaReady)try{await tlsChecks()}catch(e:any){results.push({name:'TLS prerequisite',status:'FAIL',detail:redact(e?.message||e)})}
  else if(!recheck && !postflight) skip('TLS and later runtime checks','Migration/schema prerequisites did not complete.')
  await Promise.allSettled(pools.map(pool=>pool.close({timeout:3})))
  const report={environment:{postgres:pg17?'17.11':'16.15',host:'::1',port:c.port,pid:c.pid,database:c.database,systemIdentifier:c.systemIdentifier,
      dataDirectory:c.data,bootstrapSource:'apps/api/db/bootstrap/roles.sql',head:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim()},
    migrations:migrations.map(({id,name,sha256})=>({id,name,sha256})),results,
    totals:{pass:results.filter(r=>r.status==='PASS').length,fail:results.filter(r=>r.status==='FAIL').length,skip:results.filter(r=>r.status==='SKIP').length,risk:results.filter(r=>r.status==='RISK').length}}
  writeFileSync(join(c.root,postflight?'results-role-validation.json':recheck?'results-recheck.json':'results.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600})
  console.log('RESULTS '+JSON.stringify(report.totals))
  process.exitCode=report.totals.fail?1:0
}
