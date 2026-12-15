const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('@playwright/test');
const root=path.resolve(__dirname,'../..');
const mock=String.raw`
(function(){
 const db={calls:[],voided:false};
 function query(table){return {select(){return this;},eq(){return this;},maybeSingle(){return Promise.resolve({data:table==='profiles'?{role:'admin'}:null,error:null});}};}
 window.__db=db;
 window.__sb={auth:{getSession:async()=>({data:{session:{user:{id:'admin-test'}}},error:null}),signOut:async()=>({error:null})},from:query,rpc:async(name,args)=>{db.calls.push({name,args});if(name==='pos_get_management_reports')return {data:{from_date:args.p_from,to_date:args.p_to,sales:{count:db.voided?0:1,net_sales:db.voided?0:100,gross_profit:db.voided?0:40,margin_percent:db.voided?0:40,cost_of_goods:db.voided?0:60,grand_total:db.voided?0:105,vat:db.voided?0:5,discounts:0},purchases:{count:2,posted_total:400},inventory:{on_hand_units:20,reserved_units:4,available_units:16,valuation:500},daily_sales:[],top_products:[],recent_sales:db.voided?[]:[{sale_id:'sale-1',receipt_number:9,created_at:new Date().toISOString(),grand_total:105,gp:40,status:'completed',margin_percent:40}]},error:null};if(name==='pos_void_sale'){db.voided=true;return {data:{status:'voided',refund_total:105},error:null};}return {data:{},error:null};}};
})();`;
test('Management reports display GP, margin and manager full-sale void',{timeout:120000},async()=>{
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1200,height:900}});
  let html=fs.readFileSync(path.join(root,'pos/reports.html'),'utf8');
  const base=fs.readFileSync(path.join(root,'pos/pos.css'),'utf8'),css=fs.readFileSync(path.join(root,'pos/reports.css'),'utf8'),js=fs.readFileSync(path.join(root,'pos/reports.js'),'utf8');
  html=html.replace('<link rel="stylesheet" href="pos.css">','<style>'+base+'</style>').replace('<link rel="stylesheet" href="reports.css">','<style>'+css+'</style>');
  html=html.replace('<script src="../vendor/supabase-2.110.1.js"></script><script src="../supabase.js"></script><script src="reports.js"></script>','<script>'+mock+'</script><script>const sb=window.__sb;</script><script>'+js+'</script>');
  await page.setContent(html,{waitUntil:'domcontentloaded'});
  await page.getByText('AED 40.00',{exact:true}).first().waitFor();
  await page.getByText('40.00%').waitFor();
  await page.locator('#rp-recent [data-void]').waitFor();
  page.on('dialog',d=>d.type()==='prompt'?d.accept('Test void reason'):d.accept());
  await page.locator('#rp-recent [data-void]').click();
  await page.getByText('Sale voided. Stock restored and refund records created. Process any required external card/bank refund separately.').waitFor();
  const calls=await page.evaluate(()=>window.__db.calls.map(x=>x.name));
  assert.deepEqual(calls,['pos_get_management_reports','pos_void_sale','pos_get_management_reports']);
 }finally{await browser.close();}
});
