/* FZ POS Purchase & GRN — authenticated manager/admin UI.
   All stock mutations are server-side RPC calls; this page never writes stock directly. */
(function(){
'use strict';
var $=function(s,r){return (r||document).querySelector(s);};
var esc=function(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});};
var money=function(n){return 'AED '+Number(n||0).toFixed(2);};
var today=function(){var d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');};
var state={user:null,role:null,suppliers:[],products:[],invoiceId:null,invoice:null,invoiceLocked:false,lines:[],grns:[]};
var view=$('#view');
function message(msg,type){var el=$('#pos-message');if(!el)return;el.className='pos-message '+(type||'info');el.textContent=msg;el.hidden=false;}
function clearMessage(){var el=$('#pos-message');if(el){el.hidden=true;el.textContent='';}}
async function data(p){var r=await p;if(r.error)throw r.error;return r.data;}
async function call(name,args){return data(sb.rpc(name,args));}
function busy(on){document.querySelectorAll('[data-busy]').forEach(function(b){b.disabled=on;});}
function login(){
 view.innerHTML='<div class="pos-login"><div class="pos-login-card"><div class="pos-logo">FZ <span>POS</span></div><h2>Purchasing access</h2><p class="pos-muted">Sign in with an authorized FZ POS manager or admin account.</p><form id="pos-login-form"><label>Email<input name="email" type="email" autocomplete="username" required></label><label>Password<input name="password" type="password" autocomplete="current-password" required></label><button class="pos-btn pos-btn-dark" type="submit">Sign in</button><p id="pos-login-error" class="pos-error" aria-live="polite"></p></form></div></div>';
 $('#pos-login-form').addEventListener('submit',async function(e){e.preventDefault();var f=new FormData(e.currentTarget),b=e.currentTarget.querySelector('button');b.disabled=true;try{var r=await sb.auth.signInWithPassword({email:f.get('email'),password:f.get('password')});if(r.error)throw r.error;await boot();}catch(err){$('#pos-login-error').textContent=err.message||'Sign in failed';b.disabled=false;}});
}
async function boot(){
 try{
  var sr=await sb.auth.getSession(),session=sr.data.session;if(!session){login();return;}state.user=session.user;
  var pair=await Promise.all([sb.from('profiles').select('role').eq('id',session.user.id).maybeSingle(),sb.from('pos_staff').select('staff_role,active').eq('user_id',session.user.id).maybeSingle()]);
  var admin=pair[0].data&&pair[0].data.role==='admin',manager=pair[1].data&&pair[1].data.active&&pair[1].data.staff_role==='manager';
  if(!admin&&!manager){await sb.auth.signOut();login();$('#pos-login-error').textContent='This account is not authorized for purchasing management.';return;}
  state.role=admin?'Admin':'Manager';await masters();shell();
 }catch(err){view.innerHTML='<div class="pos-login"><div class="pos-login-card"><h2>FZ POS setup is not ready</h2><p class="pos-muted">'+esc(err.message||'Could not load permissions')+'</p><p class="pos-error">The draft database schema and RPCs must be installed and tested in staging first. This page has not changed stock.</p><button class="pos-btn pos-btn-light" onclick="location.reload()">Retry</button></div></div>';}
}
async function masters(){
 var r=await Promise.all([data(sb.from('suppliers').select('id,name,active').eq('active',true).order('name').limit(500)),data(sb.from('products').select('id,sku,name,barcode,purchase_price,fulfillment_type').eq('fulfillment_type','own_stock').order('name').limit(1000))]);
 state.suppliers=r[0]||[];state.products=r[1]||[];
}
function shell(){
 view.innerHTML='<div class="pos-page-head"><div><p class="pos-eyebrow">PURCHASING / INVENTORY</p><h2>Purchase &amp; GRN</h2><p class="pos-muted">Supplier invoice → actual receipt → verification → controlled stock posting.</p></div><div class="pos-user"><span>'+esc(state.user.email)+' · '+state.role+'</span><button class="pos-btn pos-btn-light" id="pos-signout">Sign out</button></div></div><div id="pos-message" class="pos-message" role="status" hidden></div><div class="pos-workflow"><span>1 · Invoice draft</span><i>→</i><span>2 · Receive goods</span><i>→</i><span>3 · Verify</span><i>→</i><span>4 · Post GRN</span></div><div class="pos-tabs"><button class="pos-tab active" data-tab="invoice">Purchase invoice</button><button class="pos-tab" data-tab="history">Invoice history</button></div><div id="pos-workspace"></div>';
 $('#pos-signout').onclick=async function(){await sb.auth.signOut();location.reload();};
 $('.pos-tabs').onclick=function(e){var b=e.target.closest('[data-tab]');if(!b)return;$('.pos-tab.active').classList.remove('active');b.classList.add('active');if(b.dataset.tab==='history')history();else invoiceForm();};
 invoiceForm();
}
function invoiceForm(){
 clearMessage();var edit=!!state.invoiceId,locked=!!state.invoiceLocked,w=$('#pos-workspace');
 w.innerHTML='<section class="pos-panel"><div class="pos-section-head"><div><h3>'+(edit?(locked?'Purchase invoice details':'Edit draft invoice'):'New purchase invoice')+'</h3><p class="pos-muted">Server recalculates line totals and validates the invoice amount.</p></div><button class="pos-btn pos-btn-light" id="pi-new">New invoice</button></div><div class="pos-form-grid"><label>Supplier<select id="pi-supplier" '+(locked?'disabled':'')+'><option value="">Choose supplier</option>'+state.suppliers.map(function(s){return '<option value="'+esc(s.id)+'">'+esc(s.name)+'</option>';}).join('')+'</select></label><label>Supplier invoice number<input id="pi-number" '+(locked?'disabled':'')+' maxlength="100" placeholder="INV-2026-001" value="'+esc(state.invoice&&state.invoice.invoice_number)+'"></label><label>Invoice date<input id="pi-date" '+(locked?'disabled':'')+' type="date" value="'+esc(state.invoice&&state.invoice.invoice_date||today())+'"></label><label>Received date<input id="pi-received" '+(locked?'disabled':'')+' type="date" value="'+esc(state.invoice&&state.invoice.received_date||today())+'"></label></div></section><section class="pos-panel"><div class="pos-section-head"><div><h3>Add invoice items</h3><p class="pos-muted">Barcode scanners that type into the keyboard field are supported.</p></div></div><div class="pos-line-entry"><label class="pos-product-search">Product / barcode<input id="pi-product" '+(locked?'disabled':'')+' list="pi-options" placeholder="Search or scan barcode"><datalist id="pi-options">'+state.products.map(function(p){return '<option value="'+esc(p.barcode||p.sku||p.name)+'">'+esc(p.name)+'</option>';}).join('')+'</datalist></label><label>Quantity<input id="pi-qty" '+(locked?'disabled':'')+' type="number" min="1" value="1"></label><label>Unit cost<input id="pi-cost" '+(locked?'disabled':'')+' type="number" min="0" step=".01" placeholder="0.00"></label><label>VAT %<input id="pi-vat" '+(locked?'disabled':'')+' type="number" min="0" max="100" step=".01" value="0"></label><button class="pos-btn pos-btn-dark" id="pi-add" '+(locked?'disabled':'')+'>Add item</button></div><p class="pos-hint">VAT defaults to 0%. Enter the actual rate printed on the supplier invoice; no tax rate is assumed.</p><div class="pos-table-wrap"><table class="pos-table"><thead><tr><th>Product</th><th>Qty</th><th>Cost</th><th>VAT</th><th>Total</th><th></th></tr></thead><tbody id="pi-lines"></tbody></table></div><div class="pos-total-row"><span>Subtotal <b id="pi-sub">AED 0.00</b></span><span>VAT <b id="pi-vat-total">AED 0.00</b></span><span class="pos-grand-total">Invoice total <b id="pi-total">AED 0.00</b></span></div><div class="pos-actions">'+(locked?'':'<button class="pos-btn pos-btn-dark" id="pi-save" data-busy>'+(edit?'Update draft':'Save invoice draft')+'</button><button class="pos-btn pos-btn-light" id="pi-clear">Clear items</button>')+'</div></section>'+(edit?'<section class="pos-panel"><h3>Goods receipt</h3><p class="pos-muted">Create a separate GRN for actual quantities delivered. Stock changes only after posting.</p><button class="pos-btn pos-btn-dark" id="pi-grn">Open GRN workspace</button></section>':'');
 if(state.invoice&&state.invoice.supplier_id)$('#pi-supplier').value=state.invoice.supplier_id;
 renderLines();
 if(!locked){$('#pi-add').onclick=addLine;$('#pi-save').onclick=saveInvoice;$('#pi-clear').onclick=function(){state.lines=[];renderLines();};}
 $('#pi-new').onclick=function(){state.invoiceId=null;state.invoice=null;state.invoiceLocked=false;state.lines=[];invoiceForm();};
 if(edit){$('#pi-grn').onclick=grnWorkspace;if(!state.lines.length)loadLines();}
}
async function loadLines(){
 try{var rows=await data(sb.from('purchase_invoice_lines').select('id,product_id,product_name_snapshot,barcode_snapshot,quantity_ordered,quantity_received,unit_cost,vat_rate').eq('invoice_id',state.invoiceId).order('created_at'));state.lines=rows.map(function(x){return {id:x.id,product_id:x.product_id,name:x.product_name_snapshot,barcode:x.barcode_snapshot,qty:x.quantity_ordered,cost:Number(x.unit_cost),vat:Number(x.vat_rate),received:Number(x.quantity_received)};});renderLines();}catch(e){message(e.message,'error');}
}
function findProduct(v){var q=String(v||'').trim().toLowerCase();if(!q)return null;return state.products.find(function(p){return [p.barcode,p.sku,p.name].some(function(x){return String(x||'').toLowerCase()===q;});})||state.products.find(function(p){return [p.barcode,p.sku,p.name].some(function(x){return String(x||'').toLowerCase().indexOf(q)>=0;});});}
function addLine(){
 var p=findProduct($('#pi-product').value);if(!p){message('Product not found. Register it first in Product Register.','error');return;}
 var qty=Number($('#pi-qty').value),cost=Number($('#pi-cost').value===''?p.purchase_price:$('#pi-cost').value),vat=Number($('#pi-vat').value);
 if(!Number.isInteger(qty)||qty<1||qty>1000000||!Number.isFinite(cost)||cost<0||!Number.isFinite(vat)||vat<0||vat>100){message('Enter valid quantity, unit cost and VAT.','error');return;}
 var line=state.lines.find(function(x){return x.product_id===p.id;});if(line){line.qty+=qty;line.cost=cost;line.vat=vat;}else state.lines.push({product_id:p.id,name:p.name,barcode:p.barcode||'',qty:qty,cost:cost,vat:vat,received:0});
 $('#pi-product').value='';$('#pi-qty').value='1';$('#pi-cost').value='';renderLines();clearMessage();
}
function renderLines(){
 var body=$('#pi-lines');if(!body)return;
 body.innerHTML=state.lines.length?state.lines.map(function(l,i){return '<tr><td><strong>'+esc(l.name)+'</strong><small>'+esc(l.barcode||'No barcode')+'</small></td><td>'+l.qty+'</td><td>'+money(l.cost)+'</td><td>'+Number(l.vat).toFixed(2)+'%</td><td>'+money(l.qty*l.cost*(1+l.vat/100))+'</td><td>'+(state.invoiceLocked?'':'<button class="pos-icon-btn" data-remove="'+i+'">×</button>')+'</td></tr>';}).join(''):'<tr><td colspan="6" class="pos-empty">No items added yet.</td></tr>';
 var sub=state.lines.reduce(function(s,l){return s+l.qty*l.cost;},0),vat=state.lines.reduce(function(s,l){return s+l.qty*l.cost*l.vat/100;},0);
 $('#pi-sub').textContent=money(sub);$('#pi-vat-total').textContent=money(vat);$('#pi-total').textContent=money(sub+vat);
 body.onclick=function(e){if(state.invoiceLocked)return;var b=e.target.closest('[data-remove]');if(b){state.lines.splice(Number(b.dataset.remove),1);renderLines();}};
}
async function saveInvoice(){
 try{
  if(!state.lines.length)throw Error('Add at least one product.');var supplier=$('#pi-supplier').value,number=$('#pi-number').value.trim(),date=$('#pi-date').value;
  if(!supplier||!number||!date)throw Error('Supplier, invoice number and date are required.');
  var total=state.lines.reduce(function(s,l){return s+l.qty*l.cost*(1+l.vat/100);},0),payload=state.lines.map(function(l){return {product_id:l.product_id,quantity_ordered:l.qty,unit_cost:l.cost,vat_rate:l.vat};});
  busy(true);var res=await call('pos_save_purchase_invoice',{p_invoice_id:state.invoiceId,p_supplier_id:supplier,p_invoice_number:number,p_invoice_date:date,p_received_date:$('#pi-received').value||null,p_lines:payload,p_invoice_total:Number(total.toFixed(2))});
  state.invoiceId=res.invoice_id;state.invoice={id:res.invoice_id,supplier_id:supplier,invoice_number:number,invoice_date:date,received_date:$('#pi-received').value,status:'draft',invoice_total:res.invoice_total};state.lines=[];
  message('Invoice draft saved. Total '+money(res.invoice_total)+'. Stock has not changed.','success');await loadLines();invoiceForm();
 }catch(e){message(e.message||'Could not save invoice.','error');}finally{busy(false);}
}
async function history(){
 clearMessage();var w=$('#pos-workspace');w.innerHTML='<section class="pos-panel"><div class="pos-section-head"><div><h3>Purchase invoice history</h3><p class="pos-muted">Draft, received, verified and posted invoices.</p></div><button class="pos-btn pos-btn-dark" id="pi-new-history">New invoice</button></div><div class="pos-table-wrap"><table class="pos-table"><thead><tr><th>Invoice</th><th>Supplier</th><th>Date</th><th>Total</th><th>Status</th><th></th></tr></thead><tbody id="pi-history"><tr><td colspan="6">Loading…</td></tr></tbody></table></div></section>';
 $('#pi-new-history').onclick=function(){$('.pos-tab[data-tab="invoice"]').click();state.invoiceId=null;state.invoice=null;state.lines=[];invoiceForm();};
 try{var rows=await data(sb.from('purchase_invoices').select('id,supplier_id,invoice_number,invoice_date,invoice_total,status,verification_status').order('created_at',{ascending:false}).limit(100));
 $('#pi-history').innerHTML=rows.length?rows.map(function(i){var s=state.suppliers.find(function(x){return x.id===i.supplier_id;});return '<tr><td><strong>'+esc(i.invoice_number)+'</strong></td><td>'+esc(s?s.name:'Supplier')+'</td><td>'+esc(i.invoice_date)+'</td><td>'+money(i.invoice_total)+'</td><td><span class="pos-status '+(i.status==='posted'?'ok':'pending')+'">'+esc(i.status)+' · '+esc(i.verification_status)+'</span></td><td><button class="pos-btn pos-btn-small" data-open="'+esc(i.id)+'">Open</button></td></tr>';}).join(''):'<tr><td colspan="6" class="pos-empty">No invoices found.</td></tr>';
 $('#pi-history').onclick=async function(e){var b=e.target.closest('[data-open]');if(b)await openInvoice(b.dataset.open);};
 }catch(e){message(e.message,'error');}
}
async function openInvoice(id){
 try{state.invoice=await data(sb.from('purchase_invoices').select('*').eq('id',id).single());state.invoiceId=id;var gs=await data(sb.from('purchase_grns').select('id').eq('purchase_invoice_id',id).limit(1));state.invoiceLocked=state.invoice.status!=='draft'||gs.length>0;state.lines=[];await loadLines();$('.pos-tab[data-tab="invoice"]').click();invoiceForm();}catch(e){message(e.message,'error');}
}
async function grnWorkspace(){
 if(!state.invoiceId){message('Save invoice first.','error');return;}clearMessage();
 try{
 var invoice=await data(sb.from('purchase_invoices').select('*').eq('id',state.invoiceId).single());state.invoice=invoice;
 var lines=await data(sb.from('purchase_invoice_lines').select('id,product_name_snapshot,quantity_ordered,quantity_received,unit_cost,vat_rate').eq('invoice_id',state.invoiceId).order('created_at'));
 var grns=await data(sb.from('purchase_grns').select('id,grn_number,received_date,is_final_delivery,status,verification_status,verification_notes').eq('purchase_invoice_id',state.invoiceId).order('created_at',{ascending:false}));
 state.grns=grns;var gl=grns.length?await data(sb.from('purchase_grn_lines').select('grn_id,purchase_invoice_line_id,quantity_received').in('grn_id',grns.map(function(g){return g.id;}))):[];
 var pending={},grnStatus={};grns.forEach(function(g){grnStatus[g.id]=g.status;});gl.forEach(function(x){if(['draft','verified'].includes(grnStatus[x.grn_id])){pending[x.purchase_invoice_line_id]=(pending[x.purchase_invoice_line_id]||0)+x.quantity_received;}});
 var w=$('#pos-workspace');
 w.innerHTML='<section class="pos-panel"><div class="pos-section-head"><div><h3>GRN workspace · '+esc(invoice.invoice_number)+'</h3><p class="pos-muted">'+esc(invoice.invoice_date)+' · Invoice total '+money(invoice.invoice_total)+' · '+esc(invoice.status)+'</p></div><button class="pos-btn pos-btn-light" id="grn-back">Back to invoice</button></div><div class="pos-table-wrap"><table class="pos-table"><thead><tr><th>Product</th><th>Ordered</th><th>Posted</th><th>Available</th><th>This delivery</th><th>Unit cost</th><th>VAT %</th></tr></thead><tbody id="grn-input">'+lines.map(function(l){var avail=Math.max(0,l.quantity_ordered-l.quantity_received-(pending[l.id]||0));return '<tr data-line="'+esc(l.id)+'"><td><strong>'+esc(l.product_name_snapshot)+'</strong></td><td>'+l.quantity_ordered+'</td><td>'+l.quantity_received+'</td><td>'+avail+'</td><td><input class="grn-qty" type="number" min="0" max="'+avail+'" value="0"></td><td><input class="grn-cost" type="number" min="0" step=".01" value="'+Number(l.unit_cost).toFixed(2)+'"></td><td><input class="grn-vat" type="number" min="0" max="100" step=".01" value="'+Number(l.vat_rate).toFixed(2)+'"></td></tr>';}).join('')+'</tbody></table></div><div class="pos-form-grid pos-grn-meta"><label>Received date<input id="grn-date" type="date" value="'+today()+'"></label><label>Delivery reference<input id="grn-ref" maxlength="150" placeholder="Delivery note reference"></label><label class="pos-check"><input id="grn-final" type="checkbox"> Final delivery</label></div><div class="pos-actions"><button class="pos-btn pos-btn-dark" id="grn-create" data-busy>Create GRN draft</button><span class="pos-hint">Draft GRN does not change stock.</span></div></section><section class="pos-panel"><h3>GRN history</h3><div id="grn-history">'+(grns.length?grns.map(function(g){return '<div class="grn-history-row"><div><strong>GRN #'+g.grn_number+'</strong><small>'+esc(g.received_date)+' · '+(g.is_final_delivery?'Final':'Partial')+'</small></div><span class="pos-status '+(g.status==='posted'?'ok':'pending')+'">'+esc(g.status)+' · '+esc(g.verification_status)+'</span><button class="pos-btn pos-btn-small" data-manage="'+esc(g.id)+'">Manage</button></div>';}).join(''):'<p class="pos-empty">No GRNs created yet.</p>')+'</div></section><section class="pos-panel" id="grn-manage"><h3>Verify &amp; post</h3><p class="pos-muted">Select a GRN to review, verify and post.</p></section>';
 $('#grn-back').onclick=invoiceForm;$('#grn-create').onclick=createGrn;$('#grn-history').onclick=function(e){var b=e.target.closest('[data-manage]');if(b)manageGrn(b.dataset.manage);};
 }catch(e){message(e.message,'error');}
}
async function createGrn(){
 try{
 var rows=[].slice.call($('#grn-input').querySelectorAll('tr[data-line]')).map(function(tr){return {invoice_line_id:tr.dataset.line,quantity_received:Number($('.grn-qty',tr).value),unit_cost_received:Number($('.grn-cost',tr).value),vat_rate_received:Number($('.grn-vat',tr).value)};}).filter(function(x){return x.quantity_received>0;});
 if(!rows.length)throw Error('Enter at least one received quantity.');
 rows.forEach(function(x){if(!Number.isInteger(x.quantity_received)||x.quantity_received<1||!Number.isFinite(x.unit_cost_received)||x.unit_cost_received<0||!Number.isFinite(x.vat_rate_received)||x.vat_rate_received<0||x.vat_rate_received>100)throw Error('Check quantity, cost and VAT values.');});
 busy(true);var r=await call('pos_create_grn',{p_invoice_id:state.invoiceId,p_received_date:$('#grn-date').value||today(),p_is_final_delivery:$('#grn-final').checked,p_supplier_delivery_reference:$('#grn-ref').value.trim()||null,p_lines:rows});
 message('GRN draft created. Stock has not changed.','success');await grnWorkspace();await manageGrn(r.grn_id);
 }catch(e){message(e.message||'Could not create GRN.','error');}finally{busy(false);}
}
async function manageGrn(id){
 try{
 var pair=await Promise.all([data(sb.from('purchase_grns').select('*').eq('id',id).single()),data(sb.from('purchase_grn_lines').select('purchase_invoice_line_id,quantity_received,unit_cost_received,vat_rate_received').eq('grn_id',id))]);
 var g=pair[0],lines=pair[1],ids=lines.map(function(x){return x.purchase_invoice_line_id;}),invlines=ids.length?await data(sb.from('purchase_invoice_lines').select('id,product_name_snapshot,unit_cost,vat_rate').in('id',ids)):[];
 var map={};invlines.forEach(function(x){map[x.id]=x;});
 $('#grn-manage').innerHTML='<div class="pos-section-head"><div><h3>GRN #'+g.grn_number+' · '+esc(g.status)+'</h3><p class="pos-muted">'+esc(g.received_date)+' · '+(g.is_final_delivery?'Final delivery':'Partial delivery')+'</p></div><span class="pos-status '+(g.status==='posted'?'ok':'pending')+'">'+esc(g.verification_status)+'</span></div><div class="pos-table-wrap"><table class="pos-table"><thead><tr><th>Product</th><th>Qty</th><th>Invoice cost</th><th>Received cost</th><th>Invoice VAT</th><th>Received VAT</th></tr></thead><tbody>'+lines.map(function(l){var x=map[l.purchase_invoice_line_id]||{};return '<tr><td>'+esc(x.product_name_snapshot||'Product')+'</td><td>'+l.quantity_received+'</td><td>'+money(x.unit_cost)+'</td><td>'+money(l.unit_cost_received)+'</td><td>'+Number(x.vat_rate||0).toFixed(2)+'%</td><td>'+Number(l.vat_rate_received).toFixed(2)+'%</td></tr>';}).join('')+'</tbody></table></div>'+(g.verification_notes?'<p class="pos-warning">'+esc(g.verification_notes)+'</p>':'')+(g.status==='draft'?'<div class="pos-approval"><label class="pos-check"><input id="grn-approval" type="checkbox"> Approve variance as manager</label><label>Approval reason<textarea id="grn-reason" rows="2" maxlength="1000" placeholder="Required for variance approval"></textarea></label><button class="pos-btn pos-btn-dark" id="grn-verify" data-busy>Verify GRN</button></div>':'')+(g.status==='verified'?'<div class="pos-approval"><p class="pos-success-text">Verified. Stock has not changed yet.</p><button class="pos-btn pos-btn-dark" id="grn-post" data-busy>Post GRN · Update shared stock</button></div>':'')+(g.status==='posted'?'<p class="pos-success-text">Posted. Server created stock movement and FIFO batch records.</p><div class="pos-approval"><label>Reversal reason<textarea id="grn-reverse-reason" rows="2" maxlength="1000" placeholder="Required: explain why the posted receipt must be reversed"></textarea></label><button class="pos-btn pos-btn-light" id="grn-reverse">Reverse posted GRN</button><p class="pos-hint">Reversal is allowed only if this is the invoice’s only posted GRN and all received units remain unused in their original FIFO batch.</p></div>':'')+((g.status==='draft'||g.status==='verified')?'<div class="pos-approval"><label>Cancel reason<textarea id="grn-cancel-reason" rows="2" maxlength="1000" placeholder="Required: explain why this receipt is cancelled"></textarea></label><button class="pos-btn pos-btn-light" id="grn-cancel">Cancel unposted GRN</button></div>':'');
 $('#grn-verify')&&($('#grn-verify').onclick=function(){verifyGrn(id);});$('#grn-post')&&($('#grn-post').onclick=function(){postGrn(id);});$('#grn-cancel')&&($('#grn-cancel').onclick=function(){cancelGrn(id);});$('#grn-reverse')&&($('#grn-reverse').onclick=function(){reverseGrn(id);});
 }catch(e){message(e.message||'Could not load GRN.','error');}
}
async function verifyGrn(id){
 try{busy(true);var approval=$('#grn-approval').checked,reason=$('#grn-reason').value.trim();if(approval&&!reason)throw Error('Enter a reason for manager approval.');
 var r=await call('pos_verify_grn',{p_grn_id:id,p_manager_approval:approval,p_reason:reason||null});
 message(r.verification_status==='variance'?'Variance detected. Manager approval with reason is required.':'GRN verified: '+r.verification_status+'. Stock has not changed.','warning');
 await grnWorkspace();await manageGrn(id);
 }catch(e){message(e.message||'Verification failed.','error');}finally{busy(false);}
}
async function cancelGrn(id){
 var reason=$('#grn-cancel-reason').value.trim();
 if(!reason){message('Enter a cancellation reason.','error');return;}
 if(!confirm('Cancel this unposted GRN? No stock will be changed. The audit record will be retained.'))return;
 try{busy(true);await call('pos_cancel_grn',{p_grn_id:id,p_reason:reason});message('GRN cancelled. Stock was not changed; audit history was retained.','success');await grnWorkspace();}
 catch(e){message(e.message||'GRN cancellation failed.','error');}finally{busy(false);}
}
async function reverseGrn(id){
 var reason=$('#grn-reverse-reason').value.trim();if(!reason){message('Enter a reversal reason.','error');return;}
 if(!confirm('Reverse this posted GRN? Stock will decrease only if every unit remains in the original FIFO batch and no other GRN for the invoice is posted.'))return;
 try{busy(true);var r=await call('pos_reverse_grn',{p_grn_id:id,p_reason:reason});message('GRN reversed. '+r.units_removed+' units removed from shared stock; audit history retained.','success');await grnWorkspace();}
 catch(e){message(e.message||'GRN reversal blocked. Check stock consumption and invoice history.','error');}finally{busy(false);}
}
async function postGrn(id){
 if(!confirm('Post this verified GRN? Shared FZ Cart stock will increase and permanent movement/batch history will be created.'))return;
 try{busy(true);var r=await call('pos_post_grn',{p_grn_id:id});message('GRN posted. '+r.units_added+' units added across '+r.products_updated+' products.','success');await grnWorkspace();await manageGrn(id);}
 catch(e){message(e.message||'Posting failed.','error');}finally{busy(false);}
}
document.addEventListener('DOMContentLoaded',function(){
 var nav=$('#nav');if(nav)nav.addEventListener('click',function(e){var b=e.target.closest('button[data-page]');if(!b||b.dataset.page==='Purchase & GRN')return;if(b.dataset.page==='Stock Out'){location.href='stock-out.html';return;}if(b.dataset.page==='Aging Stock'){location.href='aging-stock.html';return;}if(b.dataset.page==='Stock Movement'){location.href='stock-movement.html';return;}if(b.dataset.page==='Suppliers'){location.href='suppliers.html';return;}if(b.dataset.page==='Product Register'){location.href='product-register.html';return;}if(b.dataset.page==='POS Billing'){location.href='pos-billing.html';return;}if(b.dataset.page==='Settings'){location.href='settings.html';return;}if(b.dataset.page==='Staff & Shifts'){location.href='staff-shifts.html';return;}if(b.dataset.page==='Purchase History'){location.href='purchase-history.html';return;}if(b.dataset.page==='Reports & GP'){location.href='reports.html';return;}if(b.dataset.page==='Dashboard'){location.href='index.html';return;}if(b.dataset.page==='Purchase History'){location.href='purchase-history.html';return;}if(b.dataset.page==='Reports & GP'){location.href='reports.html';return;}message(b.dataset.page+' module is not connected yet.','info');});
 boot();
});
})();