(function(){
'use strict';
var $=function(s,r){return (r||document).querySelector(s);};
var esc=function(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});};
var state={products:[],movements:[]},view=$('#view');
async function data(q){var r=await q;if(r.error)throw r.error;return r.data;}
async function boot(){
 try{var sr=await sb.auth.getSession(),session=sr.data.session;if(!session){login();return;}
 var p=await data(sb.from('profiles').select('role').eq('id',session.user.id).maybeSingle());
 var s=await data(sb.from('pos_staff').select('staff_role,active').eq('user_id',session.user.id).maybeSingle());
 if(!(p&&p.role==='admin')&&!(s&&s.active&&s.staff_role==='manager')){await sb.auth.signOut();login('Manager or admin access is required.');return;}
 await refresh();
 }catch(e){view.innerHTML='<div class="sm-panel"><h2>Movement history unavailable</h2><p class="sm-muted">'+esc(e.message)+'</p><p class="sm-muted">Manager read access to the inventory ledger is included in the POS draft schema.</p></div>';}
}
function login(error){view.innerHTML='<div class="sm-panel" style="max-width:420px;margin:40px auto"><h2>Inventory access</h2><form id="sm-login"><p><input name="email" type="email" placeholder="Email" required></p><p><input name="password" type="password" placeholder="Password" required></p><button class="sm-btn">Sign in</button></form><p class="sm-muted" id="sm-login-error">'+esc(error||'')+'</p></div>';$('#sm-login').onsubmit=async function(e){e.preventDefault();var f=new FormData(e.currentTarget);try{var r=await sb.auth.signInWithPassword({email:f.get('email'),password:f.get('password')});if(r.error)throw r.error;await boot();}catch(x){$('#sm-login-error').textContent=x.message;}};}
async function refresh(){
 var r=await Promise.all([data(sb.from('products').select('id,name,sku').order('name').limit(2000)),data(sb.from('inventory_movements').select('id,product_id,movement_type,quantity_change,reserved_change,quantity_after,reserved_after,reason,order_id,created_by,created_at').order('created_at',{ascending:false}).limit(500))]);
 state.products=r[0]||[];state.movements=r[1]||[];render();
}
function render(keepFocus){
 var focusState=null;if(keepFocus&&$('#sm-search'))focusState={start:$('#sm-search').selectionStart,end:$('#sm-search').selectionEnd};
 var search=$('#sm-search')?$('#sm-search').value.trim().toLowerCase():'',type=$('#sm-type')?$('#sm-type').value:'all';
 var map={};state.products.forEach(function(p){map[p.id]=p;});
 var rows=state.movements.filter(function(m){var p=map[m.product_id],txt=((p&&p.name)||'')+' '+((p&&p.sku)||'')+' '+(m.reason||'');return (!search||txt.toLowerCase().includes(search))&&(type==='all'||m.movement_type===type);});
 view.innerHTML='<section class="sm-panel"><h2>Inventory movement ledger</h2><p class="sm-muted">Read-only audit trail for stock, reservation and operational changes. Newest movements appear first.</p><div class="sm-toolbar"><input id="sm-search" placeholder="Search product, SKU or reason" value="'+esc(search)+'"><select id="sm-type"><option value="all">All movement types</option>'+['purchase','pos_sale','sale','stock_out','return','in','out','adjust','reserve','release','reversal'].map(function(x){return '<option value="'+x+'" '+(type===x?'selected':'')+'>'+x.replace(/_/g,' ')+'</option>';}).join('')+'</select><button class="sm-btn" id="sm-refresh">Refresh</button></div><div class="sm-table-wrap"><table id="sm-table"><thead><tr><th>DATE / TIME</th><th>PRODUCT</th><th>TYPE</th><th>STOCK CHANGE</th><th>RESERVED CHANGE</th><th>STOCK AFTER</th><th>RESERVED AFTER</th><th>REFERENCE / REASON</th></tr></thead><tbody>'+ (rows.length?rows.map(function(m){var p=map[m.product_id]||{};return '<tr><td>'+esc(new Date(m.created_at).toLocaleString())+'</td><td><strong>'+esc(p.name||'Product')+'</strong><small>'+esc(p.sku||m.product_id)+'</small></td><td><span class="sm-tag">'+esc(m.movement_type.replace(/_/g,' '))+'</span></td><td class="'+(m.quantity_change>=0?'sm-positive':'sm-negative')+'">'+(m.quantity_change>0?'+':'')+m.quantity_change+'</td><td>'+(m.reserved_change>0?'+':'')+m.reserved_change+'</td><td>'+m.quantity_after+'</td><td>'+m.reserved_after+'</td><td>'+esc(m.reason||'—')+(m.order_id?'<small>Order '+esc(m.order_id)+'</small>':'')+'</td></tr>';}).join(''):'<tr><td colspan="8">No movements match the filter.</td></tr>')+'</tbody></table></div><p class="sm-muted">Showing up to the latest 500 movements. Older ledger entries remain in the database.</p></section>';
 $('#sm-search').oninput=function(){render(true);};$('#sm-type').onchange=function(){render();};if(focusState){var si=$('#sm-search');si.focus();si.setSelectionRange(focusState.start,focusState.end);}
 $('#sm-refresh').onclick=async function(){try{await refresh();}catch(e){view.insertAdjacentHTML('afterbegin','<div class="sm-error">'+esc(e.message)+'</div>');}};
}
document.addEventListener('DOMContentLoaded',function(){var nav=$('#nav');if(nav)nav.addEventListener('click',function(e){var b=e.target.closest('button[data-page]');if(!b)return;if(b.dataset.page==='Purchase & GRN')location.href='purchase-grn.html';else if(b.dataset.page==='Stock Out')location.href='stock-out.html';else if(b.dataset.page==='Aging Stock')location.href='aging-stock.html';else if(b.dataset.page==='Suppliers')location.href='suppliers.html';else if(b.dataset.page==='Product Register')location.href='product-register.html';else if(b.dataset.page==='POS Billing')location.href='pos-billing.html';else if(b.dataset.page==='Settings')location.href='settings.html';else if(b.dataset.page==='Staff & Shifts')location.href='staff-shifts.html';else if(b.dataset.page!=='Stock Movement')location.href='index.html';});boot();});
})();