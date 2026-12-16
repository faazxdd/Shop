import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import EmbeddedPostgres from 'embedded-postgres';
async function applyTestMigrations(db) {
 for (const dir of ['tests/fixtures/migrations','supabase/migrations']) {
  let files=(await readdir(dir)).sort();
  // This PostgreSQL fixture models storefront V8, not the separate FZ POS
  // foundation draft. POS migrations need a dedicated POS schema fixture.
  if (dir==='supabase/migrations') files=files.filter(file=>!/_pos_/.test(file));
  for (const file of files) {
   await db.query(await readFile(`${dir}/${file}`,'utf8'));
  }
 }
}

test('PostgreSQL 17 concurrent orders never oversell or redeem a coupon twice',{timeout:60000},async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'fz-pg-'));
 const logs=[];
 const pg=new EmbeddedPostgres({databaseDir:dir,user:'postgres',password:randomUUID(),port:55439,persistent:false,autoRehydrateSymlinks:true,postgresFlags:['-h','127.0.0.1','-c','unix_socket_directories='],onLog:message=>logs.push(message)});
 const clients=[];
 let started=false;
 try{
 await pg.initialise();
 try{await pg.start();started=true}catch(cause){throw new Error('PostgreSQL failed to start: '+logs.join(''),{cause})}
 const admin=pg.getPgClient();await admin.connect();clients.push(admin);
 await admin.query(await readFile('tests/fixtures/production-schema.sql','utf8'));
 await applyTestMigrations(admin);
 await admin.query(`insert into business_settings(id)values(1);insert into products(id,name,selling_price,quantity,status)values('10000000-0000-0000-0000-000000000001','Last phone',100,1,'published'),('10000000-0000-0000-0000-000000000002','Other phone',100,10,'published');insert into coupons(code,kind,value,max_uses)values('ONCE','fixed',5,1);`);
 const userId=randomUUID();
 await admin.query('insert into auth.users(id) values($1)',[userId]);
 await admin.query("insert into profiles(id,role) values($1,'customer')",[userId]);
 for(let i=0;i<8;i++){
  const c=pg.getPgClient();await c.connect();clients.push(c);
  await c.query('set role authenticated');
  await c.query("select set_config('request.jwt.claim.sub',$1,false)",[userId]);
 }
 const call=(c,id,key,coupon=null)=>c.query(`select checkout_v8('Test Customer','+971501234567','Dubai',$1::jsonb,$2,$3) o`,[JSON.stringify([{product_id:id,quantity:1}]),key,coupon]);
 const results=await Promise.allSettled(clients.slice(1).map((c,i)=>call(c,'10000000-0000-0000-0000-000000000001','parallel-stock-'+i)));
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.ok(results.filter(r=>r.status==='rejected').every(r=>/Not enough stock/.test(r.reason.message)));
 const same=await Promise.all(clients.slice(1).map(c=>call(c,'10000000-0000-0000-0000-000000000002','same-idempotency-key')));
 assert.equal(new Set(same.map(r=>r.rows[0].o.order_id)).size,1);
 const coupon=await Promise.allSettled(clients.slice(1).map((c,i)=>call(c,'10000000-0000-0000-0000-000000000002','parallel-coupon-'+i,'ONCE')));
 assert.equal(coupon.filter(r=>r.status==='fulfilled').length,1);
 const row=(await admin.query(`select quantity,reserved_quantity from products where id='10000000-0000-0000-0000-000000000002'`)).rows[0];assert.equal(row.quantity,10);assert.equal(row.reserved_quantity,2);
 assert.equal((await admin.query("select uses from coupons where code='ONCE'")).rows[0].uses,1);
 }finally{await Promise.allSettled(clients.map(c=>c.end()));if(started)await pg.stop();else await rm(dir,{recursive:true,force:true})}
});
