const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('@playwright/test');
const root = path.resolve(__dirname, '../..');
const mock = String.raw`
(function(){
 const db={product:{id:'product-1',name:'Stock Out Test Product',sku:'SO-001',barcode:'12345',quantity:10,reserved_quantity:2,fulfillment_type:'own_stock'},stockOuts:[],calls:[]};
 function query(table){
  let filters=[],limit=null;
  const rows=()=>{
   let a=table==='profiles'?[{id:'admin-test',role:'admin'}]:table==='pos_staff'?[]:table==='products'?[db.product]:table==='pos_stock_outs'?db.stockOuts:[];
   filters.forEach(([k,v])=>a=a.filter(x=>x[k]===v));if(limit!=null)a=a.slice(0,limit);return a;
  };
  return {select(){return this;},eq(k,v){filters.push([k,v]);return this;},order(){return this;},limit(n){limit=n;return this;},maybeSingle(){return Promise.resolve({data:rows()[0]||null,error:null});},then(ok,bad){return Promise.resolve({data:rows(),error:null}).then(ok,bad);}};
 }
 window.__db=db;
 window.__sb={
  auth:{getSession:async()=>({data:{session:{user:{id:'admin-test',email:'admin@test.invalid'}}},error:null}),signOut:async()=>({error:null}),signInWithPassword:async()=>({error:null})},
  from:query,
  rpc:async(name,args)=>{db.calls.push({name,args});if(name==='pos_record_stock_out'){const p=db.product;p.quantity-=args.p_quantity;const row={id:'out-1',product_id:p.id,quantity:args.p_quantity,reason:args.p_reason,notes:args.p_notes,created_at:new Date().toISOString()};db.stockOuts.unshift(row);return {data:{product_id:p.id,quantity_removed:args.p_quantity,quantity_after:p.quantity,reserved_after:p.reserved_quantity,fifo_batch_units_removed:args.p_quantity,legacy_unaged_units_removed:0,stock_changed:true},error:null};}return {data:null,error:null};}
 };
})();`;
test('Stock Out manager UI posts audited RPC and preserves reserved stock', {timeout:120000}, async t=>{
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  let html=fs.readFileSync(path.join(root,'pos/stock-out.html'),'utf8');
  const base=fs.readFileSync(path.join(root,'pos/pos.css'),'utf8');
  const css=fs.readFileSync(path.join(root,'pos/stock-out.css'),'utf8');
  const js=fs.readFileSync(path.join(root,'pos/stock-out.js'),'utf8');
  html=html.replace('<link rel="stylesheet" href="pos.css">','<style>'+base+'</style>');
  html=html.replace('<link rel="stylesheet" href="stock-out.css">','<style>'+css+'</style>');
  html=html.replace('<script src="../vendor/supabase-2.110.1.js"></script><script src="../supabase.js"></script><script src="stock-out.js"></script>','<script>'+mock+'</script><script>const sb=window.__sb;</script><script>'+js+'</script>');
  await page.setContent(html,{waitUntil:'domcontentloaded'});
  await page.locator('#so-product option[value="product-1"]').waitFor({state:'attached'});
  await page.locator('#so-product').selectOption('product-1');
  assert.equal(await page.locator('#so-available').innerText(),'8');
  await page.locator('#so-qty').fill('2');
  await page.locator('#so-reason').selectOption('damaged');
  await page.locator('#so-notes').fill('Broken packaging');
  page.on('dialog',d=>d.accept());
  await page.locator('#so-submit').click();
  await page.getByText(/Stock out posted/).waitFor();
  const result=await page.evaluate(()=>({calls:window.__db.calls,qty:window.__db.product.quantity,reserved:window.__db.product.reserved_quantity,history:window.__db.stockOuts.length}));
  assert.equal(result.calls.length,1);
  assert.equal(result.calls[0].name,'pos_record_stock_out');
  assert.equal(result.calls[0].args.p_quantity,2);
  assert.equal(result.qty,8);
  assert.equal(result.reserved,2);
  assert.equal(result.history,1);
  await t.test('mobile 390px layout has no horizontal overflow',async()=>{
   await page.setViewportSize({width:390,height:844});
   const sizes=await page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
   assert.ok(sizes.scroll<=sizes.width+1,JSON.stringify(sizes));
  });
 }finally{await browser.close();}
});
