(function(){
'use strict';
var $=function(s,r){return (r||document).querySelector(s);};
var esc=function(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});};
var state={products:[],batches:[],role:null};
var view=$('#view');
async function data(q){var r=await q;if(r.error)throw r.error;return r.data;}
async function boot(){
 try{
  var sr=await sb.auth.getSession(),session=sr.data.session;if(!session){login();return;}
  var p=await data(sb.from('profiles').select('role').eq('id',session.user.id).maybeSingle());
  var s=await data(sb.from('pos_staff').select('staff_role,active').eq('user_id',session.user.id).maybeSingle());
  if(!(p&&p.role==='admin')&&!(s&&s.active&&s.staff_role==='manager')){await sb.auth.signOut();login('Manager or admin access is required.');return;}
  state.role=p&&p.role==='admin'?'Admin':'Manager';await load();
 }catch(e){view.innerHTML='<section class="ag-panel"><h2>Aging Stock is not ready</h2><p class="ag-muted">'+esc(e.message)+'</p><p class="ag-muted">The reviewed POS schema and manager read policies must be installed before this report is available.</p></section>';}
}
function login(error){
 view.innerHTML='<section class="ag-panel" style="max-width:430px;margin:40px auto"><h2>Aging Stock access</h2><p class="ag-muted">Sign in with an authorized manager or admin account.</p><form id="ag-login"><p><input name="email" type="email" placeholder="Email" required></p><p><input name="password" type="password" placeholder="Password" required></p><button class="ag-btn">Sign in</button></form><p class="ag-muted" id="ag-login-error">'+esc(error||'')+'</p></section>';
 $('#ag-login').onsubmit=async function(e){e.preventDefault();var f=new FormData(e.currentTarget);try{var r=await sb.auth.signInWithPassword({email:f.get('email'),password:f.get('password')});if(r.error)throw r.error;await boot();}catch(x){$('#ag-login-error').textContent=x.message;}};
}
async function load(){
 var r=await Promise.all([data(sb.from('products').select('id,name,sku,quantity,reserved_quantity,purchase_price,fulfillment_type').eq('fulfillment_type','own_stock').order('name').limit(2000)),data(sb.from('inventory_batches').select('id,product_id,grn_posted_at,remaining_quantity,unit_cost').gt('remaining_quantity',0).order('grn_posted_at'))]);
 state.products=r[0]||[];state.batches=r[1]||[];render();
}
function render(keepFocus){
 var focusState=null;if(keepFocus&&$('#ag-search'))focusState={value:$('#ag-search').value,start:$('#ag-search').selectionStart,end:$('#ag-search').selectionEnd};
 var batchMap={},today=Date.now(),tot={q:0,b0:0,b31:0,b61:0,b90:0,legacy:0};
 state.batches.forEach(function(b){var id=b.product_id;if(!batchMap[id])batchMap[id]={b0:0,b31:0,b61:0,b90:0,total:0};var age=Math.max(0,Math.floor((today-new Date(b.grn_posted_at).getTime())/86400000)),q=Number(b.remaining_quantity)||0;var k=age<=30?'b0':age<=60?'b31':age<=90?'b61':'b90';batchMap[id][k]+=q;batchMap[id].total+=q;});
 var rows=state.products.map(function(p){var a=batchMap[p.id]||{b0:0,b31:0,b61:0,b90:0,total:0};var legacy=Math.max(0,Number(p.quantity)-a.total);return {p:p,a:a,legacy:legacy,available:Math.max(0,p.quantity-p.reserved_quantity)};});
 var q=$('#ag-search')?$('#ag-search').value.trim().toLowerCase():'',filter=$('#ag-filter')?$('#ag-filter').value:'all';
 rows=rows.filter(function(x){var name=(x.p.name+' '+(x.p.sku||'')).toLowerCase();if(q&&!name.includes(q))return false;if(filter==='90'&&!x.a.b90)return false;if(filter==='legacy'&&!x.legacy)return false;return true;});
 state.products.forEach(function(p){tot.q+=Number(p.quantity)||0;var a=batchMap[p.id]||{b0:0,b31:0,b61:0,b90:0,total:0};tot.b0+=a.b0;tot.b31+=a.b31;tot.b61+=a.b61;tot.b90+=a.b90;tot.legacy+=Math.max(0,Number(p.quantity)-a.total);});
 view.innerHTML='<section class="ag-panel"><h2>Inventory aging</h2><p class="ag-muted">FIFO receipt-layer ageing. Only posted GRNs create dated batches. Existing stock without reliable receipt history stays Legacy / Unaged; no historical dates are invented.</p><div class="ag-cards"><div class="ag-card"><small>On-hand units</small><strong>'+tot.q+'</strong></div><div class="ag-card"><small>0–30 days</small><strong>'+tot.b0+'</strong></div><div class="ag-card"><small>31–60 days</small><strong>'+tot.b31+'</strong></div><div class="ag-card"><small>61–90 days</small><strong>'+tot.b61+'</strong></div><div class="ag-card"><small>90+ / legacy</small><strong>'+(tot.b90+tot.legacy)+'</strong></div></div><div class="ag-toolbar"><input id="ag-search" placeholder="Search product or SKU" value="'+esc(q)+'"><select id="ag-filter"><option value="all">All products</option><option value="90" '+(filter==='90'?'selected':'')+'>Has 90+ day stock</option><option value="legacy" '+(filter==='legacy'?'selected':'')+'>Has legacy / unaged stock</option></select><button class="ag-btn" id="ag-refresh">Refresh</button></div><div class="ag-table-wrap"><table id="ag-table"><thead><tr><th>PRODUCT</th><th>ON HAND</th><th>RESERVED</th><th>AVAILABLE</th><th>0–30 DAYS</th><th>31–60 DAYS</th><th>61–90 DAYS</th><th>90+ DAYS</th><th>LEGACY / UNAGED</th></tr></thead><tbody>'+ (rows.length?rows.map(function(x){return '<tr><td><strong>'+esc(x.p.name)+'</strong><small>'+esc(x.p.sku||'No SKU')+'</small></td><td>'+x.p.quantity+'</td><td>'+x.p.reserved_quantity+'</td><td>'+x.available+'</td><td>'+x.a.b0+'</td><td>'+x.a.b31+'</td><td>'+x.a.b61+'</td><td>'+x.a.b90+'</td><td>'+x.legacy+'</td></tr>';}).join(''):'<tr><td class="ag-empty" colspan="9">No products match this filter.</td></tr>')+'</tbody></table></div></section>';
 $('#ag-search').oninput=function(){render(true);};$('#ag-filter').onchange=function(){render();};if(focusState){var si=$('#ag-search');si.focus();si.setSelectionRange(focusState.start,focusState.end);}
 $('#ag-refresh').onclick=async function(){try{await load();}catch(e){view.insertAdjacentHTML('afterbegin','<div class="ag-warning">'+esc(e.message)+'</div>');}};
}
document.addEventListener('DOMContentLoaded',function(){var nav=$('#nav');if(nav)nav.addEventListener('click',function(e){var b=e.target.closest('button[data-page]');if(!b)return;if(b.dataset.page==='Purchase & GRN')location.href='purchase-grn.html';else if(b.dataset.page==='Stock Out')location.href='stock-out.html';else if(b.dataset.page==='Stock Movement')location.href='stock-movement.html';else if(b.dataset.page==='Suppliers')location.href='suppliers.html';else if(b.dataset.page==='Product Register')location.href='product-register.html';else if(b.dataset.page==='POS Billing')location.href='pos-billing.html';else if(b.dataset.page==='Settings')location.href='settings.html';else if(b.dataset.page==='Staff & Shifts')location.href='staff-shifts.html';else if(b.dataset.page==='Reports & GP')location.href='reports.html';else if(b.dataset.page==='Reports & GP')location.href='reports.html';else if(b.dataset.page==='Purchase History')location.href='purchase-history.html';else if(b.dataset.page==='Reports & GP')location.href='reports.html';else if(b.dataset.page==='Purchase History')location.href='purchase-history.html';else if(b.dataset.page==='Reports & GP')location.href='reports.html';else if(b.dataset.page!=='Aging Stock')location.href='index.html';});boot();});
})();