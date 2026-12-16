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
 window.__sb={auth:{getSession:async()=>({data:{session:{user:{id:'admin-test',email:'admin@test.invalid'}}},error:null}),signOut:async()=>({error:null}),signInWithPassword:async()=>({error:null})},from:query,rpc:async(name,args)=>{db.calls.push({name,args});if(name==='pos_search_return_products')return {data:[{id:'p1',name:'Test POS Item',sku:'T-001',barcode:'12345',selling_price:10.25,purchase_price:5,quantity:8}],error:null};if(name==='pos_process_no_invoice_return')return {data:{ok:true,return_id:'return-no-invoice-1',return_receipt_number:502,original_receipt_number:null,product_name:'Test POS Item',barcode:'12345',returned_quantity:1,unit_price:10.25,refund_amount:10.25,refund_method:'cash',reason:'No invoice available',cashier_id:'cashier-1',approved_by:'admin-1',created_at:'2026-12-16T00:01:00Z',restocked:true},error:null};if(name==='pos_lookup_sale')return {data:{found:true,sale_id:'sale-1',receipt_number:44,created_at:'2026-12-15T10:00:00Z',status:'completed',grand_total:20,items:[{sale_item_id:'item-1',product_id:'p1',name:'Test POS Item',barcode:'12345',quantity:2,returned_quantity:0,unit_price:10,line_total:20}]},error:null};if(name==='pos_return_sale_item')return {data:{ok:true,return_id:'return-1',return_receipt_number:501,original_receipt_number:44,product_name:'Test POS Item',returned_quantity:1,refund_method:'cash',reason:'Customer changed mind',cashier_id:'cashier-1',approved_by:'admin-1',created_at:'2026-12-16T00:00:00Z',refund_amount:10,restocked:true},error:null};if(name==='pos_get_settings')return {data:{vat_enabled:false,vat_rate:null,prices_include_vat:false,cashier_max_discount_percent:0,receipt_footer:'Test receipt footer'},error:null};if(name==='pos_admin_pin_authorize')return {data:{ok:true,admin_user_id:'admin-test'},error:null};if(name==='pos_hold_bill')return {data:{ok:true,held_bill_id:'held-1'},error:null};if(name==='pos_list_held_bills')return {data:[{id:'held-1',customer_name:null,cart:[{product_id:'p1',id:'p1',name:'Test POS Item',sku:'T-001',barcode:'12345',price:10.25,available:6,quantity:1}],created_at:new Date().toISOString()}],error:null};if(name==='pos_resume_held_bill')return {data:{ok:true,held_bill_id:'held-1',cart:[{product_id:'p1',id:'p1',name:'Test POS Item',sku:'T-001',barcode:'12345',price:10.25,available:6,quantity:1}],discount_total:0,tender:{cash:0,card:0,other:0}},error:null};if(name==='pos_mark_held_bill_completed')return {data:{ok:true},error:null};if(name==='pos_open_register_session'){db.session={id:'session-1',cashier_id:'admin-test',opening_cash:100,opened_at:new Date().toISOString(),status:'open'};return {data:{session_id:'session-1',opening_cash:100,status:'open'},error:null};}if(name==='pos_search_products')return {data:args.p_query==='99999'?[db.zeroProduct]:[db.product],error:null};if(name==='pos_complete_sale')return {data:{sale_id:'sale-1',receipt_number:44,subtotal:10.25,discount_total:0,vat_total:0,grand_total:10.25,change_due:1.75,status:'completed',idempotent_replay:false},error:null};if(name==='pos_close_register_session'){db.session=null;return {data:{session_id:'session-1',status:'closed',expected_cash:110.25,counted_cash:110.25,cash_difference:0},error:null};}return {data:{},error:null};}};
})();`;
test('Unified Cashier POS handles billing and customer sales returns in one page',{timeout:120000},async()=>{
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  let html=fs.readFileSync(path.join(root,'pos/pos-billing.html'),'utf8');
  const base=fs.readFileSync(path.join(root,'pos/pos.css'),'utf8'),css=fs.readFileSync(path.join(root,'pos/pos-billing.css'),'utf8'),js=fs.readFileSync(path.join(root,'pos/pos-billing.js'),'utf8');
  html=html.replace('<link rel="stylesheet" href="pos.css">','<style>'+base+'</style>').replace('<link rel="stylesheet" href="pos-billing.css">','<style>'+css+'</style>');
  // Replace all external scripts, including the optional JsBarcode CDN, with deterministic test mocks.
  html=html.replace(/<script\b[^>]*src="[^"]+"[^>]*><\/script>/g,'');
  html=html.replace('</body>','<script>'+mock+'</script><script>const sb=window.__sb;</script><script>'+js+'</script></body>');
  await page.setContent(html,{waitUntil:'domcontentloaded'});
  assert.deepEqual(await page.locator('#nav button').allTextContents(),['Billing','Sales Return']);
  await page.locator('#pb-open-shift').waitFor();
  await page.locator('#pb-opening-cash').fill('100');
  await page.locator('#pb-open-shift').click();
  await page.locator('#nav button[data-page="Sales Return"]').click();
  await page.locator('#sr-receipt').waitFor();
  assert.equal(await page.locator('#pb-return-screen').isVisible(),true);
  assert.equal(await page.locator('#pb-billing-screen').isVisible(),false);
  await page.locator('#sr-receipt').fill('44');
  await page.locator('#sr-search button').click();
  await page.getByText('Test POS Item',{exact:true}).waitFor();
  await page.locator('.sr-reason').fill('Customer changed mind');
  await page.locator('.sr-submit').click();
  await page.locator('#pb-pin-value').fill('1234');
  await page.locator('#pb-pin-form button[type="submit"]').click();
  await page.getByText('Return receipt #501 created. Refund AED 10.00.').waitFor();
  await page.getByText('RETURN RECEIPT #501',{exact:true}).waitFor();
  assert.equal(await page.locator('.sr-restock').count(),0);
  const call=await page.evaluate(()=>window.__db.calls.find(x=>x.name==='pos_return_sale_item'));
  assert.equal(call.args.p_admin_pin,'1234');
  assert.equal(call.args.p_quantity,1);
  assert.equal(call.args.p_restock,true);
  assert.equal(await page.locator('#sr-print-return').count(),1);
  await page.locator('#sr-mode-noinvoice').click();
  await page.locator('#sr-noinvoice-query').fill('12345');
  await page.locator('#sr-noinvoice-search button').click();
  await page.locator('#sr-noinvoice-process').waitFor();
  await page.locator('#sr-noinvoice-reason').fill('No invoice available');
  await page.locator('#sr-noinvoice-process').click();
  await page.locator('#pb-pin-value').fill('1234');
  await page.locator('#pb-pin-form button[type="submit"]').click();
  await page.getByText('No-invoice return receipt #502 created. Refund AED 10.25.').waitFor();
  await page.getByText('NO-INVOICE RETURN #502').waitFor();
  const noInvoiceCall=await page.evaluate(()=>window.__db.calls.find(x=>x.name==='pos_process_no_invoice_return'));
  assert.equal(noInvoiceCall.args.p_admin_pin,'1234');
  assert.equal(noInvoiceCall.args.p_register_session_id,'session-1');
  assert.equal(noInvoiceCall.args.p_product_id,'p1');
  assert.equal(noInvoiceCall.args.p_refund_amount,10.25);
  assert.equal(noInvoiceCall.args.p_restock,true);
  assert.equal(await page.locator('#sr-print-noinvoice').count(),1);
  await page.locator('#nav button[data-page="POS Billing"]').click();
  assert.equal(await page.locator('#pb-billing-screen').isVisible(),true);
  assert.equal(await page.locator('#pb-return-screen').isVisible(),false);
 }finally{await browser.close();}
});
