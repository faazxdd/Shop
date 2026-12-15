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
  render();
 }catch(e){view.innerHTML='<section class="st-panel"><h2>Printer settings are not ready</h2><p class="st-muted">'+esc(e.message)+'</p></section>';}
}
function login(error){
 view.innerHTML='<section class="st-panel"><h2>Admin access</h2><p class="st-muted">Sign in with the Admin ID to configure receipt printing.</p><form id="st-login"><p><input name="email" type="email" placeholder="Email" required></p><p><input name="password" type="password" placeholder="Password" required></p><button class="st-btn">Sign in</button></form><p class="st-muted" id="st-login-error">'+esc(error||'')+'</p></section>';
 $('#st-login').onsubmit=async function(e){e.preventDefault();var f=new FormData(e.currentTarget);try{var r=await sb.auth.signInWithPassword({email:f.get('email'),password:f.get('password')});if(r.error)throw r.error;await boot();}catch(x){$('#st-login-error').textContent=x.message;}};
}
function render(){
 var saved=localStorage.getItem('fzpos_paper_size')||'80mm';
 if(!['58mm','80mm','A4'].includes(saved))saved='80mm';
 view.innerHTML='<div class="st-msg" id="st-message" hidden></div><section class="st-panel"><h2>Printer settings</h2><p class="st-muted">Choose the receipt paper layout. When you print a receipt, your device print dialog is where you select the connected printer.</p><form id="st-form" class="st-form"><label class="st-wide">Receipt paper size<select id="st-paper-size"><option value="80mm">80mm thermal</option><option value="58mm">58mm thermal</option><option value="A4">A4</option></select></label><div class="st-info st-wide">The browser cannot silently choose a physical printer. Select the printer in the iPad, computer, or operating-system print dialog.</div><div class="st-wide"><button class="st-btn" id="st-save" type="submit">Save printer setting</button></div></form></section>';
 $('#st-paper-size').value=saved;
 $('#st-form').onsubmit=function(e){e.preventDefault();var size=$('#st-paper-size').value;if(!['58mm','80mm','A4'].includes(size)){message('Choose a valid paper size.','error');return;}localStorage.setItem('fzpos_paper_size',size);message('Printer paper setting saved.','success');};
}
document.addEventListener('DOMContentLoaded',function(){
 var nav=$('#nav');if(nav)nav.addEventListener('click',function(e){var b=e.target.closest('button[data-page]');if(!b)return;if(b.dataset.page==='Purchase & GRN')location.href='purchase-grn.html';else if(b.dataset.page==='Stock Out')location.href='stock-out.html';else if(b.dataset.page==='Aging Stock')location.href='aging-stock.html';else if(b.dataset.page==='Stock Movement')location.href='stock-movement.html';else if(b.dataset.page==='Suppliers')location.href='suppliers.html';else if(b.dataset.page==='Product Register')location.href='product-register.html';else if(b.dataset.page==='POS Billing')location.href='pos-billing.html';else if(b.dataset.page==='Staff & Shifts')location.href='staff-shifts.html';else if(b.dataset.page==='Reports & GP')location.href='reports.html';else if(b.dataset.page==='Purchase History')location.href='purchase-history.html';else if(b.dataset.page!=='Settings')location.href='index.html';});
 boot();
});
})();