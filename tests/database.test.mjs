import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
async function applyTestMigrations(db) {
 for (const dir of ['tests/fixtures/migrations','supabase/migrations']) {
  let files=(await readdir(dir)).sort();
  // This fixture represents the storefront production schema. The FZ POS
  // foundation is intentionally still a draft, so POS-only migrations that
  // depend on its tables must be covered by a dedicated POS schema fixture,
  // not executed against this storefront-only database.
  if (dir==='supabase/migrations') files=files.filter(f=>!/_pos_/.test(f));
  for (const f of files) {
   await db.exec(await readFile(`${dir}/${f}`,'utf8'));
  }
 }
}
test('schema upgrade, ownership, checkout, stock, coupons and audit', async () => {
 const db = new PGlite();
 try {
 await db.exec(await readFile('tests/fixtures/production-schema.sql','utf8'));
 await applyTestMigrations(db);
 await db.exec(`insert into auth.users values ('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002'),('00000000-0000-0000-0000-000000000003');
 insert into profiles(id,role) values ('00000000-0000-0000-0000-000000000001','admin'),('00000000-0000-0000-0000-000000000002','customer'),('00000000-0000-0000-0000-000000000003','customer');
 insert into business_settings(id,delivery_charge) values(1,10);
 insert into products(id,name,selling_price,purchase_price,quantity,status) values ('10000000-0000-0000-0000-000000000001','Phone',100,40,3,'published');
 insert into coupons(code,kind,value,max_uses) values('SAVE10','percent',10,1);`);
 const items=JSON.stringify([{product_id:'10000000-0000-0000-0000-000000000001',quantity:2}]);
 const checkout=()=>db.query(`select checkout_v8('Test Customer','+971501234567','Dubai',$1::jsonb,'test-key-123','SAVE10') r`,[items]);
 await db.exec(`set role anon`);
 assert.equal((await db.query('select * from public_products')).rows.length,1);
 const projection = (await db.query(`select relkind,relrowsecurity from pg_class where oid='public.public_products'::regclass`)).rows[0];
 assert.equal(projection.relkind, 'r');
 assert.equal(projection.relrowsecurity, true);
 assert.equal((await db.query(`select count(*)::int n from information_schema.columns where table_schema='public' and table_name='public_products' and column_name='purchase_price'`)).rows[0].n, 0);
 assert.equal((await db.query('select stock_status from public_products')).rows[0].stock_status, 'low_stock');
 await assert.rejects(db.query(`insert into public_products(id,name) values(gen_random_uuid(),'Injected')`), /permission|row-level security/i);
 await assert.rejects(db.query('select purchase_price from products'));
 await assert.rejects(db.query('select * from coupons'));
 await assert.rejects(checkout(),/permission denied/);
 await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false)`);
 const order=(await checkout()).rows[0].r; assert.equal(order.total,190);
 assert.equal((await checkout()).rows[0].r.order_id,order.order_id);
 await assert.rejects(db.query(`select checkout_v8('Test Customer','+971501234567','Dubai',$1::jsonb,'other-key-123',null)`,[items]),/Not enough stock/);
 await assert.rejects(db.query(`select quote_order($1::jsonb,'SAVE10')`,[JSON.stringify([{product_id:'10000000-0000-0000-0000-000000000001',quantity:1}])]),/Coupon/);
 await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false)`);
 assert.equal((await db.query('select * from orders')).rows.length,0);
 assert.equal((await db.query('select * from admin_order_costs')).rows.length,0);
 await assert.rejects(db.query(`update profiles set role='admin' where id=auth.uid()`),/Not authorized/);
 await assert.rejects(db.query(`select set_order_status($1,'confirmed')`,[order.order_id]),/Not authorized/);
 await db.exec(`select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false)`);
 await db.query(`select set_order_status($1,'confirmed')`,[order.order_id]);
 await db.query(`select set_order_status($1,'completed')`,[order.order_id]);
 assert.equal((await db.query('select quantity from products')).rows[0].quantity,1);
 await db.query('update products set purchase_price=90');
 assert.equal(Number((await db.query('select unit_cost from admin_order_costs')).rows[0].unit_cost),40);
 assert.ok((await db.query('select * from audit_logs')).rows.length>0);
 await assert.rejects(db.query('delete from audit_logs'));
 await db.query(`select admin_stock_move($1,'adjust',0,'Projection stock test')`,['10000000-0000-0000-0000-000000000001']);
 await db.exec(`reset role; set role anon`);
 assert.equal((await db.query('select stock_status from public_products where id=$1',['10000000-0000-0000-0000-000000000001'])).rows[0].stock_status,'out_of_stock');
 await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false)`);
 await db.query(`update products set status='draft' where id=$1`,['10000000-0000-0000-0000-000000000001']);
 await db.exec(`reset role; set role anon`);
 assert.equal((await db.query('select * from public_products where id=$1',['10000000-0000-0000-0000-000000000001'])).rows.length,0);
 await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false)`);
 await db.query(`update products set status='published' where id=$1`,['10000000-0000-0000-0000-000000000001']);
 await db.query(`insert into categories(id,name) values('20000000-0000-0000-0000-000000000001','Projection category')`);
 await db.query(`update products set category_id='20000000-0000-0000-0000-000000000001' where id=$1`,['10000000-0000-0000-0000-000000000001']);
 await db.query(`update categories set name='Renamed category' where id='20000000-0000-0000-0000-000000000001'`);
 await db.exec(`reset role; set role anon`);
 assert.equal((await db.query('select category_name from public_products where id=$1',['10000000-0000-0000-0000-000000000001'])).rows[0].category_name,'Renamed category');
 await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false)`);
 await assert.rejects(db.query(`select set_order_status($1,'cancelled')`,[order.order_id]),/already closed/);
 } finally { await db.close(); }
});

test('customer ownership, forged prices, discounts, legacy API and stock rollback',async()=>{
 const db=new PGlite();
 try{
 await db.exec(await readFile('tests/fixtures/production-schema.sql','utf8'));
 await applyTestMigrations(db);
 await db.exec(`insert into auth.users values ('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002'),('00000000-0000-0000-0000-000000000003');
 insert into profiles(id,role) values('00000000-0000-0000-0000-000000000001','admin'),('00000000-0000-0000-0000-000000000002','customer'),('00000000-0000-0000-0000-000000000003','customer');
 insert into business_settings(id,delivery_charge,free_delivery_above)values(1,15,150);
 set role authenticated;select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false)`);
 const product=(await db.query(`select * from admin_create_product($1::jsonb,5)`,[JSON.stringify({name:'Variant phone',selling_price:100,purchase_price:40,status:'published',variant_group:'phone',attributes:{Colour:'Black'},images:[]})])).rows[0];
 assert.equal(product.quantity,5);
 await assert.rejects(db.query('update products set quantity=10 where id=$1',[product.id]),/audited/);
 await assert.rejects(db.query(`select admin_create_product('{"name":"Bad product"}',-1)`),/Invalid quantity/);
 await db.exec(`reset role;insert into coupons(code,kind,value)values('FREE','fixed',1000);set role authenticated;select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false)`);
 const items=JSON.stringify([{product_id:product.id,quantity:2,unit_price:0,purchase_price:0}]);
 const quote=(await db.query('select quote_order($1::jsonb,null) q',[items])).rows[0].q;
 assert.equal(quote.total,200);assert.equal(quote.delivery_charge,0);
 await assert.rejects(db.query(`select checkout_v8('Customer','+971501234567','Dubai',$1::jsonb,'rollback-key','WRONG')`,[items]),/Coupon/);
 assert.equal((await db.query('select * from orders')).rows.length,0);
 const o=(await db.query(`select place_order('Customer','+971501234567','Dubai',$1::jsonb,'customer-order-key') o`,[items])).rows[0].o;
 assert.equal(o.total,200);assert.equal((await db.query('select * from orders')).rows.length,1);assert.equal((await db.query('select * from order_items')).rows.length,1);
 await assert.rejects(db.query(`select checkout_v8('Other Customer','+971501234567','Dubai',$1::jsonb,'customer-order-key',null)`,[items]),/Idempotency/);
 assert.equal((await db.query('select * from products')).rows.length,0);
 assert.equal((await db.query('select * from inventory_movements')).rows.length,0);
 assert.equal((await db.query('select * from audit_logs')).rows.length,0);
 await db.exec(`select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false)`);
 assert.equal((await db.query('select * from orders')).rows.length,0);assert.equal((await db.query('select * from order_items')).rows.length,0);
 await assert.rejects(db.query(`select checkout_v8('Customer','+971501234567','Dubai',$1::jsonb,'customer-order-key',null)`,[items]),/Idempotency/);
 await db.exec(`select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false)`);
 await db.query(`select set_order_status($1,'cancelled')`,[o.order_id]);
 const stock=(await db.query('select quantity,reserved_quantity from products where id=$1',[product.id])).rows[0];assert.equal(stock.quantity,5);assert.equal(stock.reserved_quantity,0);
 const free=(await db.query('select quote_order($1::jsonb,$2) q',[items,'FREE'])).rows[0].q;assert.equal(free.discount_total,200);assert.equal(free.total,15);
 await assert.rejects(db.query(`select quote_order($1::jsonb,null)`,[JSON.stringify([{product_id:product.id,quantity:0}])]),/Invalid quantity/);
 await assert.rejects(db.query(`select private.place_order('Customer','+971501234567','Dubai',$1::jsonb,'private-key')`,[items]),/permission/);
 }finally{await db.close()}
});


test('guest order verification rate limit counts successful requests', async () => {
 const db = new PGlite();
 try {
  await db.exec(await readFile('tests/fixtures/production-schema.sql','utf8'));
  await applyTestMigrations(db);
  const created = await db.query(`insert into orders(customer_name,customer_phone,delivery_address,total,idempotency_key)
   values('Rate Test','+971501234567','Dubai',100,'rate-test-key') returning order_number`);
  await db.query(`select set_config('request.headers',$1,false)`, [JSON.stringify({'cf-connecting-ip':'198.51.100.44'})]);
  const orderNumber = String(created.rows[0].order_number);
  const tracked = (await db.query('select track_orders($1::jsonb) result', [JSON.stringify([{n:orderNumber,p:'+971-50-123-4567'}])])).rows[0].result;
  assert.equal(tracked.length, 1);
  let row = (await db.query(`select attempts from order_tracking_attempts where client_key='198.51.100.44'`)).rows[0];
  assert.equal(row.attempts, 1);
  const limiterMigration = await readFile('supabase/migrations/20261204030009_make_guest_rate_limit_atomic.sql','utf8');
  assert.match(limiterMigration, /where a\.attempts \+ excluded\.attempts <= 60/i);
  for (let i=0; i<59; i++) await db.query('select private.rl_check_and_bump(0)');
  await assert.rejects(db.query('select private.rl_check_and_bump(0)'), /Too many requests/);
  const access = (await db.query(`select
   has_schema_privilege('anon','private','USAGE') anon_private_usage,
   has_function_privilege('anon','private.rl_check_and_bump(integer)','EXECUTE') anon_private_exec,
   has_function_privilege('authenticated','private.rl_check_and_bump(integer)','EXECUTE') auth_private_exec`)).rows[0];
  assert.equal(access.anon_private_usage, false);
  assert.equal(access.anon_private_exec, false);
  assert.equal(access.auth_private_exec, false);
  assert.equal((await db.query(`select has_function_privilege('anon','public.submit_review(bigint,text,uuid,integer,text,text[])','EXECUTE') ok`)).rows[0].ok, true);
  assert.equal((await db.query(`select has_function_privilege('authenticated','public.submit_review(bigint,text,uuid,integer,text,text[])','EXECUTE') ok`)).rows[0].ok, false);
  const denyPolicy = (await db.query(`select count(*)::int n from pg_policies
   where schemaname='public' and tablename='order_tracking_attempts'
   and policyname='order_tracking_attempts_deny_client_access'`)).rows[0].n;
  assert.equal(denyPolicy, 1);
 } finally {
  await db.close();
 }
});


test('checkout and quote enforce the server-side maximum of 10 units per product', async () => {
 const db = new PGlite();
 try {
  await db.exec(await readFile('tests/fixtures/production-schema.sql','utf8'));
  await applyTestMigrations(db);
  const userId='60000000-0000-0000-0000-000000000001';
  const productId='70000000-0000-0000-0000-000000000001';
  await db.exec(
    "insert into auth.users values ('"+userId+"');"+
    "insert into public.profiles(id,role) values ('"+userId+"','customer');"+
    "insert into public.business_settings(id,delivery_charge) values (1,0);"+
    "insert into public.products(id,name,selling_price,purchase_price,quantity,status) values ('"+productId+"','Quantity cap product',100,40,20,'published');"
  );
  const items11=JSON.stringify([{product_id:productId,quantity:11}]);
  const items10=JSON.stringify([{product_id:productId,quantity:10}]);
  await db.exec("set role authenticated; select set_config('request.jwt.claim.sub','"+userId+"',false)");
  await assert.rejects(
    db.query("select public.quote_order($1::jsonb,null)",[items11]),
    /Invalid quantity/
  );
  await assert.rejects(
    db.query("select public.checkout_v8('Test Customer','+971501234567','Dubai',$1::jsonb,'quantity-cap-11',null)",[items11]),
    /Maximum quantity per product is 10/
  );
  const quote=(await db.query("select public.quote_order($1::jsonb,null) result",[items10])).rows[0].result;
  assert.equal(Number(quote.subtotal),1000);
 } finally {
  await db.close();
 }
});

test('guest review photo uploads require a completed matching order and server-created Storage object', async () => {
 const db = new PGlite();
 try {
  await db.exec(await readFile('tests/fixtures/production-schema.sql','utf8'));
  await applyTestMigrations(db);
  const orderId='30000000-0000-0000-0000-000000000001';
  const productId='40000000-0000-0000-0000-000000000001';
  const photoId='50000000-0000-0000-0000-000000000001';
  const phone='+971501234567';
  const path=orderId+'/'+productId+'/'+photoId+'.jpg';
  const setup =
    "insert into public.products(id,name,selling_price,purchase_price,quantity,status) values ('"+productId+"','Review photo product',100,40,1,'published');"+
    "insert into public.orders(id,order_number,customer_name,customer_phone,status,total,idempotency_key) values ('"+orderId+"',1001,'Test Customer','"+phone+"','completed',100,'review-photo-order-1');"+
    "insert into public.order_items(order_id,product_id,product_name,unit_price,quantity,line_total) values ('"+orderId+"','"+productId+"','Review photo product',100,1,100);";
  await db.exec(setup);

  await db.exec("set role service_role; select set_config('request.headers','{}',false)");
  const a1=(await db.query("select public.authorize_review_photo_upload(1001,$1,$2) order_id",[phone,productId])).rows[0].order_id;
  const a2=(await db.query("select public.authorize_review_photo_upload(1001,$1,$2) order_id",[phone,productId])).rows[0].order_id;
  const a3=(await db.query("select public.authorize_review_photo_upload(1001,$1,$2) order_id",[phone,productId])).rows[0].order_id;
  const a4=(await db.query("select public.authorize_review_photo_upload(1001,$1,$2) order_id",[phone,productId])).rows[0].order_id;
  assert.deepEqual([a1,a2,a3,a4],[orderId,orderId,orderId,null]);

  await db.exec("set role anon");
  await assert.rejects(
    db.query("select public.authorize_review_photo_upload(1001,$1,$2)",[phone,productId]),
    /permission denied/i
  );
  await assert.rejects(
    db.query("insert into storage.objects(bucket_id,name,metadata) values('review-photos',$1,$2::jsonb)",[path,JSON.stringify({mimetype:'image/jpeg'})]),
    /row-level security|permission denied/i
  );

  await db.exec("reset role");
  await db.query("insert into storage.objects(bucket_id,name,metadata) values('review-photos',$1,$2::jsonb)",[path,JSON.stringify({mimetype:'image/jpeg'})]);
  await db.exec("set role anon; select set_config('request.headers','{}',false)");

  const invalid=(await db.query(
    "select public.submit_review(1001,$1,$2,5,'Good product',ARRAY[$3::text]) result",
    [phone,productId,'30000000-0000-0000-0000-000000000099/'+productId+'/'+photoId+'.jpg']
  )).rows[0].result;
  assert.deepEqual(invalid,{ok:false,error:'invalid_photo'});

  const valid=(await db.query(
    "select public.submit_review(1001,$1,$2,5,'Good product',ARRAY[$3::text]) result",
    [phone,productId,path]
  )).rows[0].result;
  assert.deepEqual(valid,{ok:true});

  await db.exec("reset role; set role authenticated");
  await assert.rejects(
    db.query("select public.authorize_review_photo_upload(1001,$1,$2)",[phone,productId]),
    /permission denied/i
  );
 } finally {
  await db.close();
 }
});
