import { SQL } from 'bun'
import {loadMigrations,executeMigrations} from '../db/migration-plan'
import {migrationDriver} from '../db/migration-driver'
import {operatorStepsBetween0009And0010} from './helpers/auth-operator-steps'
import { readFileSync,writeFileSync,realpathSync } from 'node:fs'
import { resolve } from 'node:path'
async function main(){
  const c=JSON.parse(readFileSync(process.argv[2],'utf8')),u=new URL(c.adminUrl)
  if(u.hostname!=='127.0.0.1'||u.username!=='mvp_fixture_admin'||u.pathname!=='/postgres'||!c.data.includes('mvp-native-'))throw Error('UNSAFE_FIXTURE')
  const db=new SQL(c.adminUrl,{max:1})
  try{
    const [identity]=await db`select current_setting('data_directory') as directory,current_user,inet_server_port() as port`
    if(realpathSync(identity.directory)!==realpathSync(c.data)||Number(identity.port)!==c.pgPort||identity.current_user!=='mvp_fixture_admin')throw Error('FIXTURE_IDENTITY')
    if((await db`select 1 from pg_namespace where nspname='voxbazaar'`).length)throw Error('FIXTURE_NOT_EMPTY')
    await db.unsafe(readFileSync(new URL('../db/bootstrap/roles.sql',import.meta.url),'utf8'))
    await db.unsafe(readFileSync(new URL('../db/bootstrap/extensions.sql',import.meta.url),'utf8'))
    await db.unsafe('revoke temporary on database postgres from public')
    // vb_mailer (0009) gets the same synthetic credential handling as the other roles of this disposable fixture.
    if(u.password)await db.unsafe("alter role vb_mailer password '"+decodeURIComponent(u.password).replace(/'/g,"''")+"'")
    const migrator=new SQL(c.adminUrl.replace('mvp_fixture_admin@','vb_migrator@'),{max:1})
    const app=new SQL(c.adminUrl.replace('mvp_fixture_admin@','vb_app@'),{max:1}),mailer=new SQL(c.adminUrl.replace('mvp_fixture_admin@','vb_mailer@'),{max:1})
    // Migrations PR 0008-0013: staged apply. 0010 and 0011 refuse until a Super Admin has a second factor and a canary
    // reset mail was delivered, so the runner stops after 0009 (--to), the operator steps run, then 0010-0013 follow.
    try{
      const migrations=await loadMigrations();if(migrations.length!==16)throw Error('EXPECTED_SIXTEEN')
      await executeMigrations(migrationDriver(migrator),migrations,{to:'0009'})
      await operatorStepsBetween0009And0010({migrator,app,mailer})
      await executeMigrations(migrationDriver(migrator),migrations)
    }finally{await Promise.allSettled([migrator,app,mailer].map(x=>x.close()))}
    await db.unsafe('create table voxbazaar.mvp_gate_identity(run text primary key); create role mvp_observer login noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls; grant usage on schema voxbazaar to mvp_observer; grant select on voxbazaar.mvp_gate_identity to vb_app,mvp_observer; grant select on voxbazaar.products,voxbazaar.orders,voxbazaar.vendor_orders to mvp_observer')
    await db.begin(async db=>{
    await db`insert into voxbazaar.mvp_gate_identity values(${c.run})`
    const accounts:any={}
    for(const [name,role,staff] of [['buyerA','buyer',null],['buyerB','buyer',null],['sellerA','seller',null],['sellerB','seller',null],['sellerC','seller',null],['sellerSuspended','seller',null],['superAdmin','admin','super_admin'],['support','admin','support'],['moderator','admin','moderator']]){
      const id='mvp_'+name,email=name!.toLowerCase()+'@mvp.example.test',password='Mvp1-'+crypto.randomUUID()
      // 0008: Argon2id hashes only, and a seller has its shop_id from the start (the (shop_id, id) foreign key is deferred).
      await db`insert into voxbazaar.users(id,email,password_hash,full_name,role,staff_role,shop_id) values(${id},${email},${await Bun.password.hash(password,{algorithm:'argon2id'})},${'Synthetic '+name},${role},${staff},${role==='seller'?'shop_'+name:null})`
      accounts[name!]={id,email,password}
    }
    await db`insert into voxbazaar.categories(slug,name) values('test-goods','Synthetic Goods')`
    for(const name of ['sellerA','sellerB','sellerC','sellerSuspended']){
      const shop='shop_'+name,shipping={flatRateCents:300,freeOverCents:null,pickup:true,processingDays:[2,4]}
      await db`insert into voxbazaar.shops(id,slug,owner_id,name,city,state,status,shipping) values(${shop},${shop.toLowerCase()},${accounts[name].id},${'Synthetic '+name},'Richmond','VA',${name==='sellerSuspended'?'suspended':'approved'},${db.json(shipping)})`
      await db`update voxbazaar.users set shop_id=${shop} where id=${accounts[name].id}`
      await db`insert into voxbazaar.verifications(shop_id,status) values(${shop},'verified')`
      await db`insert into voxbazaar.payout_accounts(shop_id) values(${shop})`
      await db`insert into voxbazaar.products(id,slug,shop_id,title,category,price_cents,stock,status) values(${'product_'+name},${'product_'+name.toLowerCase()},${shop},${'Synthetic '+name},'test-goods',1200,30,'published')`
    }
    await db`insert into voxbazaar.products(id,slug,shop_id,title,category,price_cents,stock,status) values('product_last','last-available','shop_sellerA','Synthetic final item','test-goods',1500,1,'published')`
    // A structurally valid synthetic image URL; this HTTP-only gate never retrieves media.
    await db`update voxbazaar.products set images=${db.json(['http://127.0.0.1:1/synthetic-fixture.jpg'])}`
    if(c.phase2){
      // Synthetic uncertain payment for read-only admin presentation; no intent or provider request exists.
      await db`insert into voxbazaar.orders(id,email,access_key,contact,address,items_cents,shipping_cents,tax_cents,total_cents,payment) values('MVP-REVIEW','review@mvp.example.test',${crypto.randomUUID()},${db.json({fullName:'Synthetic Review Case'})},${db.json({state:'VA',zip:'23219'})},100,0,0,100,${db.json({provider:'stripe',status:'failed',reconciliationRequired:true})})`
      await db`insert into voxbazaar.vendor_orders(id,order_id,shop_id,items,delivery,processing_days,subtotal_cents,shipping_cents,tax_cents,platform_fee_cents,payout_cents,status) values('MVP-REVIEW-1','MVP-REVIEW','shop_sellerA',${db.json([{productId:'product_sellerA',title:'Synthetic review item',quantity:1,unitCents:100,lineCents:100}])},'ship',${db.json([2,4])},100,0,0,5,95,'awaiting_shipment')`
    }
    writeFileSync(c.accountsFile,JSON.stringify(accounts),{mode:0o600})
    }); console.log(JSON.stringify({event:'mvp_fixture',status:'PASS',schema:'real migrations 0001-0016 via restricted vb_migrator (staged at 0009 with operator steps)',migrationsExecuted:'disposable local only'}))
  }finally{await db.close()}
}
main().catch(e=>{console.error('MVP_FIXTURE_FAILED: '+e.message);process.exitCode=1})
