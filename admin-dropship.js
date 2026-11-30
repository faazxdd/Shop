/* Admin: Dropshipping (supplier orders, products, suppliers, profit). Everything here is protected by database RLS (admins only). */
Tabs.push({key:'dropship',order:4.5,label:'Dropshipping',ico:'<i class="i i-box"></i>',async render(el){
 const S={view:'orders',filter:'todo',range:'month'};
 const STATUS={pending:'To forward',forwarded:'Forwarded',confirmed:'Supplier confirmed',shipped:'Shipped',delivered:'Delivered',cancelled:'Cancelled',returned:'Returned'};
 const STOCK={unknown:'Unknown',in_stock:'In stock',low_stock:'Low',out_of_stock:'Out of stock'};
 const badge=(s)=>`<span class="badge ${s==='delivered'?'badge-success':s==='cancelled'||s==='returned'?'badge-danger':s==='pending'?'badge-warning':''}">${esc(STATUS[s]||s)}</span>`;
 const num=v=>{const n=Number(v);return Number.isFinite(n)?n:0};
 const copy=async t=>{try{await navigator.clipboard.writeText(t);toast('Copied','success')}catch{const a=document.createElement('textarea');a.value=t;document.body.append(a);a.select();try{document.execCommand('copy');toast('Copied','success')}catch{toast('Select and copy the text manually','error')}a.remove()}};
 const waPhone=p=>{let d=String(p||'').replace(/\D/g,'');if(d.startsWith('00'))d=d.slice(2);else if(d.startsWith('0')&&d.length===10)d='971'+d.slice(1);return d};
 const tabs=[['orders','Orders'],['products','Products'],['suppliers','Suppliers'],['profit','Profit']];
 function shell(){
  el.innerHTML=`<div class="row wrap" style="gap:6px;margin-bottom:12px" role="tablist">${tabs.map(([k,l])=>`<button class="btn btn-sm ${S.view===k?'btn-primary':''}" data-view="${k}" role="tab" aria-selected="${S.view===k}">${l}</button>`).join('')}</div><div id="ds-body"><div class="skeleton"></div></div>`;
  el.onclick=e=>{const b=e.target.closest('[data-view]');if(b){S.view=b.dataset.view;draw()}};
 }
 const body=()=>el.querySelector('#ds-body');
 async function draw(){shell();try{await({orders:ordersView,products:productsView,suppliers:suppliersView,profit:profitView}[S.view])()}catch(err){body().innerHTML=`<div class="empty">${esc(errMsg(err))}</div>`}}

 /* ---------------- ORDERS ---------------- */
 async function ordersView(){
  const rows=throwIfError(await sb.from('dropship_orders').select('*, orders(order_number,customer_name,customer_phone,delivery_address,status,created_at), order_items(product_name,unit_price,line_total)').order('created_at',{ascending:false}).limit(300));
  const groups={todo:r=>r.status==='pending',progress:r=>['forwarded','confirmed','shipped'].includes(r.status),done:r=>['delivered','returned','cancelled'].includes(r.status),all:()=>true};
  const chip=(k,l)=>`<button class="btn btn-sm ${S.filter===k?'btn-primary':''}" data-filter="${k}">${l} (${rows.filter(groups[k]).length})</button>`;
  const list=rows.filter(groups[S.filter]);
  body().innerHTML=`<div class="row wrap" style="gap:6px;margin-bottom:10px">${chip('todo','To forward')}${chip('progress','In progress')}${chip('done','Finished')}${chip('all','All')}</div>`+
   (list.map(d=>{const o=d.orders||{};return `<article class="card list-card mt" data-id="${esc(d.id)}"><div class="grow"><div class="between"><strong>Order #${esc(o.order_number)}</strong>${badge(d.status)}</div><div>${esc(d.order_items?.product_name||'')} &times; ${d.quantity}</div><div class="muted small">${esc(o.customer_name||'')} &middot; ${esc(fmtDate(o.created_at))}</div><div class="muted small">Supplier: ${esc(d.supplier_name||'Not set')} &middot; cost ${money(num(d.supplier_unit_cost)*d.quantity)} &middot; sale ${money(d.order_items?.line_total)}</div></div><button class="btn btn-sm" data-manage>Manage</button></article>`}).join('')||'<div class="empty">No supplier orders here.</div>');
  body().onclick=e=>{const f=e.target.closest('[data-filter]');if(f){S.filter=f.dataset.filter;ordersView();return}const c=e.target.closest('.list-card');if(c&&e.target.closest('[data-manage]'))manage(rows.find(r=>r.id===c.dataset.id))};
 }
 async function manage(d){
  const o=d.orders||{};let prod=null;
  if(d.product_id){try{prod=throwIfError(await sb.from('products').select('name,supplier_ref,supplier_url').eq('id',d.product_id).maybeSingle())}catch(_){}}
  const next={pending:[['forwarded','Mark forwarded to supplier']],forwarded:[['confirmed','Supplier confirmed'],['shipped','Mark shipped']],confirmed:[['shipped','Mark shipped']],shipped:[['delivered','Mark delivered'],['returned','Mark returned']],delivered:[['returned','Mark returned']]}[d.status]||[];
  const canCancel=['pending','forwarded','confirmed'].includes(d.status);
  const orderText=`New order from FZ Cart\nOrder #${o.order_number}\nItem: ${d.order_items?.product_name||''}${prod?.supplier_ref?` (supplier ref: ${prod.supplier_ref})`:''}\nQuantity: ${d.quantity}\nShip to: ${o.customer_name||''}, ${o.customer_phone||''}\nAddress: ${o.delivery_address||'-'}`;
  const hasTrack=!!d.tracking_number;
  const wa=hasTrack?`https://wa.me/${waPhone(o.customer_phone)}?text=${encodeURIComponent(`Hello ${o.customer_name||''}, your FZ Cart order #${o.order_number} has shipped.${d.carrier?` Carrier: ${d.carrier}.`:''} Tracking number: ${d.tracking_number}.${d.tracking_url?` Track: ${d.tracking_url}`:''}`)}`:'';
  const sheet=openSheet(`Order #${o.order_number} - supplier`,`
   <p>${badge(d.status)} <span class="muted small">Customer order: ${esc(o.status||'')}</span></p>
   ${o.status==='pending'?'<p class="help">Accept the customer order in Orders first, then forward it to the supplier.</p>':''}
   <p><strong>${esc(d.order_items?.product_name||'')}</strong> &times; ${d.quantity}<br><span class="muted small">Sale ${money(d.order_items?.line_total)} &middot; supplier cost ${money(num(d.supplier_unit_cost)*d.quantity)} &middot; gross ${money(num(d.order_items?.line_total)-num(d.supplier_unit_cost)*d.quantity)}</span></p>
   <p class="small">${esc(o.customer_name||'')} &middot; ${esc(o.customer_phone||'')}<br>${esc(o.delivery_address||'No address')}</p>
   <label class="field"><span>Order text for the supplier</span><textarea class="input" id="ds-text" rows="6" readonly>${esc(orderText)}</textarea></label>
   <div class="row wrap" style="gap:8px;margin-bottom:12px"><button type="button" class="btn btn-sm" id="ds-copy">Copy text</button>${prod?.supplier_url?`<a class="btn btn-sm" href="${esc(prod.supplier_url)}" target="_blank" rel="noopener noreferrer">Open supplier page</a>`:''}${wa?`<a class="btn btn-sm" href="${esc(wa)}" target="_blank" rel="noopener noreferrer">Notify customer (WhatsApp)</a>`:''}</div>
   <form id="ds-form" novalidate><div class="form-grid">
    <label class="field"><span>Supplier order reference</span><input class="input" name="supplier_order_ref" maxlength="200" value="${esc(d.supplier_order_ref)}"></label>
    <label class="field"><span>Carrier</span><input class="input" name="carrier" maxlength="100" value="${esc(d.carrier)}"></label>
    <label class="field"><span>Tracking number</span><input class="input" name="tracking_number" maxlength="100" value="${esc(d.tracking_number)}"></label>
    <label class="field"><span>Tracking link (optional)</span><input class="input" name="tracking_url" type="url" maxlength="1000" placeholder="https://" value="${esc(d.tracking_url)}"></label>
    <label class="field"><span>Supplier cost per item</span><input class="input" name="supplier_unit_cost" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(d.supplier_unit_cost)}" ${d.status!=='pending'?'disabled':''}></label>
    <label class="field"><span>Supplier shipping cost</span><input class="input" name="supplier_shipping_cost" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(d.supplier_shipping_cost)}"></label>
    <label class="field"><span>Payment fee</span><input class="input" name="payment_fee" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(d.payment_fee)}"></label>
    <label class="field"><span>Refund given to customer</span><input class="input" name="refund_amount" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(d.refund_amount)}"></label>
    <label class="field full"><span><input type="checkbox" name="costs_recorded" ${d.costs_recorded?'checked':''}> These costs are final (counts toward confirmed net profit)</span></label>
    <label class="field full"><span>Notes</span><textarea class="input" name="notes" maxlength="2000">${esc(d.notes)}</textarea></label>
   </div>
   <div class="row wrap" style="gap:8px;margin-top:8px"><button class="btn btn-primary" type="submit" id="ds-save">Save details</button>
    ${next.map(([s,l])=>`<button type="button" class="btn" data-next="${s}">${l}</button>`).join('')}
    ${canCancel?'<button type="button" class="btn btn-danger" data-next="cancelled">Cancel supplier order</button>':''}</div></form>
   ${d.status==='delivered'&&['confirmed','processing'].includes(o.status)?'<div class="mt"><button type="button" class="btn btn-primary" id="ds-complete">Complete customer order</button><p class="help">Only complete when every item in the customer order has been delivered.</p></div>':''}`);
  $('#ds-copy',sheet).onclick=()=>copy(orderText);
  const form=$('#ds-form',sheet);
  const patch=()=>{const f=form.elements,x={supplier_order_ref:f.supplier_order_ref.value.trim()||null,carrier:f.carrier.value.trim()||null,tracking_number:f.tracking_number.value.trim()||null,tracking_url:f.tracking_url.value.trim()||null,
    supplier_shipping_cost:num(f.supplier_shipping_cost.value),payment_fee:num(f.payment_fee.value),refund_amount:num(f.refund_amount.value),costs_recorded:f.costs_recorded.checked,notes:f.notes.value.trim()||null};
   if(!f.supplier_unit_cost.disabled)x.supplier_unit_cost=num(f.supplier_unit_cost.value);
   if([x.supplier_shipping_cost,x.payment_fee,x.refund_amount].some(v=>v<0))throw Error('Amounts cannot be negative');
   if(x.tracking_url&&!/^https?:\/\//i.test(x.tracking_url))throw Error('Tracking link must start with http:// or https://');
   return x};
  const run=async(btn,status)=>withBusy(btn,async()=>{try{const x=patch();if(status){if(status==='cancelled'&&!(await confirmDialog('Cancel this supplier order?','Cancel order',true)))return;x.status=status}
    throwIfError(await sb.from('dropship_orders').update(x).eq('id',d.id));toast('Saved','success');closeSheet();ordersView()}catch(err){toast(errMsg(err),'error')}});
  form.onsubmit=e=>{e.preventDefault();run($('#ds-save',sheet),null)};
  sheet.querySelectorAll('[data-next]').forEach(b=>b.onclick=()=>run(b,b.dataset.next));
  const comp=$('#ds-complete',sheet);if(comp)comp.onclick=()=>withBusy(comp,async()=>{try{throwIfError(await sb.rpc('set_order_status',{p_order_id:d.order_id,p_status:'completed'}));toast('Customer order completed','success');closeSheet();ordersView()}catch(err){toast(errMsg(err),'error')}});
 }

 /* ---------------- PRODUCTS ---------------- */
 async function productsView(){
  const rows=throwIfError(await sb.from('products').select('*, suppliers(name)').eq('fulfillment_type','dropshipping').neq('status','archived').order('updated_at',{ascending:false}).limit(300));
  body().innerHTML=`<div class="row wrap" style="gap:8px;margin-bottom:10px"><button class="btn btn-primary btn-sm" id="ds-add">Add dropshipping product</button><button class="btn btn-sm" id="ds-imp">Import CSV</button></div><div id="ds-import" hidden></div>`+
   (rows.map(p=>`<article class="card list-card mt" data-id="${esc(p.id)}">${p.images?.[0]?`<img class="thumb-sm" src="${esc(p.images[0])}" alt="" loading="lazy">`:'<div class="thumb-sm thumb-empty"></div>'}<div class="grow"><div class="title">${esc(p.name)}</div><div class="muted small">${esc(p.suppliers?.name||'No supplier')} &middot; cost ${money(p.purchase_price)} &middot; price ${money(p.selling_price)} &middot; gross ${money(num(p.selling_price)-num(p.purchase_price))}</div>
    <div class="row wrap" style="gap:6px;margin-top:6px"><select class="input" data-stock aria-label="Supplier stock" style="width:auto">${Object.entries(STOCK).map(([v,l])=>`<option value="${v}" ${v===p.supplier_stock_status?'selected':''}>${l}</option>`).join('')}</select>
    <button class="btn btn-sm" data-toggle>${p.status==='published'?'Disable (hide)':'Enable (publish)'}</button><button class="btn btn-sm" data-edit>Edit</button></div></div></article>`).join('')||'<div class="empty">No dropshipping products yet.</div>');
  const byId=Object.fromEntries(rows.map(p=>[p.id,p]));
  $('#ds-add').onclick=async()=>{await productForm(null,productsView);const f=$('#pf');if(f){f.elements.fulfillment_type.value='dropshipping';f.elements.fulfillment_type.dispatchEvent(new Event('change'))}};
  $('#ds-imp').onclick=()=>importPanel(rows);
  body().onchange=async e=>{const s=e.target.closest('[data-stock]');if(!s)return;const id=s.closest('.list-card').dataset.id;try{throwIfError(await sb.from('products').update({supplier_stock_status:s.value,supplier_checked_at:new Date().toISOString()}).eq('id',id));toast('Supplier stock updated','success')}catch(err){toast(errMsg(err),'error')}};
  body().onclick=async e=>{const c=e.target.closest('.list-card');if(!c)return;const p=byId[c.dataset.id];
   if(e.target.closest('[data-edit]'))productForm(p,productsView);
   else if(e.target.closest('[data-toggle]')){try{throwIfError(await sb.from('products').update({status:p.status==='published'?'draft':'published'}).eq('id',p.id));productsView()}catch(err){toast(errMsg(err),'error')}}};
 }
 function parseCsv(t){const rows=[];let r=[],f='',q=false;for(let i=0;i<t.length;i++){const c=t[i];if(q){if(c==='"'){if(t[i+1]==='"'){f+='"';i++}else q=false}else f+=c}else if(c==='"')q=true;else if(c===','){r.push(f);f=''}else if(c==='\n'||c==='\r'){if(c==='\r'&&t[i+1]==='\n')i++;r.push(f);f='';if(r.some(x=>x.trim()))rows.push(r);r=[]}else f+=c}r.push(f);if(r.some(x=>x.trim()))rows.push(r);return rows}
 function importPanel(existing){
  const h=$('#ds-import');h.hidden=false;
  h.innerHTML=`<div class="card"><p class="help">Import products you are allowed to list (your supplier's price list or feed, or your own sheet). Do not copy content from sites that forbid it. Header row required. Columns: <code>name</code> (required), supplier, supplier_ref, supplier_url, supplier_price, selling_price, brand, sku, description, images (https links separated by |), supplier_stock_status. Products are created as <strong>draft</strong>.</p><input type="file" id="ds-file" accept=".csv,text/csv"><label class="field"><span>or paste CSV</span><textarea class="input" id="ds-csv" rows="5"></textarea></label><button class="btn btn-primary btn-sm" id="ds-run">Import</button><div id="ds-out" class="help"></div></div>`;
  $('#ds-file').onchange=async e=>{const f=e.target.files[0];if(f)$('#ds-csv').value=await f.text()};
  $('#ds-run').onclick=ev=>withBusy(ev.currentTarget,async()=>{
   const out=$('#ds-out');try{const t=parseCsv($('#ds-csv').value.trim());if(t.length<2)throw Error('Add a header row and at least one product');
    const head=t[0].map(x=>x.trim().toLowerCase());if(!head.includes('name'))throw Error('A "name" column is required');if(t.length>201)throw Error('Import up to 200 rows at a time');
    let sup=throwIfError(await sb.from('suppliers').select('id,name'));const skus=new Set(existing.map(p=>(p.sku||'').toLowerCase()));let ok=0,skip=0;const errs=[];
    for(const [i,r] of t.slice(1).entries()){const g=k=>(r[head.indexOf(k)]||'').trim();
     try{const name=g('name');if(!name)throw Error('missing name');const sku=g('sku');if(sku&&skus.has(sku.toLowerCase())){skip++;continue}
      let sid=null;const sn=g('supplier');if(sn){let m=sup.find(s=>s.name.toLowerCase()===sn.toLowerCase());if(!m){m=throwIfError(await sb.from('suppliers').insert({name:sn}).select('id,name').single());sup=[...sup,m]}sid=m.id}
      const stock=g('supplier_stock_status')||'unknown';
      throwIfError(await sb.rpc('admin_create_product',{p_product:{name,sku,brand:g('brand'),description:g('description'),images:g('images').split('|').map(x=>x.trim()).filter(x=>/^https:\/\//i.test(x)),purchase_price:num(g('supplier_price')),selling_price:num(g('selling_price')),status:'draft',fulfillment_type:'dropshipping',supplier_id:sid,supplier_ref:g('supplier_ref'),supplier_url:g('supplier_url'),supplier_stock_status:stock},p_initial_quantity:0}));
      if(sku)skus.add(sku.toLowerCase());ok++}catch(err){errs.push(`Row ${i+2}: ${errMsg(err)}`)}}
    out.textContent=`Imported ${ok}, skipped ${skip} (SKU exists), failed ${errs.length}. ${errs.slice(0,5).join(' | ')}`;if(ok)productsView()}catch(err){out.textContent=errMsg(err)}})}

 /* ---------------- SUPPLIERS ---------------- */
 async function suppliersView(){
  const rows=throwIfError(await sb.from('suppliers').select('*').order('name'));
  body().innerHTML=`<button class="btn btn-primary btn-sm" id="sp-add">Add supplier</button>`+(rows.map(s=>`<article class="card list-card mt" data-id="${esc(s.id)}"><div class="grow"><div class="title">${esc(s.name)} ${s.active?'':'<span class="badge">Inactive</span>'}</div><div class="muted small">${esc(s.website||'')} ${esc(s.contact||'')}</div></div><button class="btn btn-sm" data-edit>Edit</button></article>`).join('')||'<div class="empty">No suppliers yet.</div>');
  const form=(s)=>{const sheet=openSheet(s?'Edit supplier':'Add supplier',`<form id="sp-form" novalidate><div class="form-grid"><label class="field full"><span>Name *</span><input class="input" name="name" maxlength="100" required value="${esc(s?.name)}"></label><label class="field"><span>Website</span><input class="input" name="website" type="url" placeholder="https://" value="${esc(s?.website)}"></label><label class="field"><span>Contact (phone / WhatsApp / email)</span><input class="input" name="contact" maxlength="300" value="${esc(s?.contact)}"></label><label class="field full"><span>Notes (terms, delivery time, how orders are placed)</span><textarea class="input" name="notes" maxlength="2000">${esc(s?.notes)}</textarea></label><label class="field full"><span><input type="checkbox" name="active" ${s?.active!==false?'checked':''}> Active</span></label></div><button class="btn btn-primary" type="submit" id="sp-save">Save</button></form>`);
   $('#sp-form',sheet).onsubmit=ev=>{ev.preventDefault();const f=ev.target.elements;if(f.name.value.trim().length<2)return toast('Enter the supplier name','error');
    withBusy($('#sp-save',sheet),async()=>{try{const row={name:f.name.value.trim(),website:f.website.value.trim()||null,contact:f.contact.value.trim()||null,notes:f.notes.value.trim()||null,active:f.active.checked};
     throwIfError(s?await sb.from('suppliers').update(row).eq('id',s.id):await sb.from('suppliers').insert(row));toast('Saved','success');closeSheet();suppliersView()}catch(err){toast(errMsg(err),'error')}})}};
  $('#sp-add').onclick=()=>form(null);
  body().onclick=e=>{const c=e.target.closest('.list-card');if(c&&e.target.closest('[data-edit]'))form(rows.find(x=>x.id===c.dataset.id))};
 }

 /* ---------------- PROFIT ---------------- */
 async function profitView(){
  const now=new Date(),from=S.range==='month'?new Date(now.getFullYear(),now.getMonth(),1):S.range==='30'?new Date(Date.now()-30*864e5):null;
  const r=throwIfError(await sb.rpc('admin_dropship_profit',{p_from:from?from.toISOString():null,p_to:null})),t=r.totals;
  const stat=(l,v,h)=>`<div class="card stat"><div class="label">${l}</div><div class="value">${v}</div>${h?`<div class="muted small">${h}</div>`:''}</div>`;
  body().innerHTML=`<div class="row wrap" style="gap:6px;margin-bottom:10px">${[['month','This month'],['30','Last 30 days'],['all','All time']].map(([k,l])=>`<button class="btn btn-sm ${S.range===k?'btn-primary':''}" data-range="${k}">${l}</button>`).join('')}</div>
   <p class="help">Completed customer orders only. <strong>Gross margin is not profit.</strong> Net profit counts only items where you ticked "costs are final".</p>
   <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px">
    ${stat('Customer revenue',money(t.revenue),t.realised_items+' items')}${stat('Supplier cost',money(t.supplier_cost))}${stat('Gross margin (before other costs)',money(t.gross_margin))}
    ${stat('Supplier shipping (recorded)',money(t.supplier_shipping))}${stat('Payment fees (recorded)',money(t.payment_fees))}${stat('Refunds (recorded)',money(t.refunds))}
    ${stat('Net profit (confirmed)',money(t.net_profit_confirmed),`${t.items_with_recorded_costs} items with final costs${t.items_missing_costs?` &middot; ${t.items_missing_costs} still missing costs`:''}`)}
    ${stat('Expected gross, open orders',money(t.expected_gross_open_orders),'Estimate, not confirmed')}${stat('Delivery fees charged',money(t.delivery_charged_info),'Shown for information only')}</div>
   <div class="table-wrap mt"><table><thead><tr><th>Order</th><th>Product</th><th>Qty</th><th>Revenue</th><th>Supplier cost</th><th>Gross</th><th>Net (confirmed)</th></tr></thead><tbody>
   ${(r.rows||[]).map(x=>`<tr><td>#${esc(x.order_number)}<br><span class="muted small">${esc(x.order_status)}</span></td><td>${esc(x.product_name)}</td><td>${x.quantity}</td><td>${money(x.revenue)}</td><td>${money(x.supplier_cost)}</td><td>${money(x.gross_margin)}</td><td>${x.net_recorded==null?'<span class="muted small">costs not final</span>':money(x.net_recorded)}</td></tr>`).join('')||'<tr><td colspan="7" class="muted">No dropshipping sales in this period.</td></tr>'}</tbody></table></div>`;
  body().onclick=e=>{const b=e.target.closest('[data-range]');if(b){S.range=b.dataset.range;profitView()}};
 }
 draw();
}});
