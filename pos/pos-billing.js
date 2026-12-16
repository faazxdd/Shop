(function(){
'use strict';
var $=function(s,r){return (r||document).querySelector(s);};
var esc=function(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});};
var money=function(n){return 'AED '+Number(n||0).toFixed(2);};
var state={user:null,role:null,settings:null,session:null,products:[],cart:[],idempotencyKey:null,heldBillId:null,checkoutAttempted:false,receipt:null};
var view=$('#view');
var currentNoInvoiceProduct=null;var numBuffer='';var nextQty=1;
async function data(q){var r=await q;if(r.error)throw r.error;return r.data;}
async function call(n,a){return data(sb.rpc(n,a));}
function message(t,k){var e=$('#pb-message');if(e){e.className='pb-msg '+(k||'');e.textContent=t;e.hidden=false;}}
async function boot(){
 try{var sr=await sb.auth.getSession(),session=sr.data.session;if(!session){login();return;}state.user=session.user;
  var p=await data(sb.from('profiles').select('role').eq('id',session.user.id).maybeSingle());
  var s=await data(sb.from('pos_staff').select('staff_role,active').eq('user_id',session.user.id).maybeSingle());
  var admin=p&&p.role==='admin',cashier=s&&s.active&&s.staff_role==='cashier';
  if(admin){await sb.auth.signOut();login('You were signed in to FZ Inventory Admin. Sign in here with your Cashier Staff ID and password to open FZ Cashier POS.');return;}
  if(!cashier){await sb.auth.signOut();login('Only an active Cashier account can use Billing POS.');return;}
  state.role='Cashier';
  state.settings=await call('pos_get_settings',{});
  await loadSession();shell();
 }catch(e){view.innerHTML='<section class="pb-panel"><h2>POS Billing is not ready</h2><p class="pb-muted">'+esc(e.message)+'</p></section>';}
}
function login(error){view.innerHTML='<section class="pb-panel" style="max-width:430px;margin:40px auto"><h2>FZ POS sign in</h2><form id="pb-login"><p><input name="identifier" type="text" placeholder="Staff ID or Admin Email" autocomplete="username" required></p><p><input name="password" type="password" placeholder="Password" required></p><button class="pb-btn">Sign in</button></form><p class="pb-muted" id="pb-login-error">'+esc(error||'')+'</p></section>';$('#pb-login').onsubmit=async function(e){e.preventDefault();var f=new FormData(e.currentTarget);try{var r=await (window.fzPosStaffLogin?window.fzPosStaffLogin(sb,f.get('identifier'),f.get('password')):sb.auth.signInWithPassword({email:f.get('identifier'),password:f.get('password')}));if(r.error)throw r.error;await boot();}catch(x){$('#pb-login-error').textContent=x.message;}};}
async function loadSession(){var r=await data(sb.from('pos_register_sessions').select('id,opening_cash,opened_at,status').eq('cashier_id',state.user.id).eq('status','open').order('opened_at',{ascending:false}).limit(1));state.session=r[0]||null;}
function applyRoleNav(){document.querySelectorAll('#nav button[data-page]').forEach(function(b){b.hidden=!['POS Billing','Sales Return'].includes(b.dataset.page);b.style.display=b.hidden?'none':'';});}
function shell(){
 view.innerHTML='<div class="pb-msg" id="pb-message" hidden></div><div id="pb-billing-screen" class="fz-billing-screen"><div id="pb-session" class="fz-session-strip"></div><div class="fz-pos-grid"><section class="fz-panel fz-billing-panel"><div class="fz-panel-heading"><div><span class="fz-eyebrow">CURRENT TRANSACTION</span><h2>Billing &amp; Receipt</h2></div><span class="fz-qty-badge" id="pb-qty-badge">QTY: 1</span></div><div class="fz-scan-bar"><span class="fz-scan-icon">▦</span><input id="pb-search" placeholder="SCAN BARCODE OR ENTER PRODUCT CODE" autocomplete="off"><span class="fz-scan-enter">ENTER ↵</span></div><div id="pb-results" class="pb-results fz-search-results"><p class="pb-muted">Ready to scan. Scan a barcode or type a product code and press Enter.</p></div><div class="fz-items-heading"><strong>ITEMS</strong><span id="pb-item-count">0 ITEMS</span></div><div class="pb-table-wrap fz-items-wrap"><table id="pb-cart"><thead><tr><th>BARCODE / SKU</th><th>PRODUCT NAME</th><th>PRICE</th><th>QTY</th><th>TOTAL</th><th></th></tr></thead><tbody></tbody></table></div><div class="fz-summary"><div class="fz-summary-lines" id="pb-totals"></div><div class="fz-extra-fields"><label>Customer name<input id="pb-customer" maxlength="150" placeholder="Optional"></label><label>Phone<input id="pb-phone" maxlength="40" placeholder="Optional"></label><label>Discount (AED)<input id="pb-discount" type="number" min="0" step=".01" value="0"></label></div><div id="pb-payments-internal" hidden><input id="pb-cash" type="number" value="0"><input id="pb-card" type="number" value="0"><input id="pb-other" type="number" value="0"><span id="pb-paid"></span><span id="pb-balance-label"></span><span id="pb-balance"></span></div></div></section><aside class="fz-control-column"><section class="fz-panel fz-quick-panel"><div class="fz-panel-heading"><div><span class="fz-eyebrow">REGISTER TOOLS</span><h2>Quick Actions</h2></div></div><div class="fz-quick-actions"><button type="button" id="pb-open-drawer"><span>▣</span>Open Draw</button><button type="button" id="pb-recall"><span>↶</span>Recall</button><button type="button" id="pb-reprint"><span>▤</span>Reprint</button></div></section><section class="fz-panel fz-keypad-panel"><div class="fz-panel-heading"><div><span class="fz-eyebrow">TOUCH INPUT</span><h2>Numeric Keypad</h2></div></div><div class="fz-keypad" id="pb-keypad"><button type="button" data-key="7">7</button><button type="button" data-key="8">8</button><button type="button" data-key="9">9</button><button type="button" data-key="4">4</button><button type="button" data-key="5">5</button><button type="button" data-key="6">6</button><button type="button" data-key="1">1</button><button type="button" data-key="2">2</button><button type="button" data-key="3">3</button><button type="button" data-key=".">.</button><button type="button" data-key="0">0</button><button type="button" data-key="back">←</button><button type="button" class="fz-key-utility" data-key="clear">CLEAR</button><button type="button" class="fz-key-utility" data-key="qty">QTY</button><button type="button" class="fz-key-utility fz-key-void" data-key="void">VOID</button><button type="button" class="fz-key-enter" data-key="enter">ENTER ↵</button></div><p class="fz-keypad-hint">Enter a barcode, or set quantity before scanning the next item.</p></section><section class="fz-panel fz-held-panel" id="pb-held"><div class="fz-panel-heading"><div><span class="fz-eyebrow">PARKED TRANSACTIONS</span><h2>Held Bills</h2></div></div><p class="pb-muted">Loading held bills…</p></section><div class="fz-checkout-footer"><div class="fz-settle-caption">NET AMOUNT <strong id="fz-net-amount">AED 0.00</strong></div><button class="fz-settle-button" id="pb-checkout" disabled>SETTLE <span>→</span></button><div class="fz-secondary-actions"><button class="pb-btn light" id="pb-hold" disabled>Hold Bill</button><button class="pb-btn light" id="pb-clear">Clear Cart · Admin PIN</button></div></div></aside></div><div id="pb-receipt"></div></div><section id="pb-return-screen" hidden><section class="pb-panel"><h2>Customer Sales Return</h2><div class="pb-actions"><button type="button" class="pb-btn" id="sr-mode-invoice">Invoice Return</button><button type="button" class="pb-btn light" id="sr-mode-noinvoice">No-Invoice Return</button></div></section><div id="sr-invoice-mode"><section class="pb-panel"><form id="sr-search" class="sr-search"><input id="sr-receipt" type="number" min="1" step="1" placeholder="Original receipt number" required><button class="pb-btn">Find receipt</button></form></section><section class="pb-panel" id="sr-result"><p class="pb-muted">No receipt selected.</p></section></div><div id="sr-noinvoice-mode" hidden><section class="pb-panel"><h2>Scan or find product</h2><form id="sr-noinvoice-search" class="sr-search"><input id="sr-noinvoice-query" placeholder="Scan barcode or search product" autocomplete="off" required><button class="pb-btn">Find</button></form><div id="sr-noinvoice-results"></div></section><section class="pb-panel" id="sr-noinvoice-selected"><p class="pb-muted">Select a product.</p></section></div></section>';
 applyRoleNav();showCashierScreen('billing');
 $('#pb-xreport').onclick=printXReport;$('#pb-search-invoice').onclick=function(){showCashierScreen('returns');$('#sr-receipt').focus();};
 $('#pb-print-last').onclick=function(){var b=$('#pb-print');if(b)b.click();else message('Complete a sale first; the latest receipt will appear here for printing.','error');};
 $('#pb-export-report').onclick=exportXReportCSV;
 $('#pb-search').onkeydown=function(e){if(e.key==='Enter'){e.preventDefault();searchProducts();}};
 $('#pb-results').onclick=addFromResults;$('#pb-cart').onclick=cartAction;$('#pb-cart').onchange=cartAction;$('#pb-discount').oninput=renderCart;
 ['pb-cash','pb-card','pb-other'].forEach(function(id){$('#'+id).oninput=renderCart;});
 $('#pb-checkout').onclick=openSettlement;$('#pb-hold').onclick=holdBill;$('#pb-clear').onclick=function(){clearCart(true);};
 $('#pb-open-drawer').onclick=function(){message('Cash drawer trigger is not connected to a drawer device yet.','error');};
 $('#pb-recall').onclick=function(){$('#pb-held').scrollIntoView({behavior:'smooth',block:'center'});};
 $('#pb-reprint').onclick=function(){$('#pb-print-last').click();};$('#pb-keypad').onclick=handleKeypad;
 $('#sr-search').onsubmit=async function(e){e.preventDefault();await lookupReturnSale();};
 $('#sr-mode-invoice').onclick=function(){setReturnMode('invoice');};$('#sr-mode-noinvoice').onclick=function(){setReturnMode('noinvoice');};
 $('#sr-noinvoice-search').onsubmit=async function(e){e.preventDefault();await searchNoInvoiceProducts();};
 $('#sr-noinvoice-results').onclick=selectNoInvoiceProduct;
 renderSession();renderCart();renderHeldBills();$('#pb-search').focus();
}
function renderSession(){var el=$('#pb-session');if(state.session){if($('#pb-register-indicator'))$('#pb-register-indicator').textContent='● OPEN · LIVE';el.innerHTML='<div class="fz-session-status"><div><strong>REGISTER OPEN</strong><span>Opening float '+money(state.session.opening_cash)+' · '+esc(new Date(state.session.opened_at).toLocaleTimeString())+'</span></div><button class="pb-btn light" id="pb-close-shift">Close Shift</button><div id="pb-close-form" hidden class="pb-session"><label>Counted cash (AED)<input id="pb-counted-cash" type="number" min="0" step=".01"></label><button class="pb-btn" id="pb-confirm-close">Confirm close</button></div></div>';$('#pb-close-shift').onclick=function(){$('#pb-close-form').hidden=false;};$('#pb-confirm-close').onclick=closeShift;}else{if($('#pb-register-indicator'))$('#pb-register-indicator').textContent='● REGISTER CLOSED';el.innerHTML='<div class="fz-session-status fz-session-closed"><div><strong>REGISTER CLOSED</strong><span>Open a shift before scanning sales.</span></div><label>Opening cash (AED)<input id="pb-opening-cash" type="number" min="0" step=".01" value="0"></label><button class="pb-btn" id="pb-open-shift">Open Register</button></div>';$('#pb-open-shift').onclick=openShift;}}
async function openShift(){try{var amount=Number($('#pb-opening-cash').value);if(!Number.isFinite(amount)||amount<0)throw Error('Enter a valid opening cash amount.');var r=await call('pos_open_register_session',{p_opening_cash:amount});state.session={id:r.session_id,opening_cash:r.opening_cash,status:'open',opened_at:new Date().toISOString()};renderSession();message('Register shift opened.','success');}catch(e){message(e.message,'error');}}
async function closeShift(){try{var amount=Number($('#pb-counted-cash').value);if(!Number.isFinite(amount)||amount<0)throw Error('Enter counted cash.');var r=await call('pos_close_register_session',{p_session_id:state.session.id,p_counted_cash:amount});state.session=null;renderSession();message('Shift closed. Expected '+money(r.expected_cash)+', counted '+money(r.counted_cash)+', difference '+money(r.cash_difference)+'.','success');}catch(e){message(e.message,'error');}}
function printXReport(){
 var popup=window.open('about:blank','fz-pos-x-report','width=900,height=700');
 if(!popup){message('Allow pop-ups to print the X-Report.','error');return;}
 (async function(){
  try{
   if(!state.session)throw Error('No active register shift is available for an X-Report.');
   var r=await call('pos_get_x_report',{p_session_id:state.session.id});
   var s=r.summary||{},fmt=function(v){return Number(v||0).toFixed(2);},dt=function(v){return v?new Date(v).toLocaleString():'—';};
   var rows=(r.sales||[]).map(function(x){
    var items=(x.items||[]).map(function(i){return '<tr><td>'+esc(i.name)+'</td><td>'+esc(i.quantity)+'</td><td>'+fmt(i.unit_price)+'</td><td>'+fmt(i.discount)+'</td><td>'+fmt(i.vat)+'</td><td>'+fmt(i.line_total)+'</td></tr>';}).join('');
    var pays=(x.payments||[]).map(function(p){return esc(p.method)+' '+fmt(p.amount)+(p.reference?' · '+esc(p.reference):'');}).join('<br>');
    return '<tr><td>#'+esc(x.receipt_number)+'<br><small>'+dt(x.created_at)+'</small></td><td>'+esc(x.status)+'</td><td>'+fmt(x.subtotal)+'</td><td>'+fmt(x.discount_total)+'</td><td>'+fmt(x.vat_total)+'</td><td>'+fmt(x.grand_total)+'</td></tr><tr><td colspan="6"><table class="nested"><thead><tr><th>Item</th><th>Qty</th><th>Price</th><th>Discount</th><th>VAT</th><th>Line total</th></tr></thead><tbody>'+items+'</tbody></table><small>Payments: '+(pays||'—')+'</small></td></tr>';
   }).join('');
   var returns=(r.returns||[]).map(function(x){return '<tr><td>#'+esc(x.return_receipt_number||'—')+ '<br><small>'+(x.receipt_number==null?'No invoice':'Original #'+esc(x.receipt_number))+'</small></td><td>'+dt(x.created_at)+'</td><td>'+esc(x.refund_method)+'</td><td>'+fmt(x.refund_total)+'</td><td>'+esc(x.reason)+'</td><td>'+((x.items||[]).map(function(i){return esc(i.name)+' × '+esc(i.quantity)+(i.restocked?' (restocked)':'');}).join('<br>'))+'</td></tr>';}).join('');
   popup.document.open();popup.document.write('<!doctype html><html><head><meta charset="utf-8"><title>FZ POS X-Report</title><style>body{font:12px Arial,sans-serif;color:#111;margin:24px}h1,h2{font-weight:500}h1{text-align:center;font-size:20px;margin:0}h2{font-size:14px;margin:22px 0 8px;border-bottom:1px solid #bbb;padding-bottom:5px}.meta,.totals{display:grid;grid-template-columns:1fr 1fr;gap:6px 24px}.meta div,.totals div{display:flex;justify-content:space-between;border-bottom:1px solid #eee;padding:5px 0}table{width:100%;border-collapse:collapse;font-size:10px}th,td{text-align:left;padding:6px 5px;border-bottom:1px solid #ddd;vertical-align:top}.nested{margin:8px 0}.muted{color:#666}.actions{margin:14px 0;text-align:right}button{padding:8px 14px;background:#111;color:#fff;border:0;border-radius:5px}@media print{body{margin:8mm}.actions{display:none}}@page{margin:10mm}</style></head><body><h1>FZ POS</h1><p style="text-align:center;margin:5px 0 16px">X-REPORT · SHIFT SUMMARY</p><div class="meta"><div><span>Staff</span><b>'+esc(r.staff_name)+' ('+esc(r.staff_code||'—')+')</b></div><div><span>Role</span><b>'+esc(r.staff_role||'Cashier')+'</b></div><div><span>Shift opened</span><b>'+dt(r.opened_at)+'</b></div><div><span>Shift closed</span><b>'+dt(r.closed_at)+'</b></div><div><span>Status</span><b>'+esc(r.status)+'</b></div><div><span>Generated</span><b>'+dt(r.generated_at)+'</b></div></div><h2>Sales Summary</h2><div class="totals"><div><span>Bills</span><b>'+esc(s.bill_count)+'</b></div><div><span>Voided bills</span><b>'+esc(s.voided_bills)+'</b></div><div><span>Gross sales</span><b>AED '+fmt(s.gross_sales)+'</b></div><div><span>Discounts</span><b>AED '+fmt(s.discounts)+'</b></div><div><span>VAT</span><b>AED '+fmt(s.vat)+'</b></div><div><span>Sales total</span><b>AED '+fmt(s.sales_total)+'</b></div><div><span>Units sold</span><b>'+esc(s.units_sold)+'</b></div><div><span>Held bills remaining</span><b>'+esc(s.held_bills)+'</b></div><div><span>Returns / refunds</span><b>AED '+fmt(s.refund_total)+'</b></div><div><span>Net collection</span><b>AED '+fmt(s.net_collection)+'</b></div></div><h2>Payment Summary</h2><div class="totals"><div><span>Cash payments</span><b>AED '+fmt(s.cash_payments)+'</b></div><div><span>Card payments</span><b>AED '+fmt(s.card_payments)+'</b></div><div><span>Other payments</span><b>AED '+fmt(s.other_payments)+'</b></div><div><span>Change given</span><b>AED '+fmt(s.change_given)+'</b></div><div><span>Cash refunds</span><b>AED '+fmt(s.cash_refunds)+'</b></div></div><h2>Cash Reconciliation</h2><div class="totals"><div><span>Opening cash</span><b>AED '+fmt(r.opening_cash)+'</b></div><div><span>Expected cash</span><b>AED '+fmt(s.expected_cash)+'</b></div><div><span>Counted cash</span><b>AED '+(s.counted_cash==null?'—':fmt(s.counted_cash))+'</b></div><div><span>Cash difference</span><b>'+(s.cash_difference==null?'—':'AED '+fmt(s.cash_difference))+'</b></div></div><h2>Sales Details</h2><table><thead><tr><th>Receipt / Date</th><th>Status</th><th>Subtotal</th><th>Discount</th><th>VAT</th><th>Total</th></tr></thead><tbody>'+rows+'</tbody></table><h2>Sales Returns</h2><table><thead><tr><th>Original receipt</th><th>Date</th><th>Refund method</th><th>Refund</th><th>Reason</th><th>Items</th></tr></thead><tbody>'+(returns||'<tr><td colspan="6" class="muted">No returns in this shift.</td></tr>')+'</tbody></table><div class="actions"><button onclick="window.print()">Print X-Report</button></div></body></html>');
   popup.document.close();popup.focus();
  }catch(e){popup.close();message(e.message||'Unable to create X-Report.','error');}
 })();
}


function exportXReportCSV(){
 (async function(){
  try{
   if(!state.session)throw Error('No active register shift is available for export.');
   var r=await call('pos_get_x_report',{p_session_id:state.session.id}),rows=[];
   function add(a){rows.push(a.map(function(v){var s=String(v==null?'':v);return '"'+s.replace(/"/g,'""')+'"';}).join(','));}
   add(['FZ POS X-Report']);add(['Staff',r.staff_name]);add(['Staff',r.staff_code]);add(['Shift opened',r.opened_at]);add(['Shift closed',r.closed_at]);add([]);
   add(['SALES SUMMARY']);Object.keys(r.summary||{}).forEach(function(k){add([k,r.summary[k]]);});add([]);
   add(['SALES','Receipt','Date','Status','Subtotal','Discount','VAT','Total','Item','Barcode','Qty','Unit Price','Line Total','Payment Method','Payment Amount']);
   (r.sales||[]).forEach(function(s){(s.items&&s.items.length?s.items:[{}]).forEach(function(i,index){var p=(s.payments||[])[index]||{};add(['Sale',s.receipt_number,s.created_at,s.status,s.subtotal,s.discount_total,s.vat_total,s.grand_total,i.name,i.barcode,i.quantity,i.unit_price,i.line_total,p.method,p.amount]);});});
   add([]);add(['RETURNS','Return Receipt','Original Sale Receipt','Date','Refund Method','Refund Total','Reason','Item','Qty','Restocked']);
   (r.returns||[]).forEach(function(x){(x.items&&x.items.length?x.items:[{}]).forEach(function(i){add(['Return',x.return_receipt_number,x.receipt_number==null?'No invoice':x.receipt_number,x.created_at,x.refund_method,x.refund_total,x.reason,i.name,i.quantity,i.restocked]);});});
   var blob=new Blob(['\\ufeff'+rows.join('\\r\\n')],{type:'text/csv;charset=utf-8;'}),url=URL.createObjectURL(blob),a=document.createElement('a');
   a.href=url;a.download='FZ-POS-X-Report-'+new Date().toISOString().slice(0,10)+'.csv';document.body.appendChild(a);a.click();a.remove();URL.revokeObjectURL(url);message('X-Report CSV exported.','success');
  }catch(e){message(e.message||'Unable to export X-Report.','error');}
 })();
}

async function searchProducts(){if(state.checkoutAttempted){message('A sale attempt is pending. Retry the same checkout before changing the cart.','error');return;}try{var q=$('#pb-search').value.trim();var rows=await call('pos_search_products',{p_query:q||null});state.products=rows||[];var exact=state.products.find(function(p){return q&&p.barcode===q;});if(exact){if(Number(exact.available_quantity||0)<=0){$('#pb-results').innerHTML='<div class="pb-product"><div><strong>'+esc(exact.name)+'</strong><small>'+esc(exact.sku||'')+' · '+esc(exact.barcode||'')+'</small></div><span class="pb-stock-warning" title="Unavailable" aria-label="Unavailable">!</span></div>';}else{addProduct(exact);$('#pb-results').innerHTML='<p class="pb-muted">'+esc(exact.name)+' added from barcode scan.</p>';}$('#pb-search').value='';$('#pb-search').focus();return;}$('#pb-results').innerHTML=state.products.length?state.products.map(function(p){var unavailable=Number(p.available_quantity||0)<=0;return '<div class="pb-product"><div><strong>'+esc(p.name)+'</strong><small>'+esc(p.sku||'')+' · '+esc(p.barcode||'')+' · Available '+Number(p.available_quantity||0)+'</small><strong>'+money(p.selling_price)+'</strong></div>'+(unavailable?'<span class="pb-stock-warning" title="Unavailable" aria-label="Unavailable">!</span>':'<button class="pb-btn" data-add="'+esc(p.id)+'">Add</button>')+'</div>';}).join(''):'<p class="pb-muted">No POS-enabled own-stock product found.</p>';}catch(e){message(e.message,'error');}}
function addFromResults(e){var b=e.target.closest('[data-add]');if(!b)return;var p=state.products.find(function(x){return x.id===b.dataset.add;});if(p)addProduct(p);}
function resetSaleKey(){state.idempotencyKey=state.heldBillId?'held-'+state.heldBillId:null;}
function addProduct(p){if(state.checkoutAttempted){message('A sale attempt is pending. Retry the same checkout before changing the cart.','error');return;}if(!state.session){message('Open a register shift before billing.','error');return;}var addQty=nextQty,line=state.cart.find(function(x){return x.id===p.id;});if(line){if(line.quantity+addQty>p.available_quantity){message('Quantity exceeds available stock.','error');return;}line.quantity+=addQty;}else{if(addQty>Number(p.available_quantity||0)){message('Quantity exceeds available stock.','error');return;}state.cart.push({id:p.id,name:p.name,sku:p.sku,barcode:p.barcode,price:Number(p.selling_price),available:Number(p.available_quantity),quantity:addQty});}nextQty=1;numBuffer='';$('#pb-qty-badge').textContent='QTY: 1';resetSaleKey();renderCart();}
function handleKeypad(e){var b=e.target.closest('[data-key]');if(!b||state.checkoutAttempted)return;var k=b.dataset.key,input=$('#pb-search');if(k==='enter'){searchProducts();return;}if(k==='qty'){var q=Number(numBuffer);if(!Number.isInteger(q)||q<1||q>999){message('Enter a valid quantity before pressing QTY.','error');return;}nextQty=q;numBuffer='';input.value='';$('#pb-qty-badge').textContent='QTY: '+nextQty;input.focus();return;}if(k==='void'){if(!state.cart.length){message('There is no item to void.','error');return;}var last=state.cart[state.cart.length-1];adminPin('remove_item',last.id).then(function(ok){if(ok){state.cart.pop();resetSaleKey();renderCart();}});return;}if(k==='clear'){numBuffer='';input.value='';input.focus();return;}if(k==='back'){numBuffer=numBuffer.slice(0,-1);}else if(k==='.'&&!numBuffer.includes('.')){numBuffer+='.';}else if(/^\d$/.test(k)){numBuffer+=k;}input.value=numBuffer;input.focus();}
function promptPin(label){return new Promise(function(resolve){var overlay=document.createElement('div');overlay.className='pb-pin-overlay';overlay.innerHTML='<section class="pb-pin-dialog"><h2>Admin approval</h2><p>'+esc(label)+'</p><form id="pb-pin-form"><input id="pb-pin-value" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="off" placeholder="4-digit Admin PIN" required><div class="pb-pin-actions"><button type="button" class="pb-btn light" id="pb-pin-cancel">Cancel</button><button type="submit" class="pb-btn">Approve</button></div></form></section>';document.body.appendChild(overlay);var input=$('#pb-pin-value',overlay);$('#pb-pin-cancel',overlay).onclick=function(){overlay.remove();resolve(null);};$('#pb-pin-form',overlay).onsubmit=function(e){e.preventDefault();var pin=input.value;input.setCustomValidity('');if(!/^\d{4}$/.test(pin)){input.setCustomValidity('Enter exactly four digits.');input.reportValidity();return;}overlay.remove();resolve(pin);};input.focus();});}
async function adminPin(action,reference){var pin=await promptPin('Enter the Admin PIN to approve '+action.replace(/_/g,' ')+'.');if(pin===null)return false;try{var result=await call('pos_admin_pin_authorize',{p_pin:pin,p_action:action,p_reference:reference||null});if(!result||!result.ok){message(result&&result.message||'Admin PIN approval failed.','error');return false;}return true;}catch(e){message(e.message||'Admin PIN approval could not be checked.','error');return false;}}
async function cartAction(e){if(state.checkoutAttempted){message('A sale attempt is pending. Retry the same checkout before changing the cart.','error');return;}var remove=e.target.closest('[data-remove]');if(remove){if(!await adminPin('remove_item',remove.dataset.remove))return;state.cart=state.cart.filter(function(x){return x.id!==remove.dataset.remove;});resetSaleKey();renderCart();return;}var qty=e.target.closest('[data-qty]');if(qty){var l=state.cart.find(function(x){return x.id===qty.dataset.qty;}),n=Number(qty.value);if(!l)return;if(!Number.isInteger(n)||n<1||n>l.available){qty.value=l.quantity;message('Quantity must be within available stock.','error');return;}l.quantity=n;resetSaleKey();renderCart();}}
function round2(n){return Math.round((n+Number.EPSILON)*100)/100;}
function totals(){
 var lines=state.cart.slice().sort(function(a,b){return a.id.localeCompare(b.id);});
 var subtotal=round2(lines.reduce(function(s,x){return s+round2(x.price*x.quantity);},0));
 var discount=Number($('#pb-discount')&&$('#pb-discount').value||0);if(!Number.isFinite(discount)||discount<0)discount=0;discount=round2(Math.min(discount,subtotal));
 var rate=Number(state.settings.vat_rate||0),allocated=0,vat=0,grand=0;
 lines.forEach(function(x,i){
  var lineSubtotal=round2(x.price*x.quantity),lineDiscount=0;
  if(subtotal>0){lineDiscount=i===lines.length-1?round2(discount-allocated):Math.min(round2(discount-allocated),round2(discount*lineSubtotal/subtotal));}
  allocated=round2(allocated+lineDiscount);
  var taxable=round2(lineSubtotal-lineDiscount),lineVat=0;
  if(state.settings.vat_enabled){lineVat=state.settings.prices_include_vat?round2(taxable*rate/(100+rate)):round2(taxable*rate/100);}
  vat=round2(vat+lineVat);
  grand=round2(grand+(state.settings.vat_enabled&&!state.settings.prices_include_vat?taxable+lineVat:taxable));
 });
 return {subtotal:subtotal,discount:discount,vat:vat,grand:grand};
}
function renderCart(){
 if(!$('#pb-cart'))return;
 $('#pb-cart tbody').innerHTML=state.cart.length?state.cart.map(function(x){return '<tr><td><strong>'+esc(x.sku||'—')+'</strong><small>'+esc(x.barcode||'')+'</small></td><td><strong>'+esc(x.name)+'</strong></td><td>'+money(x.price)+'</td><td><input data-qty="'+esc(x.id)+'" type="number" min="1" max="'+x.available+'" value="'+x.quantity+'"></td><td>'+money(x.price*x.quantity)+'</td><td><button class="pb-remove" data-remove="'+esc(x.id)+'" aria-label="Remove item">×</button></td></tr>';}).join(''):'<tr><td colspan="6" class="pb-muted">Cart is empty.</td></tr>';
 var t=totals();$('#pb-totals').innerHTML='<div class="pb-total"><span>Sub Total</span><b>'+money(t.subtotal)+'</b></div><div class="pb-total"><span>Discount</span><b>− '+money(t.discount)+'</b></div><div class="pb-total"><span>VAT'+(state.settings.vat_enabled?' ('+Number(state.settings.vat_rate).toFixed(2)+'%)':'')+'</span><b>'+money(t.vat)+'</b></div><div class="pb-total pb-grand"><span>NET AMOUNT</span><b>'+money(t.grand)+'</b></div>';if($('#fz-net-amount'))$('#fz-net-amount').textContent=money(t.grand);if($('#pb-item-count'))$('#pb-item-count').textContent=state.cart.reduce(function(n,x){return n+x.quantity;},0)+' ITEMS';
 var cashTendered=Math.max(0,Number($('#pb-cash')&&$('#pb-cash').value||0));var paid=['pb-cash','pb-card','pb-other'].reduce(function(s,id){return s+Math.max(0,Number($('#'+id)&&$('#'+id).value||0));},0);var change=Math.max(0,Math.round((paid-t.grand+Number.EPSILON)*100)/100);$('#pb-paid').textContent=money(paid);$('#pb-balance-label').textContent=paid>=t.grand?'Change due':'Balance due';$('#pb-balance').textContent=money(paid>=t.grand?change:t.grand-paid);
 $('#pb-checkout').disabled=!state.session||!state.cart.length||t.grand<=0;$('#pb-checkout').innerHTML=(state.checkoutAttempted?'RETRY SETTLE':'SETTLE')+' <span>→</span>';$('#pb-qty-badge').textContent='QTY: '+nextQty;$('#pb-hold').disabled=!state.session||!state.cart.length||!!state.heldBillId||state.checkoutAttempted;$('#pb-clear').disabled=false;$('#pb-customer').disabled=state.checkoutAttempted;$('#pb-phone').disabled=state.checkoutAttempted;if($('#pb-close-shift'))$('#pb-close-shift').disabled=state.checkoutAttempted;$('#pb-search').disabled=state.checkoutAttempted;$('#pb-discount').disabled=state.checkoutAttempted;['pb-cash','pb-card','pb-other'].forEach(function(id){$('#'+id).disabled=state.checkoutAttempted;});
}
async function clearCart(requireApproval){
 if(state.checkoutAttempted){
  try{var check=await call('pos_get_sale_by_idempotency_key',{p_idempotency_key:state.idempotencyKey});if(check&&check.found){message('Receipt #'+check.receipt_number+' is already recorded. Retry the same checkout to retrieve its receipt; the cart is locked to prevent a duplicate sale.','error');return;}}
  catch(e){message('Could not verify the checkout result. Keep the cart unchanged and retry safely. '+e.message,'error');return;}
  if(!requireApproval||!await adminPin('remove_item','clear_pending_checkout'))return;
 }else if(requireApproval&&!await adminPin('remove_item','clear_all'))return;state.cart=[];state.idempotencyKey=null;state.heldBillId=null;state.checkoutAttempted=false;$('#pb-cash').value='0';$('#pb-card').value='0';$('#pb-other').value='0';$('#pb-discount').value='0';renderCart();}
async function holdBill(){
 try{
  if(!state.session||!state.cart.length)throw Error('Open a register and add products before holding a bill.');
  var result=await call('pos_hold_bill',{p_register_session_id:state.session.id,
   p_cart:state.cart.map(function(x){return {product_id:x.id,id:x.id,name:x.name,sku:x.sku,barcode:x.barcode,price:x.price,available:x.available,quantity:x.quantity};}),
   p_discount_total:Number($('#pb-discount').value||0),p_customer_name:$('#pb-customer').value.trim()||null,
   p_customer_phone:$('#pb-phone').value.trim()||null,
   p_tender:{cash:Number($('#pb-cash').value||0),card:Number($('#pb-card').value||0),other:Number($('#pb-other').value||0)}});
  if(!result.ok)throw Error(result.message||'Could not hold bill.');
  await clearCart(false);$('#pb-customer').value='';$('#pb-phone').value='';await renderHeldBills();
  message('Bill held securely. Reference '+result.held_bill_id+'.','success');
 }catch(e){message(e.message,'error');}
}
async function renderHeldBills(){
 var el=$('#pb-held');if(!el)return;
 try{var rows=await call('pos_list_held_bills',{});rows=rows||[];
  el.innerHTML='<div class="pb-top"><div><h2>Held bills</h2></div><span class="pb-muted">'+rows.length+' held</span></div>'+
   (rows.length?rows.map(function(x){return '<div class="pb-product"><div><strong>'+esc(x.customer_name||'Walk-in customer')+'</strong><small>'+esc(new Date(x.created_at).toLocaleString())+' · '+x.cart.length+' items</small></div><button class="pb-btn" data-resume="'+esc(x.id)+'">Resume</button></div>';}).join(''):'<p class="pb-muted">No held bills.</p>');
  el.onclick=async function(e){var b=e.target.closest('[data-resume]');if(!b)return;try{var r=await call('pos_resume_held_bill',{p_held_bill_id:b.dataset.resume});if(!r.ok)throw Error(r.message||'Could not resume held bill.');state.cart=(r.cart||[]).map(function(x){return {id:x.product_id||x.id,name:x.name,sku:x.sku,barcode:x.barcode,price:Number(x.price||0),available:Number(x.available||999999),quantity:Number(x.quantity)};});state.heldBillId=r.held_bill_id;state.idempotencyKey='held-'+r.held_bill_id;$('#pb-discount').value=Number(r.discount_total||0);$('#pb-customer').value=r.customer_name||'';$('#pb-phone').value=r.customer_phone||'';$('#pb-cash').value=Number(r.tender&&r.tender.cash||0);$('#pb-card').value=Number(r.tender&&r.tender.card||0);$('#pb-other').value=Number(r.tender&&r.tender.other||0);renderCart();await renderHeldBills();message('Held bill restored. Verify stock and prices before completing sale.','success');}catch(err){message(err.message,'error');}};
 }catch(e){el.innerHTML='<h2>Held bills</h2><p class="pb-muted">'+esc(e.message)+'</p>';}
}

function renderTaxInvoice(r,payments){
 var brand={};try{brand=JSON.parse(localStorage.getItem('fzpos_receipt_brand')||'{}');}catch(e){}
 var invoiceNo=String(r.receipt_number==null?'':r.receipt_number).replace(/\D/g,'');
 if(!invoiceNo)invoiceNo=String(r.receipt_number||'');
 var createdAt=r.created_at?new Date(r.created_at):new Date();
 var dd=String(createdAt.getDate()).padStart(2,'0'),mm=String(createdAt.getMonth()+1).padStart(2,'0');
 var dateText=dd+'/'+mm+'/'+createdAt.getFullYear()+' '+String(createdAt.getHours()).padStart(2,'0')+':'+String(createdAt.getMinutes()).padStart(2,'0')+':'+String(createdAt.getSeconds()).padStart(2,'0');
 var rate=state.settings&&state.settings.vat_enabled?Number(state.settings.vat_rate||0):0;
 var grand=round2(Number(r.grand_total||0)),vat=round2(Number(r.vat_total||0)),excluding=round2(grand-vat);
 var tendered=round2((payments||[]).reduce(function(sum,p){return sum+Number(p.amount||0);},0));
 var methodNames=(payments||[]).map(function(p){return ({cash:'Cash',card:'Card',other:'Other'})[String(p.payment_method||'').toLowerCase()]||'Other';});
 var paymentText=methodNames.filter(function(x,i){return methodNames.indexOf(x)===i;}).join(' + ')||'Cash';
 var address=String(brand.address||'').split(/\r?\n/);
 var logo=brand.logo?'<div class="pb-tax-logo"><img src="'+esc(brand.logo)+'" alt="Shop logo"></div>':'';
 var cashier=String(r.cashier_name||(state.user&&state.user.user_metadata&&state.user.user_metadata.full_name)||'CASHIER').toUpperCase();
 var itemRows=state.cart.map(function(x){
  var name=String(x.name||'').toUpperCase().slice(0,24);
  var code=x.barcode||x.sku||'';
  var amount=round2(Number(x.price||0)*Number(x.quantity||0));
  return '<tr class="pb-tax-item-main"><td class="pb-tax-desc">'+esc(name)+'</td><td class="pb-tax-qty">'+esc(x.quantity)+'</td><td class="pb-tax-price">'+Number(x.price||0).toFixed(2)+'</td><td class="pb-tax-amount">'+amount.toFixed(2)+'</td></tr><tr class="pb-tax-item-detail"><td class="pb-tax-desc">'+esc(code)+'</td><td class="pb-tax-qty">PCS</td><td></td><td></td></tr>';
 }).join('');
 var html='<section class="pb-receipt pb-tax-invoice">'+
  '<div class="pb-tax-no-print"><button class="pb-btn" id="pb-print">Print</button></div>'+
  logo+
  '<div class="pb-tax-shop">'+esc(brand.name||'FZ POS')+'</div>'+
  '<div class="pb-tax-address">'+(address[0]?esc(address[0]):'')+(address[1]?'<br>'+esc(address.slice(1).join(' ')):'')+'</div>'+
  (brand.trn?'<div class="pb-tax-trn">TRN: '+esc(brand.trn)+'</div>':'')+
  '<div class="pb-tax-divider"></div><div class="pb-tax-title">TAX INVOICE</div><div class="pb-tax-divider"></div>'+
  '<table class="pb-tax-items"><colgroup><col style="width:42%"><col style="width:12%"><col style="width:22%"><col style="width:24%"></colgroup><thead><tr><th>Description</th><th>Qty</th><th>Price</th><th>Amount</th></tr></thead><tbody>'+(itemRows||'<tr><td colspan="4">No items</td></tr>')+'</tbody></table>'+
  '<div class="pb-tax-divider"></div>'+
  '<div class="pb-tax-total"><strong>Total Including VAT</strong><strong>'+money(grand)+'</strong></div>'+
  '<div class="pb-tax-divider"></div>'+
  '<div class="pb-tax-row"><span>Amount Tendered</span><span>'+money(tendered)+'</span></div>'+
  '<div class="pb-tax-row"><span>'+esc(paymentText)+'</span><span></span></div>'+
  '<div class="pb-tax-divider"></div>'+
  '<table class="pb-tax-vat"><colgroup><col style="width:22%"><col style="width:18%"><col style="width:30%"><col style="width:30%"></colgroup><thead><tr><th>Code</th><th>VAT %</th><th>Excluding VAT</th><th>VAT Amount</th></tr></thead><tbody><tr><td>SR</td><td>'+rate.toFixed(2)+'%</td><td>'+excluding.toFixed(2)+'</td><td>'+vat.toFixed(2)+'</td></tr><tr class="pb-tax-vat-total"><td>Total</td><td></td><td>'+excluding.toFixed(2)+'</td><td>'+vat.toFixed(2)+'</td></tr></tbody></table>'+
  '<div class="pb-tax-divider"></div>'+
  '<div class="pb-tax-served"><span>Served By</span><strong>'+esc(cashier)+'</strong></div>'+
  '<div class="pb-tax-row"><span>Item Count</span><span>'+state.cart.length+'</span></div>'+
  '<div class="pb-tax-divider"></div>'+
  '<div class="pb-tax-info"><span>Date/Time</span><span>'+esc(dateText)+'</span><span>Invoice No</span><span>'+esc(invoiceNo)+'</span></div>'+
  '<div class="pb-tax-barcode"><svg id="pb-invoice-barcode"></svg><div>'+esc(invoiceNo)+'</div></div>'+
  '<div class="pb-tax-bottom"></div></section>';
 $('#pb-receipt').innerHTML=html;
 $('#pb-print').onclick=function(){window.print();};
 if(window.JsBarcode&&invoiceNo){window.JsBarcode('#pb-invoice-barcode',invoiceNo,{format:'CODE128',width:1.2,height:45,margin:0,displayValue:false,lineColor:'#000',background:'#fff'});}
}
function closeSettlement(){var el=$('#pb-settlement-dialog');if(el)el.remove();$('#pb-search').focus();}
function openSettlement(){
 if(!state.cart.length){message('Scan an item first.','error');return;}
 if(!state.session){message('Open a register shift first.','error');return;}
 if(state.checkoutAttempted){checkout();return;}
 var total=totals().grand,old=$('#pb-settlement-dialog');if(old)old.remove();
 var modal=document.createElement('div');modal.id='pb-settlement-dialog';modal.className='pb-settle-overlay';
 modal.innerHTML='<section class="pb-settle-card" role="dialog" aria-modal="true" aria-labelledby="pb-settle-title"><h2 id="pb-settle-title">Payment settlement</h2><div class="pb-settle-total"><span>BILL TOTAL</span><strong>'+money(total)+'</strong></div><div class="pb-settle-options"><button type="button" class="pb-settle-option" data-method="cash">CASH</button><button type="button" class="pb-settle-option" data-method="card">CARD</button><button type="button" class="pb-settle-option" data-method="exact">EXACT SETTLE</button><button type="button" class="pb-settle-option" data-method="multi">MULTI SETTLE</button></div><div id="pb-cash-entry" hidden><h3>Cash payment</h3><label>Cash received (AED)<input id="pb-cash-received" type="number" min="'+total.toFixed(2)+'" step=".01" value="'+total.toFixed(2)+'"></label><div class="pb-settle-change"><span>CHANGE TO RETURN</span><strong id="pb-cash-change">'+money(0)+'</strong></div><button type="button" class="pb-btn" id="pb-cash-confirm">CONFIRM CASH</button></div><div id="pb-multi-entry" hidden><h3>Split payment · Cash + Card</h3><div class="pb-multi-fields"><label>Cash received (AED)<input id="pb-multi-cash" type="number" min="0" step=".01" value="0.00"></label><label>Card amount (AED)<input id="pb-multi-card" type="number" min="0" step=".01" value="'+total.toFixed(2)+'"></label></div><div class="pb-settle-change"><span>TOTAL RECEIVED</span><strong id="pb-multi-received">'+money(total)+'</strong></div><div class="pb-settle-change"><span id="pb-multi-balance-label">CHANGE TO RETURN</span><strong id="pb-multi-balance">'+money(0)+'</strong></div><button type="button" class="pb-btn" id="pb-multi-confirm">CONFIRM SPLIT PAYMENT</button></div><button type="button" class="pb-btn light pb-settle-cancel" id="pb-settle-cancel">CANCEL</button></section>';
 document.body.appendChild(modal);
 modal.querySelector('#pb-settle-cancel').onclick=closeSettlement;
 function setPayment(cash,card){$('#pb-cash').value=Number(cash).toFixed(2);$('#pb-card').value=Number(card).toFixed(2);$('#pb-other').value='0';closeSettlement();checkout();}
 modal.querySelectorAll('[data-method]').forEach(function(btn){btn.onclick=function(){
  var method=btn.dataset.method;
  if(method==='cash'){modal.querySelector('#pb-cash-entry').hidden=false;modal.querySelector('#pb-multi-entry').hidden=true;modal.querySelector('#pb-cash-received').focus();return;}
  if(method==='multi'){modal.querySelector('#pb-cash-entry').hidden=true;modal.querySelector('#pb-multi-entry').hidden=false;updateMulti();modal.querySelector('#pb-multi-cash').focus();return;}
  if(method==='exact'){setPayment(total,0);return;}
  setPayment(0,total);
 };});
 var cashInput=modal.querySelector('#pb-cash-received');
 cashInput.oninput=function(){var received=Math.max(0,Number(cashInput.value||0));modal.querySelector('#pb-cash-change').textContent=money(Math.max(0,round2(received-total)));};
 modal.querySelector('#pb-cash-confirm').onclick=function(){var received=Number(cashInput.value);if(!Number.isFinite(received)||received+0.001<total){message('Cash received must be equal to or greater than the bill total.','error');cashInput.focus();return;}setPayment(received,0);};
 function updateMulti(){
  var cash=Math.max(0,Number(modal.querySelector('#pb-multi-cash').value||0)),card=Math.max(0,Number(modal.querySelector('#pb-multi-card').value||0)),received=round2(cash+card),difference=round2(received-total);
  modal.querySelector('#pb-multi-received').textContent=money(received);
  modal.querySelector('#pb-multi-balance-label').textContent=difference>=0?'CHANGE TO RETURN':'BALANCE DUE';
  modal.querySelector('#pb-multi-balance').textContent=money(Math.abs(difference));
 }
 ['#pb-multi-cash','#pb-multi-card'].forEach(function(sel){modal.querySelector(sel).oninput=updateMulti;});
 modal.querySelector('#pb-multi-confirm').onclick=function(){
  var cash=round2(Number(modal.querySelector('#pb-multi-cash').value||0)),card=round2(Number(modal.querySelector('#pb-multi-card').value||0)),received=round2(cash+card),change=round2(received-total);
  if(!Number.isFinite(cash)||!Number.isFinite(card)||cash<=0||card<=0){message('Enter both a cash amount and a card amount for Multi Settle.','error');return;}
  if(received+0.001<total){message('Cash + Card must cover the full bill total.','error');return;}
  if(change>cash+0.001){message('Change cannot be greater than the cash received. Increase cash or correct the card amount.','error');return;}
  setPayment(cash,card);
 };
}
async function checkout(){
 try{if(!state.session)throw Error('Open a register shift first.');var t=totals(),payments=[];[['pb-cash','cash'],['pb-card','card'],['pb-other','other']].forEach(function(x){var a=Number($('#'+x[0]).value||0);if(a>0)payments.push({payment_method:x[1],amount:Number(a.toFixed(2))});});if(!payments.length)throw Error('Enter at least one payment amount.');if(!state.idempotencyKey)state.idempotencyKey=crypto.randomUUID();
 state.checkoutAttempted=true;renderCart();$('#pb-checkout').disabled=true;
 var r=await call('pos_complete_sale',{p_register_session_id:state.session.id,p_items:state.cart.map(function(x){return {product_id:x.id,quantity:x.quantity};}),p_payments:payments,p_discount_total:Number(t.discount.toFixed(2)),p_customer_name:$('#pb-customer').value.trim()||null,p_customer_phone:$('#pb-phone').value.trim()||null,p_idempotency_key:state.idempotencyKey});
 if(state.heldBillId){var heldDone=await call('pos_mark_held_bill_completed',{p_held_bill_id:state.heldBillId,p_sale_id:r.sale_id});if(!heldDone||!heldDone.ok)throw Error('Sale completed, but held-bill closure needs retry. Keep this screen open and retry safely.');}
 state.receipt=r;renderTaxInvoice(r,payments);
 state.cart=[];state.idempotencyKey=null;state.heldBillId=null;state.checkoutAttempted=false;$('#pb-cash').value='0';$('#pb-card').value='0';$('#pb-other').value='0';$('#pb-discount').value='0';renderCart();renderHeldBills();message('Sale completed. Receipt #'+r.receipt_number+'.','success');setTimeout(function(){window.print();},350);
 }catch(e){message(e.message||'Sale failed. If the connection failed, retry safely with the same sale key.','error');}finally{if($('#pb-checkout'))$('#pb-checkout').disabled=false;renderCart();if(state.receipt&&$('#pb-close-shift'))$('#pb-close-shift').disabled=false;}
}

var currentReturnSale=null;
function showCashierScreen(screen){
 var billing=screen!=='returns';
 $('#pb-billing-screen').hidden=!billing;
 $('#pb-return-screen').hidden=billing;
 document.querySelectorAll('#nav button[data-page]').forEach(function(b){b.classList.toggle('active',b.dataset.page===(billing?'POS Billing':'Sales Return'));});
 var pageTitle=$('#pb-page-title');if(pageTitle)pageTitle.textContent=billing?'POS Billing':'Sales Return';
 var crumb=$('#pb-crumb');if(crumb)crumb.textContent=billing?'BILLING':'SALES RETURN';
 if(billing){$('#pb-search').focus();}else{$('#sr-receipt').focus();}
}
function setReturnMode(mode){var inv=mode!=='noinvoice';$('#sr-invoice-mode').hidden=!inv;$('#sr-noinvoice-mode').hidden=inv;$('#sr-mode-invoice').classList.toggle('light',!inv);$('#sr-mode-noinvoice').classList.toggle('light',inv);(inv?$('#sr-receipt'):$('#sr-noinvoice-query')).focus();}
async function searchNoInvoiceProducts(){try{var q=$('#sr-noinvoice-query').value.trim();if(!q)throw Error('Scan a barcode or enter a product.');var rows=await call('pos_search_return_products',{p_query:q});var exact=rows.find(function(p){return p.barcode===q;})||rows.find(function(p){return p.sku===q;});if(exact){currentNoInvoiceProduct=exact;renderNoInvoiceProduct();$('#sr-noinvoice-results').innerHTML='';return;}$('#sr-noinvoice-results').innerHTML=rows.length?rows.map(function(p){return '<div class="pb-product"><div><strong>'+esc(p.name)+'</strong><small>'+esc(p.barcode||'')+' · '+esc(p.sku||'')+' · '+money(p.selling_price)+'</small></div><button class="pb-btn" type="button" data-noinvoice-product="'+esc(p.id)+'">Select</button></div>';}).join(''):'<p class="pb-muted">No matching POS own-stock product.</p>';currentNoInvoiceProduct=null;$('#sr-noinvoice-selected').innerHTML='<p class="pb-muted">Select a product.</p>';}catch(e){message(e.message,'error');}}
async function selectNoInvoiceProduct(e){var b=e.target.closest('[data-noinvoice-product]');if(!b)return;try{var rows=await call('pos_search_return_products',{p_query:$('#sr-noinvoice-query').value.trim()});currentNoInvoiceProduct=rows.find(function(p){return p.id===b.dataset.noinvoiceProduct;})||null;if(currentNoInvoiceProduct)renderNoInvoiceProduct();}catch(err){message(err.message,'error');}}
function renderNoInvoiceProduct(){var p=currentNoInvoiceProduct;if(!p)return;$('#sr-noinvoice-selected').innerHTML='<h2>'+esc(p.name)+'</h2><p class="pb-muted">'+esc(p.barcode||'')+' · '+esc(p.sku||'')+' · Current price '+money(p.selling_price)+'</p><div class="pb-fields"><label>Quantity<input id="sr-noinvoice-qty" type="number" min="1" max="1000" step="1" value="1"></label><label>Refund amount (AED)<input id="sr-noinvoice-amount" type="number" min="0" max="999999" step=".01" value="'+Number(p.selling_price||0).toFixed(2)+'"></label><label>Refund method<select id="sr-noinvoice-method"><option value="cash">Cash</option><option value="card">Card</option><option value="other">Other</option></select></label><label>Reference<input id="sr-noinvoice-ref" maxlength="160" placeholder="Optional"></label><label class="wide">Reason<input id="sr-noinvoice-reason" maxlength="1000" placeholder="Return reason" required></label></div><label class="pb-return-restock"><input id="sr-noinvoice-restock" type="checkbox" checked> Add to sellable stock (only if inspected and resellable)</label><div class="pb-actions"><button class="pb-btn" type="button" id="sr-noinvoice-process">Process Return · Admin PIN</button></div>';$('#sr-noinvoice-process').onclick=processNoInvoiceReturn;}
async function processNoInvoiceReturn(){var p=currentNoInvoiceProduct;if(!p){message('Select a product first.','error');return;}if(!state.session){message('Open a register shift before processing a return.','error');return;}var qty=Number($('#sr-noinvoice-qty').value),amount=Number($('#sr-noinvoice-amount').value),reason=$('#sr-noinvoice-reason').value.trim();if(!Number.isInteger(qty)||qty<1||qty>1000||!Number.isFinite(amount)||amount<0||!reason){message('Enter a valid quantity, refund amount and reason.','error');return;}var pin=await promptPin('Enter the 4-digit Admin PIN to approve this no-invoice return.');if(pin===null)return;var b=$('#sr-noinvoice-process');b.disabled=true;try{var r=await call('pos_process_no_invoice_return',{p_admin_pin:pin,p_register_session_id:state.session.id,p_product_id:p.id,p_quantity:qty,p_refund_method:$('#sr-noinvoice-method').value,p_refund_reference:$('#sr-noinvoice-ref').value.trim()||null,p_refund_amount:amount,p_reason:reason,p_restock:$('#sr-noinvoice-restock').checked});if(!r.ok)throw Error(r.message||'Return was not approved.');message('No-invoice return receipt #'+r.return_receipt_number+' created. Refund '+money(r.refund_amount)+'.','success');renderNoInvoiceReturnReceipt(r);}catch(e){message(e.message,'error');}finally{b.disabled=false;}}
function renderNoInvoiceReturnReceipt(r){var html='<section class="pb-return-receipt"><h2>FZ POS · CUSTOMER RETURN</h2><p><strong>NO-INVOICE RETURN #'+esc(r.return_receipt_number)+'</strong></p><p>'+esc(new Date(r.created_at||Date.now()).toLocaleString())+'</p><hr><p>Original invoice: NONE</p><p>Product: '+esc(r.product_name)+'</p><p>Barcode: '+esc(r.barcode||'—')+'</p><p>Returned quantity: '+esc(r.returned_quantity)+'</p><p>Refund method: '+esc(String(r.refund_method||'').toUpperCase())+'</p><p>Refund amount: <strong>'+money(r.refund_amount)+'</strong></p><p>Reason: '+esc(r.reason)+'</p><p>Added to sellable stock: '+(r.restocked?'YES':'NO')+'</p><p>Cashier: '+esc(r.cashier_id)+'</p><p>Approved by Admin: '+esc(r.approved_by)+'</p><button class="pb-btn" id="sr-print-noinvoice">Print Return Receipt</button></section>';$('#sr-noinvoice-selected').innerHTML=html;$('#sr-print-noinvoice').onclick=function(){var w=window.open('about:blank','fz-pos-noinvoice-return','width=520,height=720');if(!w){message('Allow pop-ups to print the Return Receipt.','error');return;}w.document.open();w.document.write('<!doctype html><html><head><meta charset="utf-8"><title>No-Invoice Return</title><style>body{font:12px Arial;margin:18px}.pb-return-receipt{max-width:380px;margin:auto}.pb-return-receipt h2{text-align:center;font-size:16px}.pb-return-receipt p{margin:8px 0}button{display:none}@page{margin:4mm}</style></head><body>'+html+'</body></html>');w.document.close();w.focus();w.print();};}
async function lookupReturnSale(){
 try{
  var receipt=Number($('#sr-receipt').value);
  if(!Number.isSafeInteger(receipt)||receipt<1)throw Error('Enter a valid receipt number.');
  var sale=await call('pos_lookup_sale',{p_receipt_number:receipt});
  if(!sale.found){currentReturnSale=null;$('#sr-result').innerHTML='<p class="pb-muted">Receipt not found.</p>';return;}
  currentReturnSale=sale;renderReturnSale();
 }catch(e){message(e.message,'error');}
}
function renderReturnSale(){
 var s=currentReturnSale,items=s.items||[];
 $('#sr-result').innerHTML='<h2>Receipt #'+esc(s.receipt_number)+'</h2><p class="pb-muted">'+esc(new Date(s.created_at).toLocaleString())+' · '+esc(s.status)+' · Original total '+money(s.grand_total)+'</p><div class="sr-table-wrap"><table class="sr-table"><thead><tr><th>Product</th><th>Sold</th><th>Returned</th><th>Return now</th></tr></thead><tbody>'+items.map(function(x){var remaining=Number(x.quantity)-Number(x.returned_quantity||0);return '<tr><td><strong>'+esc(x.name)+'</strong><small>'+esc(x.barcode||'')+' · '+money(x.unit_price)+'</small></td><td>'+x.quantity+'</td><td>'+Number(x.returned_quantity||0)+'</td><td>'+(remaining>0?'<div class="sr-item" data-item="'+esc(x.sale_item_id)+'"><input class="sr-qty" type="number" min="1" max="'+remaining+'" value="1"><select class="sr-method"><option value="cash">Cash refund</option><option value="card">Card refund</option><option value="other">Other refund</option></select><input class="sr-ref" placeholder="Refund reference (optional)"><input class="sr-reason" placeholder="Return reason" required><button class="pb-btn sr-submit">Process return</button></div>':'<span class="pb-muted">Fully returned</span>')+'</td></tr>';}).join('')+'</tbody></table></div>';
 $('#sr-result').onclick=processReturn;
}
function renderReturnReceipt(r){
 var html='<section id="sr-return-receipt" class="pb-return-receipt"><h2>FZ POS · CUSTOMER RETURN</h2><p><strong>RETURN RECEIPT #'+esc(r.return_receipt_number)+'</strong></p><p>'+esc(new Date(r.created_at||Date.now()).toLocaleString())+'</p><hr><p>Original Sales Bill: #'+esc(r.original_receipt_number)+'</p><p>Product: '+esc(r.product_name)+'</p><p>Returned quantity: '+esc(r.returned_quantity)+'</p><p>Refund method: '+esc(String(r.refund_method||'').toUpperCase())+'</p><p>Refund amount: <strong>'+money(r.refund_amount)+'</strong></p><p>Reason: '+esc(r.reason)+'</p><p>Stock returned to inventory: YES</p><p>Cashier: '+esc(r.cashier_id)+'</p><p>Approved by Admin: '+esc(r.approved_by)+'</p><div class="pb-actions pb-no-print"><button class="pb-btn" id="sr-print-return">Print Return Receipt</button></div></section>';
 $('#sr-result').insertAdjacentHTML('beforeend',html);
 $('#sr-print-return').onclick=function(){
  var popup=window.open('about:blank','fz-pos-return-receipt','width=520,height=720');
  if(!popup){message('Allow pop-ups to print the Return Receipt.','error');return;}
  popup.document.open();popup.document.write('<!doctype html><html><head><meta charset="utf-8"><title>FZ POS Return Receipt</title><style>body{font:12px Arial,sans-serif;color:#111;margin:18px}.pb-return-receipt{max-width:380px;margin:auto}.pb-return-receipt h2{text-align:center;font-size:16px}.pb-return-receipt p{margin:8px 0}.pb-return-receipt hr{border:0;border-top:1px dashed #888;margin:12px 0}.pb-no-print{display:none}@page{margin:4mm}</style></head><body>'+html+'</body></html>');popup.document.close();popup.focus();popup.print();
 };
}
async function processReturn(e){
 var b=e.target.closest('.sr-submit');if(!b)return;
 var row=b.closest('[data-item]'),qty=Number($('.sr-qty',row).value),reason=$('.sr-reason',row).value.trim();
 if(!Number.isInteger(qty)||qty<1||qty>Number($('.sr-qty',row).max)){message('Enter a valid return quantity.','error');return;}
 if(!reason){message('Enter a return reason.','error');return;}
 var pin=await promptPin('Enter the 4-digit Admin PIN to approve this customer sales return.');
 if(pin===null)return;
 b.disabled=true;
 try{
  var r=await call('pos_return_sale_item',{p_admin_pin:pin,p_sale_id:currentReturnSale.sale_id,p_sale_item_id:row.dataset.item,p_quantity:qty,p_refund_method:$('.sr-method',row).value,p_refund_reference:$('.sr-ref',row).value.trim()||null,p_reason:reason,p_restock:true});
  if(!r.ok)throw Error(r.message||'Return was not approved.');
  message('Return receipt #'+r.return_receipt_number+' created. Refund '+money(r.refund_amount)+'.','success');
  await lookupReturnSale();
  renderReturnReceipt(r);
 }catch(err){message(err.message,'error');}finally{b.disabled=false;}
}
document.addEventListener('DOMContentLoaded',function(){var nav=$('#nav');if(nav)nav.addEventListener('click',function(e){var b=e.target.closest('button[data-page]');if(!b)return;if(b.dataset.page==='Purchase & GRN')location.href='purchase-grn.html';else if(b.dataset.page==='Stock Out')location.href='stock-out.html';else if(b.dataset.page==='Aging Stock')location.href='aging-stock.html';else if(b.dataset.page==='Stock Movement')location.href='stock-movement.html';else if(b.dataset.page==='Suppliers')location.href='suppliers.html';else if(b.dataset.page==='Product Register')location.href='product-register.html';else if(b.dataset.page==='Settings')location.href='settings.html';else if(b.dataset.page==='Sales Return')showCashierScreen('returns');else if(b.dataset.page==='POS Billing')showCashierScreen('billing');else if(b.dataset.page==='Staff & Shifts')location.href='staff-shifts.html';else if(b.dataset.page==='Reports & GP')location.href='reports.html';else if(b.dataset.page==='Reports & GP')location.href='reports.html';else if(b.dataset.page==='Purchase History')location.href='purchase-history.html';else if(b.dataset.page==='Reports & GP')location.href='reports.html';else if(b.dataset.page!=='POS Billing')location.href='index.html';});boot();});
})();