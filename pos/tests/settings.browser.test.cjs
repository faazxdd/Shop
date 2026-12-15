const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('@playwright/test');
const root=path.resolve(__dirname,'../..');
const mock=String.raw`
(function(){
 Object.defineProperty(window,'localStorage',{value:{_v:{},getItem(k){return this._v[k]||null;},setItem(k,v){this._v[k]=String(v);},removeItem(k){delete this._v[k];}},configurable:true});
 window.__sb={auth:{getSession:async()=>({data:{session:{user:{id:'admin-test'}}},error:null}),signOut:async()=>({error:null}),signInWithPassword:async()=>({error:null})},from:table=>({select(){return this;},eq(){return this;},maybeSingle(){return Promise.resolve({data:table==='profiles'?{role:'admin'}:null,error:null});}}),rpc:async(name,args)=>({data:name==='pos_admin_pin_status'?{configured:true}:name==='pos_admin_pin_authorize'?{ok:args.p_pin==='1234',message:'Wrong PIN'}:{ok:true},error:null})};
})();
`;
test('POS settings are Admin-only and save printer paper layout without exposing VAT controls',{timeout:120000},async()=>{
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1000,height:900}});
  let html=fs.readFileSync(path.join(root,'pos/settings.html'),'utf8');
  const base=fs.readFileSync(path.join(root,'pos/pos.css'),'utf8'),css=fs.readFileSync(path.join(root,'pos/settings.css'),'utf8'),js=fs.readFileSync(path.join(root,'pos/settings.js'),'utf8');
  html=html.replace('<link rel="stylesheet" href="pos.css">','<style>'+base+'</style>').replace('<link rel="stylesheet" href="settings.css">','<style>'+css+'</style>');
  html=html.replace(/<script[^>]*><\/script>/g,'');
  await page.setContent(html,{waitUntil:'domcontentloaded'});
  await page.addScriptTag({content:mock});
  await page.addScriptTag({content:'const sb=window.__sb;'});
  await page.addScriptTag({content:js});
  await page.evaluate(()=>document.dispatchEvent(new Event('DOMContentLoaded')));
  await page.locator('#st-pin').waitFor({timeout:10000});
  await page.locator('#st-pin').fill('1234');
  await page.locator('#st-pin-form button').click();
  await page.locator('#st-paper-size').waitFor({timeout:10000});
  assert.equal(await page.locator('#st-vat-enabled').count(),0);
  await page.locator('#st-paper-size').selectOption('58mm');
  await page.locator('#st-save').click();
  await page.getByText('Printer paper setting saved.').waitFor();
  assert.equal(await page.evaluate(()=>localStorage.getItem('fzpos_paper_size')),'58mm');
 }finally{await browser.close();}
});

test('Admin can set the first PIN without storing it in browser storage',{timeout:120000},async()=>{
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1000,height:900}});
  let html=fs.readFileSync(path.join(root,'pos/settings.html'),'utf8');
  const base=fs.readFileSync(path.join(root,'pos/pos.css'),'utf8'),css=fs.readFileSync(path.join(root,'pos/settings.css'),'utf8'),js=fs.readFileSync(path.join(root,'pos/settings.js'),'utf8');
  html=html.replace('<link rel="stylesheet" href="pos.css">','<style>'+base+'</style>').replace('<link rel="stylesheet" href="settings.css">','<style>'+css+'</style>');
  html=html.replace(/<script[^>]*><\/script>/g,'');
  const firstPinMock=mock.replace("{configured:true}","{configured:false}").replace("name==='pos_admin_pin_authorize'?{ok:args.p_pin==='1234',message:'Wrong PIN'}","name==='pos_admin_pin_authorize'?{ok:args.p_pin==='1234',message:'Wrong PIN'}:name==='pos_admin_pin_set'?{ok:args.p_new_pin==='1234'}");
  await page.setContent(html,{waitUntil:'domcontentloaded'});
  await page.addScriptTag({content:firstPinMock});await page.addScriptTag({content:'const sb=window.__sb;'});await page.addScriptTag({content:js});
  await page.evaluate(()=>document.dispatchEvent(new Event('DOMContentLoaded')));
  await page.locator('#st-new-pin').waitFor({timeout:10000});
  await page.locator('#st-new-pin').fill('1234');await page.locator('#st-confirm-pin').fill('1234');
  await page.locator('#st-pin-setup button').click();
  await page.locator('#st-paper-size').waitFor({timeout:10000});
  assert.equal(await page.evaluate(()=>localStorage.getItem('fzpos_admin_pin')),null);
 }finally{await browser.close();}
});
