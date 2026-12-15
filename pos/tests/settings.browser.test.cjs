const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('@playwright/test');
const root=path.resolve(__dirname,'../..');
const mock=String.raw`
(function(){
 const db={calls:[],settings:{vat_enabled:false,vat_rate:null,prices_include_vat:false,cashier_max_discount_percent:0,receipt_footer:null}};
 function query(table){return {select(){return this;},eq(){return this;},maybeSingle(){return Promise.resolve({data:table==='profiles'?{role:'admin'}:null,error:null});},then(ok,bad){return Promise.resolve({data:[],error:null}).then(ok,bad);}};}
 window.__db=db;
 window.__sb={auth:{getSession:async()=>({data:{session:{user:{id:'admin-test'}}},error:null}),signOut:async()=>({error:null})},from:query,rpc:async(name,args)=>{db.calls.push({name,args});if(name==='pos_get_settings')return {data:db.settings,error:null};if(name==='pos_update_settings'){db.settings={vat_enabled:args.p_vat_enabled,vat_rate:args.p_vat_rate,prices_include_vat:args.p_prices_include_vat,cashier_max_discount_percent:args.p_cashier_max_discount_percent,receipt_footer:args.p_receipt_footer};return {data:db.settings,error:null};}return {data:{},error:null};}};
})();`;
test('POS settings save explicit VAT and cashier discount controls',{timeout:120000},async()=>{
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1000,height:900}});
  let html=fs.readFileSync(path.join(root,'pos/settings.html'),'utf8');
  const base=fs.readFileSync(path.join(root,'pos/pos.css'),'utf8'),css=fs.readFileSync(path.join(root,'pos/settings.css'),'utf8'),js=fs.readFileSync(path.join(root,'pos/settings.js'),'utf8');
  html=html.replace('<link rel="stylesheet" href="pos.css">','<style>'+base+'</style>').replace('<link rel="stylesheet" href="settings.css">','<style>'+css+'</style>');
  html=html.replace('<script src="../vendor/supabase-2.110.1.js"></script><script src="../supabase.js"></script><script src="settings.js"></script>','<script>'+mock+'</script><script>const sb=window.__sb;</script><script>'+js+'</script>');
  await page.setContent(html,{waitUntil:'domcontentloaded'});
  await page.locator('#st-vat-enabled').waitFor();
  await page.locator('#st-vat-enabled').check();
  await page.locator('#st-vat-rate').fill('5');
  await page.locator('#st-inclusive').check();
  await page.locator('#st-discount').fill('2');
  await page.locator('#st-footer').fill('Thank you');
  await page.locator('#st-save').click();
  await page.getByText('POS settings saved.').waitFor();
  const args=await page.evaluate(()=>window.__db.calls.find(x=>x.name==='pos_update_settings').args);
  assert.equal(args.p_vat_enabled,true);
  assert.equal(args.p_vat_rate,5);
  assert.equal(args.p_prices_include_vat,true);
  assert.equal(args.p_cashier_max_discount_percent,2);
  assert.equal(args.p_receipt_footer,'Thank you');
 }finally{await browser.close();}
});
