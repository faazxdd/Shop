(function(){
'use strict';
var $=function(s,r){return (r||document).querySelector(s);};
var esc=function(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});};
var money=function(n){return 'AED '+Number(n||0).toFixed(2);};
var state={user:null,role:null,products:[],selected:null};
var view=$('#view');
function msg(t,k){var e=$('#so-message');if(e){e.className='so-message '+(k||'');e.textContent=t;e.hidden=false;}}
function err(e){msg(e&&e.message||'Request failed.','error');}
async function data(q){var r=await q;if(r.error)throw r.error;return r.data;}
async function call(n,a){return data(sb.rpc(n,a));}
async function boot(){
 try{
  var sr=await sb.auth.getSession(),session=sr.data.session;
  if(!session){login();return;}state.user=session.user;
  var p=await data(sb.from('profiles').select('role').eq('id',session.user.id).maybeSingle());
  var s=await data(sb.from('pos_staff').select('staff_role,active').eq('user_id',session.user.id).maybeSingle());
  if(!(p&&p.role==='admin')&&!(s&&s.active&&s.staff_role==='manager')){await sb.auth.signOut();login('Manager or admin access is required.');return;}
  state.role=p&&p.role==='admin'?'Admin':'Manager';
  await loadMasters();shell();
 }catch(e){view.innerHTML='<section class="so-panel"><h2>Stock Out is not ready</h2><p class="so-muted">'+esc(e.message)+'</p><p class="so-muted">The reviewed POS schema and stock-out RPC must be installed before this module can be used.</p></section>';}
}
function login(error){
 view.innerHTML='<section class="so-panel" style="max-width:430px;margin:40px auto"><h2>Stock-out access</h2><p class="so-muted">Sign in with an authorized FZ POS manager or admin account.</p><form id="so-login" class="so-form" style="grid-template-columns:1fr"><label>Email<input name="email" type="email" required autocomplete="username"></label><label>Password<input name="password" type="password" required autocomplete="current-password"></label><button class="so-btn">Sign in</button></form><p class="so-muted" id="so-login-error">'+esc(error||'')+'</p></section>';
 $('#so-login').onsubmit=async function(e){e.preventDefault();var f=new FormData(e.currentTarget);try{var r=await sb.auth.signInWithPassword({email:f.get('email'),password:f.get('password')});if(r.error)throw r.error;await boot();}catch(x){$('#so-login-error').textContent=x.message;}};
}
async function loadMasters(){
 state.products=await data(sb.from('products').select('id,name,sku,barcode,quantity,reserved_quantity,fulfillment_type').eq('fulfillment_type','own_stock').order('name').limit(2000));
}
function shell(){
 view.innerHTML='<div class="so-message" id="so-message" hidden></div><div class="so-grid"><section class="so-panel"><h2>Record stock out</h2><p class="so-muted">Remove damaged, expired, missing, internal-use or supplier-return stock. The server checks reserved quantity and consumes FIFO batches before legacy/unaged stock.</p><form id="so-form" class="so-form"><label class="wide">Product / barcode / SKU<select id="so-product" required><option value="">Select product</option>'+state.products.map(function(p){return '<option value="'+esc(p.id)+'">'+esc(p.name)+' · '+esc(p.sku||p.barcode||'No SKU')+'</option>';}).join('')+'</select></label><div class="so-stats wide"><div class="so-stat"><small>On hand</small><strong id="so-onhand">—</strong></div><div class="so-stat"><small>Reserved</small><strong id="so-reserved">—</strong></div><div class="so-stat"><small>Available</small><strong id="so-available">—</strong></div></div><label>Quantity<input id="so-qty" type="number" min="1" step="1" required></label><label>Reason<select id="so-reason" required><option value="">Choose reason</option><option value="damaged">Damaged</option><option value="expired">Expired</option><option value="missing">Missing</option><option value="internal_use">Internal use</option><option value="supplier_return">Supplier return</option><option value="other">Other</option></select></label><label class="wide">Notes / reference<textarea id="so-notes" rows="3" maxlength="1000" placeholder="Optional details"></textarea></label><div class="so-actions wide"><button class="so-btn" id="so-submit">Post stock out</button><span class="so-muted">Posting is permanent and audited.</span></div></form></section><section class="so-panel"><h2>Stock-out controls</h2><p class="so-muted">A stock-out cannot reduce physical quantity below reserved quantity. Posted records cannot be edited or deleted. Any correction must be recorded as a new authorized movement.</p><p class="so-muted">FIFO receipt batches are reduced oldest first. Legacy stock with no receipt history is tracked separately and remains unaged.</p><p class="so-muted">Dropshipping products are excluded.</p><button class="so-btn" id="so-refresh" type="button">Refresh products &amp; history</button></section></div><section class="so-panel"><h2>Recent stock-out history</h2><div class="so-table-wrap"><table id="so-history"><thead><tr><th>DATE</th><th>PRODUCT</th><th>QTY</th><th>REASON</th><th>NOTES</th></tr></thead><tbody><tr><td colspan="5">Loading…</td></tr></tbody></table></div></section>';
 $('#so-product').onchange=selectProduct;
 $('#so-form').onsubmit=submit;
 $('#so-refresh').onclick=async function(){try{await loadMasters();var selected=$('#so-product').value;renderProducts();$('#so-product').value=selected;selectProduct();await history();msg('Products and history refreshed.','success');}catch(e){err(e);}};
 renderProducts();selectProduct();history();
}
function renderProducts(){var el=$('#so-product'),v=el.value;el.innerHTML='<option value="">Select product</option>'+state.products.map(function(p){return '<option value="'+esc(p.id)+'">'+esc(p.name)+' · '+esc(p.sku||p.barcode||'No SKU')+'</option>';}).join('');if(v)el.value=v;}
function selectProduct(){var p=state.products.find(function(x){return x.id===$('#so-product').value;});state.selected=p||null;$('#so-onhand').textContent=p?p.quantity:'—';$('#so-reserved').textContent=p?p.reserved_quantity:'—';$('#so-available').textContent=p?Math.max(0,p.quantity-p.reserved_quantity):'—';$('#so-qty').max=p?Math.max(0,p.quantity-p.reserved_quantity):0;}
async function submit(e){
 e.preventDefault();var p=state.selected,qty=Number($('#so-qty').value),reason=$('#so-reason').value,notes=$('#so-notes').value.trim();
 try{
  if(!p)throw Error('Select a product first.');
  if(!Number.isInteger(qty)||qty<1||qty>p.quantity-p.reserved_quantity)throw Error('Quantity must be within available stock; reserved units are protected.');
  if(!reason)throw Error('Choose a stock-out reason.');
  if(!confirm('Post stock out of '+qty+' unit(s) for '+p.name+'? This creates a permanent stock movement.'))return;
  $('#so-submit').disabled=true;
  var r=await call('pos_record_stock_out',{p_product_id:p.id,p_quantity:qty,p_reason:reason,p_notes:notes||null});
  msg('Stock out posted. '+r.quantity_removed+' unit(s) removed; '+r.fifo_batch_units_removed+' FIFO and '+r.legacy_unaged_units_removed+' legacy/unaged. Stock now '+r.quantity_after+'.','success');
  await loadMasters();renderProducts();$('#so-product').value=p.id;selectProduct();$('#so-qty').value='';$('#so-reason').value='';$('#so-notes').value='';await history();
 }catch(x){err(x);}finally{$('#so-submit').disabled=false;}
}
async function history(){
 try{
  var rows=await data(sb.from('pos_stock_outs').select('id,product_id,quantity,reason,notes,created_at').order('created_at',{ascending:false}).limit(100));
  var byId={};state.products.forEach(function(p){byId[p.id]=p.name;});
  $('#so-history tbody').innerHTML=rows.length?rows.map(function(x){return '<tr><td>'+esc(new Date(x.created_at).toLocaleString())+'</td><td>'+esc(byId[x.product_id]||'Product')+'</td><td>'+esc(x.quantity)+'</td><td>'+esc(x.reason.replace(/_/g,' '))+'</td><td>'+esc(x.notes||'—')+'</td></tr>';}).join(''):'<tr><td colspan="5">No stock-out records yet.</td></tr>';
 }catch(e){$('#so-history tbody').innerHTML='<tr><td colspan="5">'+esc(e.message)+'</td></tr>';}
}
document.addEventListener('DOMContentLoaded',function(){var nav=$('#nav');if(nav)nav.addEventListener('click',function(e){var b=e.target.closest('button[data-page]');if(!b)return;if(b.dataset.page==='Purchase & GRN')location.href='purchase-grn.html';else if(b.dataset.page==='Aging Stock')location.href='aging-stock.html';else if(b.dataset.page==='Stock Movement')location.href='stock-movement.html';else if(b.dataset.page==='Suppliers')location.href='suppliers.html';else if(b.dataset.page==='Product Register')location.href='product-register.html';else if(b.dataset.page==='POS Billing')location.href='pos-billing.html';else if(b.dataset.page==='Settings')location.href='settings.html';else if(b.dataset.page==='Staff & Shifts')location.href='staff-shifts.html';else if(b.dataset.page==='Reports & GP')location.href='reports.html';else if(b.dataset.page==='Reports & GP')location.href='reports.html';else if(b.dataset.page==='Purchase History')location.href='purchase-history.html';else if(b.dataset.page==='Reports & GP')location.href='reports.html';else if(b.dataset.page==='Purchase History')location.href='purchase-history.html';else if(b.dataset.page==='Reports & GP')location.href='reports.html';else if(b.dataset.page!=='Stock Out')location.href='index.html';});boot();});
})();