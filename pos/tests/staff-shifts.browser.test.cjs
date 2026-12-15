const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('@playwright/test');
const root=path.resolve(__dirname,'../..');
const mock=String.raw`
(function(){
 const db={calls:[],staff:[{user_id:'cashier-1',email:'cashier@example.invalid',display_name:'Test Cashier',staff_role:'cashier',active:true,created_at:new Date().toISOString()}]};
 function query(table){return {select(){return this;},eq(){return this;},order(){return this;},limit(){return this;},maybeSingle(){return Promise.resolve({data:table==='profiles'?{role:'admin'}:null,error:null});},then(ok,bad){return Promise.resolve({data:table==='pos_register_sessions'?[{id:'shift-1',cashier_id:'cashier-1',opening_cash:100,expected_cash:150,closing_cash:150,cash_difference:0,status:'closed',opened_at:new Date().toISOString(),closed_at:new Date().toISOString()}]:[],error:null}).then(ok,bad);}};}
 window.__db=db;
 window.__sb={auth:{getSession:async()=>({data:{session:{user:{id:'admin-1'}}},error:null}),signOut:async()=>({error:null})},from:query,rpc:async(name,args)=>{db.calls.push({name,args});if(name==='pos_list_staff')return {data:db.staff,error:null};if(name==='pos_assign_staff'){const s={user_id:'cashier-2',email:args.p_email,display_name:args.p_display_name,staff_role:args.p_staff_role,active:args.p_active,created_at:new Date().toISOString()};db.staff=[...db.staff.filter(x=>x.email!==args.p_email),s];return {data:{user_id:s.user_id,email:s.email,staff_role:s.staff_role,active:s.active},error:null};}return {data:{},error:null};}};
})();`;
test('Admin can assign POS staff and review shift reconciliation',{timeout:120000},async()=>{
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  let html=fs.readFileSync(path.join(root,'pos/staff-shifts.html'),'utf8');
  const base=fs.readFileSync(path.join(root,'pos/pos.css'),'utf8'),css=fs.readFileSync(path.join(root,'pos/staff-shifts.css'),'utf8'),js=fs.readFileSync(path.join(root,'pos/staff-shifts.js'),'utf8');
  html=html.replace('<link rel="stylesheet" href="pos.css">','<style>'+base+'</style>').replace('<link rel="stylesheet" href="staff-shifts.css">','<style>'+css+'</style>');
  html=html.replace('<script src="../vendor/supabase-2.110.1.js"></script><script src="../supabase.js"></script><script src="staff-shifts.js"></script>','<script>'+mock+'</script><script>const sb=window.__sb;</script><script>'+js+'</script>');
  await page.setContent(html,{waitUntil:'domcontentloaded'});
  await page.locator('#ss-staff').getByText('Test Cashier',{exact:true}).waitFor();
  await page.locator('#ss-email').fill('new-cashier@example.invalid');
  await page.locator('#ss-name').fill('New Cashier');
  await page.locator('#ss-role').selectOption('cashier');
  await page.locator('#ss-form button').click();
  await page.getByText('Staff assignment saved for new-cashier@example.invalid.').waitFor();
  await page.getByText('New Cashier',{exact:true}).waitFor();
  const args=await page.evaluate(()=>window.__db.calls.find(x=>x.name==='pos_assign_staff').args);
  assert.equal(args.p_staff_role,'cashier');
  assert.equal(args.p_active,true);
  await page.locator('#ss-shifts').getByText('AED 150.00',{exact:true}).first().waitFor();
 }finally{await browser.close();}
});
