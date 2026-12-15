const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('@playwright/test');
const root=path.resolve(__dirname,'../..');
const mock=String.raw`
(function(){
 const db={products:[],calls:[]};
 function query(table){let filters=[],limit=null;const rows=()=>{let a=table==='profiles'?[{id:'admin-test',role:'admin'}]:table==='pos_staff'?[]:table==='products'?db.products:[];filters.forEach(([k,v])=>a=a.filter(x=>x[k]===v));if(limit!=null)a=a.slice(0,limit);return a;};return {select(){return this;},eq(k,v){filters.push([k,v]);return this;},order(){return this;},limit(n){limit=n;return this;},maybeSingle(){return Promise.resolve({data:rows()[0]||null,error:null});},then(ok,bad){return Promise.resolve({data:rows(),error:null}).then(ok,bad);}};}
 window.__db=db;
 window.__sb={auth:{getSession:async()=>({data:{session:{user:{id:'admin-test',email:'admin@test.invalid'}}},error:null}),signOut:async()=>({error:null}),signInWithPassword:async()=>({error:null})},from:query,rpc:async(name,args)=>{db.calls.push({name,args});if(name==='pos_register_product'){const p={id:'product-'+(db.products.length+1),name:args.p_data.name,sku:args.p_data.sku,barcode:args.p_data.barcode,brand:args.p_data.brand,description:args.p_data.description,purchase_price:args.p_data.purchase_price,selling_price:args.p_data.selling_price,min_stock_alert:args.p_data.min_stock_alert,quantity:args.p_initial_quantity,reserved_quantity:0,status:'draft',fulfillment_type:args.p_data.fulfillment_type,pos_enabled:args.p_data.pos_enabled};db.products.push(p);return {data:{product_id:p.id,name:p.name,status:p.status,quantity:p.quantity,pos_enabled:p.pos_enabled},error:null};}if(name==='pos_bulk_register_products'){args.p_rows.forEach((x,i)=>db.products.push({id:'bulk-'+i,...x,quantity:x.initial_quantity||0,reserved_quantity:0,status:'draft'}));return {data:{imported:args.p_rows.length,products:[]},error:null};}return {data:{},error:null};}};
})();`;
test('Product Register creates draft products and bulk imports CSV via RPC',{timeout:120000},async()=>{
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  let html=fs.readFileSync(path.join(root,'pos/product-register.html'),'utf8');
  const base=fs.readFileSync(path.join(root,'pos/pos.css'),'utf8'),css=fs.readFileSync(path.join(root,'pos/product-register.css'),'utf8'),js=fs.readFileSync(path.join(root,'pos/product-register.js'),'utf8');
  html=html.replace('<link rel="stylesheet" href="pos.css">','<style>'+base+'</style>').replace('<link rel="stylesheet" href="product-register.css">','<style>'+css+'</style>');
  html=html.replace('<script src="../vendor/supabase-2.110.1.js"></script><script src="../supabase.js"></script><script src="product-register.js"></script>','<script>'+mock+'</script><script>const sb=window.__sb;</script><script>'+js+'</script>');
  await page.setContent(html,{waitUntil:'domcontentloaded'});
  await page.locator('#pr-name').waitFor();
  await page.locator('#pr-name').fill('New POS Product');
  await page.locator('#pr-sku').fill('NEW-POS-001');
  await page.locator('#pr-barcode').fill('123123123');
  await page.locator('#pr-cost').fill('5');
  await page.locator('#pr-price').fill('10');
  await page.locator('#pr-qty').fill('3');
  await page.locator('#pr-save').click();
  await page.getByText('New POS Product',{exact:true}).waitFor();
  await page.locator('#pr-file').setInputFiles({name:'products.csv',mimeType:'text/csv',buffer:Buffer.from('name,sku,barcode,purchase_price,selling_price\nBulk Product,BULK-001,777777777,2,4\n')});
  page.on('dialog',d=>d.accept());
  await page.locator('#pr-import').click();
  await page.getByText('1 products imported successfully.').waitFor();
  const result=await page.evaluate(()=>({calls:window.__db.calls,product:window.__db.products[0],bulk:window.__db.calls.find(x=>x.name==='pos_bulk_register_products').args.p_rows[0]}));
  assert.equal(result.product.status,'draft');
  assert.equal(result.product.quantity,3);
  assert.equal(result.bulk.pos_enabled,true);
  assert.deepEqual(result.calls.map(x=>x.name).filter(x=>x!=='pos_get_settings'),['pos_register_product','pos_bulk_register_products']);
 }finally{await browser.close();}
});
