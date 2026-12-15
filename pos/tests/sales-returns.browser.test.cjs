const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('@playwright/test');
const root=path.resolve(__dirname,'../..');
const mock=String.raw`
(function(){
 window.__calls=[];
 window.__sb={auth:{getSession:async()=>({data:{session:{user:{id:'cashier-test'}}},error:null}),signOut:async()=>({error:null}),signInWithPassword:async()=>({error:null})},
 from:table=>({select(){return this;},eq(){return this;},maybeSingle(){return Promise.resolve({data:table==='profiles'?{role:'customer'}:{staff_role:'cashier',active:true},error:null});}}),
 rpc:async(name,args)=>{window.__calls.push({name,args});if(name==='pos_lookup_sale')return {data:{found:true,sale_id:'sale-1',receipt_number:44,created_at:'2026-12-15T10:00:00Z',status:'completed',grand_total:20,items:[{sale_item_id:'item-1',product_id:'p1',name:'Test POS Item',barcode:'12345',quantity:2,returned_quantity:0,unit_price:10,line_total:20}]},error:null};if(name==='pos_return_sale_item')return {data:{ok:true,return_id:'return-1',refund_amount:10,restocked:true},error:null};return {data:{},error:null};}};
})();`;
test('Customer Sales Return looks up original receipt and requires Admin PIN for item refund',{timeout:120000},async()=>{
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  let html=fs.readFileSync(path.join(root,'pos/sales-returns.html'),'utf8');
  const base=fs.readFileSync(path.join(root,'pos/pos.css'),'utf8'),css=fs.readFileSync(path.join(root,'pos/sales-returns.css'),'utf8'),js=fs.readFileSync(path.join(root,'pos/sales-returns.js'),'utf8');
  html=html.replace('<link rel="stylesheet" href="pos.css">','<style>'+base+'</style>').replace('<link rel="stylesheet" href="sales-returns.css">','<style>'+css+'</style>').replace(/<script[^>]*><\/script>/g,'');
  await page.setContent(html,{waitUntil:'domcontentloaded'});
  await page.addScriptTag({content:mock});await page.addScriptTag({content:'const sb=window.__sb;'});await page.addScriptTag({content:js});
  await page.evaluate(()=>document.dispatchEvent(new Event('DOMContentLoaded')));
  await page.locator('#sr-receipt').waitFor({timeout:10000});
  assert.equal(await page.locator('#nav button[data-page="Settings"]').isHidden(),true);
  assert.equal(await page.locator('#nav button[data-page="Purchase & GRN"]').isHidden(),true);
  await page.locator('#sr-receipt').fill('44');await page.locator('#sr-search button').click();
  await page.getByText('Test POS Item',{exact:true}).waitFor();
  await page.locator('.sr-reason').fill('Customer changed mind');
  await page.locator('.sr-submit').click();
  await page.locator('#sr-pin-value').fill('1234');await page.locator('#sr-pin-form button[type="submit"]').click();
  await page.getByText('Customer return completed. Refund AED 10.00.').waitFor();
  const call=await page.evaluate(()=>window.__calls.find(x=>x.name==='pos_return_sale_item'));
  assert.equal(call.args.p_admin_pin,'1234');assert.equal(call.args.p_quantity,1);assert.equal(call.args.p_restock,true);
 }finally{await browser.close();}
});
