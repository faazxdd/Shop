const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('@playwright/test');
const root=path.resolve(__dirname,'../..');
const mock=String.raw`
(function(){
 const db={calls:[],staff:[{user_id:'cashier-1',staff_code:'3039',display_name:'Test Cashier',staff_role:'cashier',active:true,created_at:new Date().toISOString()}]};
 function query(table){return {select(){return this;},eq(){return this;},order(){return this;},limit(){return this;},maybeSingle(){return Promise.resolve({data:table==='profiles'?{role:'admin'}:null,error:null});},then(ok,bad){return Promise.resolve({data:table==='pos_register_sessions'?[{id:'shift-1',cashier_id:'cashier-1',opening_cash:100,expected_cash:150,closing_cash:150,cash_difference:0,status:'closed',opened_at:new Date().toISOString(),closed_at:new Date().toISOString()}]:[],error:null}).then(ok,bad);}};}
 window.__db=db;
 window.__sb={auth:{getSession:async()=>({data:{session:{user:{id:'admin-1'}}},error:null}),signOut:async()=>({error:null})},from:query,
 rpc:async(name,args)=>{db.calls.push({name,args});if(name==='pos_list_staff_with_id')return {data:db.staff,error:null};return {data:[],error:null};},
 functions:{invoke:async(name,options)=>{db.calls.push({name,body:options.body});if(options.body.action==='create'){db.staff.push({user_id:'cashier-2',staff_code:options.body.staff_id,display_name:options.body.display_name,staff_role:options.body.staff_role,active:true,created_at:new Date().toISOString()});return {data:{ok:true},error:null};}return {data:{ok:true},error:null};}}
 };
})();`;
test('Admin can create POS staff by Staff ID and review shift reconciliation',{timeout:120000},async()=>{
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  let html=fs.readFileSync(path.join(root,'pos/staff-shifts.html'),'utf8');
  const base=fs.readFileSync(path.join(root,'pos/pos.css'),'utf8'),css=fs.readFileSync(path.join(root,'pos/staff-shifts.css'),'utf8'),js=fs.readFileSync(path.join(root,'pos/staff-shifts.js'),'utf8');
  html=html.replace('<link rel="stylesheet" href="pos.css">','<style>'+base+'</style>').replace('<link rel="stylesheet" href="staff-shifts.css">','<style>'+css+'</style>');
  html=html.replace('<script src="../vendor/supabase-2.110.1.js"></script><script src="../supabase.js"></script><script src="staff-auth.js"></script><script src="staff-shifts.js"></script>','<script>'+mock+'</script><script>const sb=window.__sb;</script><script>'+js+'</script>');
  await page.setContent(html,{waitUntil:'domcontentloaded'});
  await page.locator('#ss-staff').getByText('Test Cashier',{exact:true}).waitFor();
  await page.locator('#ss-code').fill('3040');
  await page.locator('#ss-name').fill('New Cashier');
  assert.equal(await page.locator('#ss-role option').count(),1);
  await page.locator('#ss-role').selectOption('cashier');
  await page.locator('#ss-password').fill('TempPass3040!');
  await page.locator('#ss-form button').click();
  await page.getByText('Staff account created. Give the Staff ID and temporary password directly to the staff member.').waitFor();
  await page.locator('#ss-staff').getByText('New Cashier',{exact:true}).waitFor();
  const call=await page.evaluate(()=>window.__db.calls.find(x=>x.name==='pos-staff-admin'));
  assert.equal(call.body.action,'create');
  assert.equal(call.body.staff_id,'3040');
  assert.equal(call.body.staff_role,'cashier');
  assert.equal(call.body.temporary_password,'TempPass3040!');
  await page.locator('#ss-shifts').getByText('AED 150.00',{exact:true}).first().waitFor();
 }finally{await browser.close();}
});