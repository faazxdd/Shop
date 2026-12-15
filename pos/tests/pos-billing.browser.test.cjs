const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('@playwright/test');
const root=path.resolve(__dirname,'../..');
const mock=String.raw`
(function(){
 window.crypto.randomUUID=()=> 'test-idempotency-key';
 const db={calls:[],session:null,product:{id:'p1',name:'Test POS Item',sku:'T-001',barcode:'12345',selling_price:10.25,quantity:8,reserved_quantity:2,available_quantity:6},zeroProduct:{id:'p0',name:'Zero Stock Item',sku:'Z-000',barcode:'99999',selling_price:5,quantity:0,reserved_quantity:0,available_quantity:0}};
 function query(table){let filters=[],limit=null;const rows=()=>{let a=table==='profiles'?[{id:'admin-test',role:'customer'}]:table==='pos_staff'?[{user_id:'admin-test',staff_role:'cashier',active:true}]:table==='pos_register_sessions'?(db.session?[db.session]:[]):[];filters.forEach(([k,v])=>a=a.filter(x=>x[k]===v));if(limit!=null)a=a.slice(0,limit);return a;};return {select(){return this;},eq(k,v){filters.push([k,v]);return this;},order(){return this;},limit(n){limit=n;return this;},maybeSingle(){return Promise.resolve({data:rows()[0]||null,error:null});},then(ok,bad){return Promise.resolve({data:rows(),error:null}).then(ok,bad);}};}
 window.__db=db;
 window.__sb={auth:{getSession:async()=>({data:{session:{user:{id:'admin-test',email:'admin@test.invalid'}}},error:null}),signOut:async()=>({error:null}),signInWithPassword:async()=>({error:null})},from:query,rpc:async(name,args)=>{db.calls.push({name,args});if(name==='pos_get_settings')return {data:{vat_enabled:false,vat_rate:null,prices_include_vat:false,cashier_max_discount_percent:0,receipt_footer:'Test receipt footer'},error:null};if(name==='pos_admin_pin_authorize')return {data:{ok:true,admin_user_id:'admin-test'},error:null};if(name==='pos_hold_bill')return {data:{ok:true,held_bill_id:'held-1'},error:null};if(name==='pos_list_held_bills')return {data:[{id:'held-1',customer_name:null,cart:[{product_id:'p1',id:'p1',name:'Test POS Item',sku:'T-001',barcode:'12345',price:10.25,available:6,quantity:1}],created_at:new Date().toISOString()}],error:null};if(name==='pos_resume_held_bill')return {data:{ok:true,held_bill_id:'held-1',cart:[{product_id:'p1',id:'p1',name:'Test POS Item',sku:'T-001',barcode:'12345',price:10.25,available:6,quantity:1}],discount_total:0,tender:{cash:0,card:0,other:0}},error:null};if(name==='pos_mark_held_bill_completed')return {data:{ok:true},error:null};if(name==='pos_open_register_session'){db.session={id:'session-1',cashier_id:'admin-test',opening_cash:100,opened_at:new Date().toISOString(),status:'open'};return {data:{session_id:'session-1',opening_cash:100,status:'open'},error:null};}if(name==='pos_search_products')return {data:args.p_query==='99999'?[db.zeroProduct]:[db.product],error:null};if(name==='pos_complete_sale')return {data:{sale_id:'sale-1',receipt_number:44,subtotal:10.25,discount_total:0,vat_total:0,grand_total:10.25,change_due:1.75,status:'completed',idempotent_replay:false},error:null};if(name==='pos_close_register_session'){db.session=null;return {data:{session_id:'session-1',status:'closed',expected_cash:110.25,counted_cash:110.25,cash_difference:0},error:null};}return {data:{},error:null};}};
})();`;
test('POS Billing opens shift, sells with split-safe RPC and prints item receipt',{timeout:120000},async()=>{
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  let html=fs.readFileSync(path.join(root,'pos/pos-billing.html'),'utf8');
  const base=fs.readFileSync(path.join(root,'pos/pos.css'),'utf8'),css=fs.readFileSync(path.join(root,'pos/pos-billing.css'),'utf8'),js=fs.readFileSync(path.join(root,'pos/pos-billing.js'),'utf8');
  html=html.replace('<link rel="stylesheet" href="pos.css">','<style>'+base+'</style>').replace('<link rel="stylesheet" href="pos-billing.css">','<style>'+css+'</style>');
  html=html.replace('<script src="../vendor/supabase-2.110.1.js"></script><script src="../supabase.js"></script><script src="staff-auth.js"></script><script src="pos-billing.js"></script>','<script>'+mock+'</script><script>const sb=window.__sb;</script><script>'+js+'</script>');
  await page.setContent(html,{waitUntil:'domcontentloaded'});
  assert.deepEqual(await page.locator('#nav button').allTextContents(),['POS Billing','Sales Return']);
  await page.locator('#pb-open-shift').waitFor();
  await page.locator('#pb-opening-cash').fill('100');
  await page.locator('#pb-open-shift').click();
  await page.locator('#pb-search').fill('99999');
  await page.locator('#pb-search').press('Enter');
  await page.locator('#pb-results .pb-stock-warning').waitFor();
  assert.equal(await page.locator('#pb-results [data-add]').count(),0);
  assert.equal(await page.locator('#pb-cart tbody').getByText('Cart is empty.').count(),1);
  await page.locator('#pb-search').fill('12345');
  await page.locator('#pb-search').press('Enter');
  await page.locator('#pb-cart tbody').getByText('Test POS Item',{exact:true}).waitFor();
  assert.equal(await page.locator('#pb-cart input[data-qty="p1"]').inputValue(),'1');
  await page.locator('#pb-cart [data-remove="p1"]').click();
  await page.locator('#pb-pin-value').fill('1234');await page.locator('#pb-pin-form button[type="submit"]').click();
  await page.locator('#pb-cart tbody').getByText('Cart is empty.').waitFor();
  await page.locator('#pb-search').fill('12345');await page.locator('#pb-search').press('Enter');
  await page.locator('#pb-hold').click();
  await page.locator('#pb-pin-value').fill('1234');await page.locator('#pb-pin-form button[type="submit"]').click();
  assert.equal((await page.evaluate(()=>window.__db.calls.find(x=>x.name==='pos_hold_bill').args.p_admin_pin)),'1234');
  await page.locator('#pb-held [data-resume="held-1"]').click();
  await page.locator('#pb-cart tbody').getByText('Test POS Item',{exact:true}).waitFor();
  await page.locator('#pb-cash').fill('12');
  await page.locator('#pb-checkout').click();
  await page.getByText('RECEIPT #44',{exact:true}).waitFor();
  await page.locator('#pb-receipt').getByText('Test POS Item × 1',{exact:true}).waitFor();
  const sale=await page.evaluate(()=>window.__db.calls.find(x=>x.name==='pos_complete_sale'));
  assert.equal(sale.args.p_register_session_id,'session-1');
  assert.equal(sale.args.p_idempotency_key,'held-held-1');
  const heldDone=await page.evaluate(()=>window.__db.calls.find(x=>x.name==='pos_mark_held_bill_completed'));
  assert.equal(heldDone.args.p_held_bill_id,'held-1');
  assert.equal(sale.args.p_items[0].quantity,1);
  assert.deepEqual(sale.args.p_payments,[{payment_method:'cash',amount:12}]);
  await page.locator('#pb-balance').getByText('AED 1.75',{exact:true}).waitFor();
  await page.locator('#pb-close-shift').click();
  await page.locator('#pb-counted-cash').fill('110.25');
  await page.locator('#pb-confirm-close').click();
  await page.getByText(/Shift closed/).waitFor();
 }finally{await browser.close();}
});
