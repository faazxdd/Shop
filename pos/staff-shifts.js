(function(){
'use strict';
var $=function(s,r){return (r||document).querySelector(s);};
var esc=function(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});};
var money=function(n){return 'AED '+Number(n||0).toFixed(2);};
var state={role:null,staff:[],shifts:[]},view=$('#view');
async function data(q){var r=await q;if(r.error)throw r.error;return r.data;}
async function call(n,a){return data(sb.rpc(n,a));}
function message(t,k){var e=$('#ss-message');if(e){e.className='ss-msg '+(k||'');e.textContent=t;e.hidden=false;}}
function login(error){
 view.innerHTML='<section class="ss-panel" style="max-width:420px;margin:40px auto"><h2>Staff management access</h2><form id="ss-login"><p><input name="identifier" type="text" placeholder="Staff ID or Admin Email" autocomplete="username" required></p><p><input name="password" type="password" placeholder="Password" autocomplete="current-password" required></p><button class="ss-btn">Sign in</button></form><p class="ss-muted" id="ss-login-error">'+esc(error||'')+'</p></section>';
 $('#ss-login').onsubmit=async function(e){e.preventDefault();var f=new FormData(e.currentTarget);try{var r=window.fzPosStaffLogin?await window.fzPosStaffLogin(sb,f.get('identifier'),f.get('password')):await sb.auth.signInWithPassword({email:f.get('identifier'),password:f.get('password')});if(r.error)throw r.error;await boot();}catch(x){$('#ss-login-error').textContent=x.message;}};
}
async function boot(){
 try{var sr=await sb.auth.getSession(),session=sr.data.session;if(!session){login();return;}
  var p=await data(sb.from('profiles').select('role').eq('id',session.user.id).maybeSingle());
  var s=await data(sb.from('pos_staff').select('staff_role,active').eq('user_id',session.user.id).maybeSingle());
  if(!(p&&p.role==='admin')&&!(s&&s.active&&s.staff_role==='manager')){await sb.auth.signOut();login('Manager or Admin access is required.');return;}
  state.role=p&&p.role==='admin'?'Admin':'Manager';await load();
 }catch(e){view.innerHTML='<section class="ss-panel"><h2>Staff &amp; Shifts unavailable</h2><p class="ss-muted">'+esc(e.message)+'</p></section>';}
}
async function invoke(body){
 var r=await sb.functions.invoke('pos-staff-admin',{body:body});
 if(r.error){var detail=r.data&&r.data.error;throw new Error(detail||r.error.message||'Staff management request failed.');}
 if(r.data&&r.data.error)throw new Error(r.data.error);
 return r.data;
}
async function load(){
 var r=await Promise.all([call('pos_list_staff_with_id',{}),data(sb.from('pos_register_sessions').select('id,cashier_id,opening_cash,closing_cash,expected_cash,cash_difference,opened_at,closed_at,status').order('opened_at',{ascending:false}).limit(100))]);
 state.staff=r[0]||[];state.shifts=r[1]||[];render();
}
function render(){
 var admin=state.role==='Admin';
 view.innerHTML='<div class="ss-msg" id="ss-message" hidden></div>'+(admin?'<section class="ss-panel"><h2>Create POS staff login</h2><p class="ss-muted">Admin creates a separate Staff ID and temporary password. The staff member must change the password at first login. This does not create a storefront customer login.</p><form id="ss-form" class="ss-form"><label>Staff ID *<input id="ss-code" inputmode="numeric" pattern="[0-9]{4,12}" minlength="4" maxlength="12" placeholder="3040" required></label><label>Staff name *<input id="ss-name" maxlength="120" placeholder="Arun" required></label><label>POS role<select id="ss-role"><option value="cashier">Cashier</option><option value="manager">Manager</option></select></label><label>Temporary password *<input id="ss-password" type="password" minlength="8" maxlength="72" autocomplete="new-password" required></label><div><button class="ss-btn">Create staff login</button></div></form></section>':'')+'<section class="ss-panel"><h2>POS staff roster</h2><div class="ss-table-wrap"><table id="ss-staff"><thead><tr><th>STAFF ID</th><th>NAME</th><th>ROLE</th><th>STATUS</th><th>CREATED</th><th>ACTION</th></tr></thead><tbody>'+(state.staff.length?state.staff.map(function(s){return '<tr><td><strong>'+esc(s.staff_code||'—')+'</strong></td><td>'+esc(s.display_name||'—')+'</td><td>'+esc(s.staff_role)+'</td><td><span class="ss-status '+(s.active?'':'off')+'">'+(s.active?'Active':'Inactive')+'</span></td><td>'+esc(new Date(s.created_at).toLocaleDateString())+'</td><td>'+(admin?'<button class="ss-btn light" data-toggle="'+esc(s.staff_code)+'" data-active="'+(!s.active)+'">'+(s.active?'Deactivate':'Activate')+'</button> <button class="ss-btn light" data-reset="'+esc(s.staff_code)+'">Reset password</button>':'—')+'</td></tr>';}).join(''):'<tr><td colspan="6">No POS staff accounts created yet.</td></tr>')+'</tbody></table></div></section><section class="ss-panel"><h2>Register shifts</h2><p class="ss-muted">Shift opening/closing and cash reconciliation are performed by the cashier in POS Billing. This view is for management oversight.</p><div class="ss-table-wrap"><table id="ss-shifts"><thead><tr><th>STAFF</th><th>OPENED</th><th>STATUS</th><th>OPENING CASH</th><th>EXPECTED CASH</th><th>COUNTED CASH</th><th>DIFFERENCE</th><th>CLOSED</th></tr></thead><tbody>'+(state.shifts.length?state.shifts.map(function(x){var s=state.staff.find(function(y){return y.user_id===x.cashier_id;});return '<tr><td>'+esc(s?s.display_name||s.staff_code:x.cashier_id)+'</td><td>'+esc(new Date(x.opened_at).toLocaleString())+'</td><td><span class="ss-status '+(x.status==='open'?'':'off')+'">'+esc(x.status)+'</span></td><td>'+money(x.opening_cash)+'</td><td>'+(x.expected_cash==null?'—':money(x.expected_cash))+'</td><td>'+(x.closing_cash==null?'—':money(x.closing_cash))+'</td><td>'+(x.cash_difference==null?'—':money(x.cash_difference))+'</td><td>'+(x.closed_at?esc(new Date(x.closed_at).toLocaleString()):'—')+'</td></tr>';}).join(''):'<tr><td colspan="8">No register shifts recorded.</td></tr>')+'</tbody></table></div><div class="ss-warning">Cashiers see only their own register session and cannot access product cost, GP or margin information.</div></section>';
 if(admin){$('#ss-form').onsubmit=createStaff;$('#ss-staff').onclick=staffAction;}
}
async function createStaff(e){
 e.preventDefault();var code=$('#ss-code').value.trim(),name=$('#ss-name').value.trim(),password=$('#ss-password').value;
 if(!/^[0-9]{4,12}$/.test(code)){message('Staff ID must contain 4 to 12 digits.','error');return;}
 if(password.length<8){message('Temporary password must be at least 8 characters.','error');return;}
 var button=e.submitter;if(button)button.disabled=true;
 try{await invoke({action:'create',staff_id:code,display_name:name,staff_role:$('#ss-role').value,temporary_password:password});$('#ss-form').reset();await load();message('Staff account created. Give the Staff ID and temporary password directly to the staff member.','success');}
 catch(x){message(x.message,'error');}finally{if(button)button.disabled=false;}
}
async function staffAction(e){
 var b=e.target.closest('[data-toggle],[data-reset]');if(!b)return;var code=b.dataset.toggle||b.dataset.reset;
 if(b.dataset.toggle){var active=b.dataset.active==='true';if(!confirm((active?'Activate':'Deactivate')+' Staff ID '+code+'?'))return;try{await invoke({action:'set_active',staff_id:code,active:active});await load();message('Staff status updated.','success');}catch(x){message(x.message,'error');}return;}
 var password=window.prompt('Enter a new temporary password (8 to 72 characters) for Staff ID '+code+'.');if(password===null)return;
 if(password.length<8||password.length>72){message('Temporary password must be 8 to 72 characters.','error');return;}
 try{await invoke({action:'reset_password',staff_id:code,temporary_password:password});message('Password reset. The staff member must change it at next login.','success');}catch(x){message(x.message,'error');}
}
document.addEventListener('DOMContentLoaded',function(){
 var nav=$('#nav');if(nav)nav.addEventListener('click',function(e){var b=e.target.closest('button[data-page]');if(!b)return;if(b.dataset.page==='Purchase & GRN')location.href='purchase-grn.html';else if(b.dataset.page==='Stock Out')location.href='stock-out.html';else if(b.dataset.page==='Aging Stock')location.href='aging-stock.html';else if(b.dataset.page==='Stock Movement')location.href='stock-movement.html';else if(b.dataset.page==='Suppliers')location.href='suppliers.html';else if(b.dataset.page==='Product Register')location.href='product-register.html';else if(b.dataset.page==='POS Billing')location.href='pos-billing.html';else if(b.dataset.page==='Settings')location.href='settings.html';else if(b.dataset.page==='Purchase History')location.href='purchase-history.html';else if(b.dataset.page==='Reports & GP')location.href='reports.html';else if(b.dataset.page!=='Staff & Shifts')location.href='index.html';});
 boot();
});
})();