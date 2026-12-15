(function(){
'use strict';
var $=function(s,r){return (r||document).querySelector(s);};
var esc=function(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});};
var view=$('#view');
function message(t,k){var e=$('#st-message');if(e){e.className='st-msg '+(k||'');e.textContent=t;e.hidden=false;}}
async function data(q){var r=await q;if(r.error)throw r.error;return r.data;}
async function boot(){
 try{
  var sr=await sb.auth.getSession(),session=sr.data.session;
  if(!session){login();return;}
  var p=await data(sb.from('profiles').select('role').eq('id',session.user.id).maybeSingle());
  if(!(p&&p.role==='admin')){await sb.auth.signOut();login('Only the Admin ID can access printer settings.');return;}
  var pinStatus=await data(sb.rpc('pos_admin_pin_status',{}));
  if(pinStatus&&pinStatus.configured)pinLogin();else pinSetup();
 }catch(e){view.innerHTML='<section class="st-panel"><h2>Printer settings are not ready</h2><p class="st-muted">'+esc(e.message)+'</p></section>';}
}
function login(error){
 view.innerHTML='<section class="st-panel"><h2>Admin access</h2><p class="st-muted">Sign in with the Admin ID to configure receipt printing.</p><form id="st-login"><p><input name="identifier" type="text" placeholder="Staff ID or Admin Email" autocomplete="username" required></p><p><input name="password" type="password" placeholder="Password" required></p><button class="st-btn">Sign in</button></form><p class="st-muted" id="st-login-error">'+esc(error||'')+'</p></section>';
 $('#st-login').onsubmit=async function(e){e.preventDefault();var f=new FormData(e.currentTarget);try{var r=await (window.fzPosStaffLogin?window.fzPosStaffLogin(sb,f.get('identifier'),f.get('password')):sb.auth.signInWithPassword({email:f.get('identifier'),password:f.get('password')}));if(r.error)throw r.error;await boot();}catch(x){$('#st-login-error').textContent=x.message;}};
}
function pinSetup(){
 view.innerHTML='<section class="st-panel"><h2>Create Admin PIN</h2><p class="st-muted">Set a private four-digit PIN. It is stored as a server-side bcrypt hash and is never saved in this browser.</p><form id="st-pin-setup"><p><input id="st-new-pin" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="new-password" placeholder="New 4-digit PIN" required></p><p><input id="st-confirm-pin" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="new-password" placeholder="Confirm PIN" required></p><button class="st-btn">Save Admin PIN</button></form><p class="st-muted" id="st-pin-error"></p></section>';
 $('#st-pin-setup').onsubmit=async function(e){e.preventDefault();var pin=$('#st-new-pin').value,confirm=$('#st-confirm-pin').value;if(!/^\d{4}$/.test(pin)||pin!==confirm){$('#st-pin-error').textContent='PINs must match and contain exactly four digits.';return;}try{var result=await data(sb.rpc('pos_admin_pin_set',{p_new_pin:pin,p_current_pin:null}));if(!result.ok)throw Error(result.message||'PIN setup failed.');$('#st-new-pin').value='';$('#st-confirm-pin').value='';await pinUnlock(pin);}catch(err){$('#st-pin-error').textContent=err.message;}};
}
function pinLogin(){
 view.innerHTML='<section class="st-panel"><h2>Admin PIN required</h2><p class="st-muted">Enter the Admin PIN to open printer settings. Five incorrect attempts temporarily lock PIN approval.</p><form id="st-pin-form"><p><input id="st-pin" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="current-password" placeholder="4-digit Admin PIN" required></p><button class="st-btn">Unlock Settings</button></form><p class="st-muted" id="st-pin-error"></p></section>';
 $('#st-pin-form').onsubmit=async function(e){e.preventDefault();var pin=$('#st-pin').value;if(!/^\d{4}$/.test(pin)){ $('#st-pin-error').textContent='Enter exactly four digits.';return;}await pinUnlock(pin);};
}
async function pinUnlock(pin){
 try{var result=await data(sb.rpc('pos_admin_pin_authorize',{p_pin:pin,p_action:'settings_access',p_reference:'printer_settings'}));if(!result||!result.ok)throw Error(result&&result.message||'Admin PIN rejected.');render();}
 catch(e){var error=$('#st-pin-error');if(error)error.textContent=e.message;else message(e.message,'error');}
}
function render(){
 var saved=localStorage.getItem('fzpos_paper_size')||'80mm';
 if(!['58mm','80mm','A4'].includes(saved))saved='80mm';
 view.innerHTML='<div class="st-msg" id="st-message" hidden></div><section class="st-panel"><h2>Printer settings</h2><p class="st-muted">Choose the receipt paper layout. When you print a receipt, your device print dialog is where you select the connected printer.</p><form id="st-form" class="st-form"><label class="st-wide">Receipt paper size<select id="st-paper-size"><option value="80mm">80mm thermal</option><option value="58mm">58mm thermal</option><option value="A4">A4</option></select></label><div class="st-info st-wide">The browser cannot silently choose a physical printer. Select the printer in the iPad, computer, or operating-system print dialog.</div><div class="st-wide"><button class="st-btn" id="st-save" type="submit">Save printer setting</button></div></form></section>';
 $('#st-paper-size').value=saved;
 $('#st-form').onsubmit=function(e){e.preventDefault();var size=$('#st-paper-size').value;if(!['58mm','80mm','A4'].includes(size)){message('Choose a valid paper size.','error');return;}localStorage.setItem('fzpos_paper_size',size);message('Printer paper setting saved.','success');};
}
document.addEventListener('DOMContentLoaded',function(){
 var nav=$('#nav');if(nav)nav.addEventListener('click',function(e){var b=e.target.closest('button[data-page]');if(!b)return;if(b.dataset.page==='Purchase & GRN')location.href='purchase-grn.html';else if(b.dataset.page==='Stock Out')location.href='stock-out.html';else if(b.dataset.page==='Aging Stock')location.href='aging-stock.html';else if(b.dataset.page==='Stock Movement')location.href='stock-movement.html';else if(b.dataset.page==='Suppliers')location.href='suppliers.html';else if(b.dataset.page==='Product Register')location.href='product-register.html';else if(b.dataset.page==='POS Billing')location.href='pos-billing.html';else if(b.dataset.page==='Sales Return')location.href='sales-returns.html';else if(b.dataset.page==='Staff & Shifts')location.href='staff-shifts.html';else if(b.dataset.page==='Reports & GP')location.href='reports.html';else if(b.dataset.page==='Purchase History')location.href='purchase-history.html';else if(b.dataset.page!=='Settings')location.href='index.html';});
 boot();
});
})();