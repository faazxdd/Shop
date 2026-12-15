const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('@playwright/test');
const root=path.resolve(__dirname,'../..');
const mock=String.raw`
(function(){
 const db={calls:[]};
 function query(table){return {select(){return this;},eq(){return this;},maybeSingle(){return Promise.resolve({data:table==='profiles'?{role:'admin'}:null,error:null});}};}
 window.__db=db;
 window.__sb={auth:{getSession:async()=>({data:{session:{user:{id:'admin-test'}}},error:null}),signOut:async()=>({error:null})},from:query,rpc:async(name,args)=>{db.calls.push({name,args});return {data:{from_date:args.p_from,to_date:args.p_to,sales:{count:3,net_sales:1000,gross_profit:250,margin_percent:25,cost_of_goods:750,grand_total:1050,vat:50,discounts:20},purchases:{count:2,posted_total:400},inventory:{on_hand_units:20,reserved_units:4,available_units:16,valuation:500},daily_sales:[{date:args.p_to,net_sales:1000,gp:250}],top_products:[{product_name:'Test Product',units:10,net_sales:1000,gp:250}]},error:null};}};
})();`;
test('Management reports display GP, margin and inventory values',{timeout:120000},async()=>{
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1200,height:900}});
  let html=fs.readFileSync(path.join(root,'pos/reports.html'),'utf8');
  const base=fs.readFileSync(path.join(root,'pos/pos.css'),'utf8'),css=fs.readFileSync(path.join(root,'pos/reports.css'),'utf8'),js=fs.readFileSync(path.join(root,'pos/reports.js'),'utf8');
  html=html.replace('<link rel="stylesheet" href="pos.css">','<style>'+base+'</style>').replace('<link rel="stylesheet" href="reports.css">','<style>'+css+'</style>');
  html=html.replace('<script src="../vendor/supabase-2.110.1.js"></script><script src="../supabase.js"></script><script src="reports.js"></script>','<script>'+mock+'</script><script>const sb=window.__sb;</script><script>'+js+'</script>');
  await page.setContent(html,{waitUntil:'domcontentloaded'});
  await page.getByText('AED 250.00',{exact:true}).first().waitFor();
  await page.getByText('25.00%').waitFor();
  await page.getByText('Test Product',{exact:true}).waitFor();
  const args=await page.evaluate(()=>window.__db.calls.find(x=>x.name==='pos_get_management_reports').args);
  assert.ok(args.p_from&&args.p_to);
 }finally{await browser.close();}
});
