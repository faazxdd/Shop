const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('@playwright/test');
const root=path.resolve(__dirname,'../..');
const mock=String.raw`
(function(){
 const db={suppliers:[{id:'supplier-1',name:'Existing Supplier',company_name:'Existing LLC',contact_person:'A Person',phone:'0500000000',email:'existing@example.invalid',vat_trn:'TRN-1',opening_balance:0,active:true,notes:'',website:'',address:'',created_at:new Date().toISOString()}],calls:[]};
 function query(table){let filters=[],limit=null;const rows=()=>{let a=table==='profiles'?[{id:'admin-test',role:'admin'}]:table==='pos_staff'?[]:table==='suppliers'?db.suppliers:[];filters.forEach(([k,v])=>a=a.filter(x=>x[k]===v));if(limit!=null)a=a.slice(0,limit);return a;};return {select(){return this;},eq(k,v){filters.push([k,v]);return this;},order(){return this;},limit(n){limit=n;return this;},maybeSingle(){return Promise.resolve({data:rows()[0]||null,error:null});},then(ok,bad){return Promise.resolve({data:rows(),error:null}).then(ok,bad);}};}
 window.__db=db;
 window.__sb={auth:{getSession:async()=>({data:{session:{user:{id:'admin-test',email:'admin@test.invalid'}}},error:null}),signOut:async()=>({error:null}),signInWithPassword:async()=>({error:null})},from:query,rpc:async(name,args)=>{db.calls.push({name,args});if(name==='pos_save_supplier'){let s={id:args.p_supplier_id||'supplier-'+(db.suppliers.length+1),name:args.p_name,company_name:args.p_company_name,contact_person:args.p_contact_person,phone:args.p_phone,email:args.p_email,vat_trn:args.p_vat_trn,opening_balance:args.p_opening_balance,active:true,notes:args.p_notes,website:args.p_website,address:args.p_address,created_at:new Date().toISOString()};db.suppliers.push(s);return {data:{supplier_id:s.id,name:s.name},error:null};}if(name==='pos_bulk_save_suppliers'){args.p_rows.forEach((x,i)=>db.suppliers.push({id:'bulk-'+i,...x,active:true,created_at:new Date().toISOString()}));return {data:{imported:args.p_rows.length,suppliers:[]},error:null};}if(name==='pos_set_supplier_active'){let s=db.suppliers.find(x=>x.id===args.p_supplier_id);if(s)s.active=args.p_active;return {data:{supplier_id:args.p_supplier_id,active:args.p_active},error:null};}return {data:{},error:null};}};
})();`;
test('Supplier manager UI saves records and imports CSV in one RPC',{timeout:120000},async()=>{
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  let html=fs.readFileSync(path.join(root,'pos/suppliers.html'),'utf8');
  const base=fs.readFileSync(path.join(root,'pos/pos.css'),'utf8'),css=fs.readFileSync(path.join(root,'pos/suppliers.css'),'utf8'),js=fs.readFileSync(path.join(root,'pos/suppliers.js'),'utf8');
  html=html.replace('<link rel="stylesheet" href="pos.css">','<style>'+base+'</style>').replace('<link rel="stylesheet" href="suppliers.css">','<style>'+css+'</style>');
  html=html.replace('<script src="../vendor/supabase-2.110.1.js"></script><script src="../supabase.js"></script><script src="suppliers.js"></script>','<script>'+mock+'</script><script>const sb=window.__sb;</script><script>'+js+'</script>');
  await page.setContent(html,{waitUntil:'domcontentloaded'});
  await page.locator('#su-table tbody tr').first().waitFor();
  await page.locator('#su-name').fill('New Supplier');
  await page.locator('#su-company').fill('New Trading LLC');
  await page.locator('#su-phone').fill('0501111111');
  await page.locator('#su-balance').fill('150.50');
  await page.locator('#su-save').click();
  await page.getByText('New Supplier',{exact:true}).waitFor();
  await page.locator('#su-file').setInputFiles({name:'suppliers.csv',mimeType:'text/csv',buffer:Buffer.from('name,company_name,phone\nBulk A,A LLC,0502222222\nBulk B,B LLC,0503333333\n')});
  page.on('dialog',d=>d.accept());
  await page.locator('#su-import').click();
  await page.getByText('2 suppliers imported successfully.').waitFor();
  const result=await page.evaluate(()=>({calls:window.__db.calls.map(x=>x.name),count:window.__db.suppliers.length}));
  assert.deepEqual(result.calls,['pos_save_supplier','pos_bulk_save_suppliers']);
  assert.equal(result.count,4);
 }finally{await browser.close();}
});
