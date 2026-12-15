const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('@playwright/test');
const root=path.resolve(__dirname,'../..');
const mock=String.raw`
(function(){
 const db={invoices:[{id:'inv-1',supplier_id:'sup-1',invoice_number:'INV-1001',invoice_date:'2026-12-15',received_date:'2026-12-15',subtotal:100,vat_total:5,invoice_total:105,status:'posted',verification_status:'verified',created_at:new Date().toISOString(),posted_at:new Date().toISOString()}],suppliers:[{id:'sup-1',name:'Supplier Test'}],lines:[{id:'line-1',invoice_id:'inv-1',product_name_snapshot:'Test Item',barcode_snapshot:'12345',quantity_ordered:10,quantity_received:8,unit_cost:10,line_subtotal:100,line_vat:5}]};
 function query(table){return {select(){return this;},eq(){return this;},order(){return this;},limit(){return this;},maybeSingle(){return Promise.resolve({data:table==='profiles'?{role:'admin'}:null,error:null});},then(ok,bad){return Promise.resolve({data:table==='purchase_invoices'?db.invoices:table==='suppliers'?db.suppliers:table==='purchase_invoice_lines'?db.lines:[],error:null}).then(ok,bad);}};}
 window.__db=db;
 window.__sb={auth:{getSession:async()=>({data:{session:{user:{id:'admin-test'}}},error:null}),signOut:async()=>({error:null})},from:query};
})();`;
test('Purchase History displays invoice verification and received quantities',{timeout:120000},async()=>{
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1400,height:950}});
  let html=fs.readFileSync(path.join(root,'pos/purchase-history.html'),'utf8');
  const base=fs.readFileSync(path.join(root,'pos/pos.css'),'utf8'),css=fs.readFileSync(path.join(root,'pos/purchase-history.css'),'utf8'),js=fs.readFileSync(path.join(root,'pos/purchase-history.js'),'utf8');
  html=html.replace('<link rel="stylesheet" href="pos.css">','<style>'+base+'</style>').replace('<link rel="stylesheet" href="purchase-history.css">','<style>'+css+'</style>');
  html=html.replace('<script src="../vendor/supabase-2.110.1.js"></script><script src="../supabase.js"></script><script src="purchase-history.js"></script>','<script>'+mock+'</script><script>const sb=window.__sb;</script><script>'+js+'</script>');
  await page.setContent(html,{waitUntil:'domcontentloaded'});
  await page.locator('#ph-table tbody').getByText('INV-1001').waitFor();
  await page.getByText('Supplier Test',{exact:true}).waitFor();
  await page.getByText('8 received',{exact:false}).waitFor();
  await page.locator('#ph-search').fill('not-found');
  await page.getByText('No purchase invoices found.').waitFor();
 }finally{await browser.close();}
});
