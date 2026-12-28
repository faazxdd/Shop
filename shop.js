/* shop.js - UI layer for the customer pages (works with supabase.js, does not touch the admin files) */
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
const IC={user:'<circle cx="12" cy="8" r="4"/><path d="M4 22v-2a8 8 0 0 1 16 0v2"/>',sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/>',moon:'<path d="M20 15a9 9 0 0 1-11-11 9 9 0 1 0 11 11Z"/>',
search:'<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
heart:'<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21.2l7.8-7.7 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>',
bag:'<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><path d="M3 6h18M16 10a4 4 0 0 1-8 0"/>',
home:'<path d="m3 11 9-8 9 8"/><path d="M5 10v10h14V10"/>',
grid:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
list:'<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
plus:'<path d="M12 5v14M5 12h14"/>',minus:'<path d="M5 12h14"/>',x:'<path d="M18 6 6 18M6 6l12 12"/>',check:'<path d="m5 12 5 5 9-10"/>',
copy:'<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
phone:'<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>',
chat:'<path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 8.5 8.5 0 0 1-3.8-.9L3 21l2-5.2A8.4 8.4 0 1 1 21 11.5z"/>',
shield:'<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
clock:'<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
box:'<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/>',
alert:'<circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>'};
const ic=(n,f)=>`<svg class="ic" viewBox="0 0 24 24" fill="${f?'currentColor':'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${IC[n]}</svg>`;
/* Header-only Lucide icon paths; keep the storefront's existing icon helper untouched. */
const HEADER_ICONS={
 user:'<path d="M18 20a6 6 0 0 0-12 0"/><circle cx="12" cy="10" r="4"/>',
 sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/>',
 moon:'<path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6.5 6.5 0 0 0 8.268 8.268c.344-.215.825-.003.803.401"/>',
 search:'<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
 heart:'<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78Z"/>',
 bag:'<path d="M6 7h12l1 13H5L6 7Z"/><path d="M9 7a3 3 0 0 1 6 0"/>'
};
const headerIc=name=>`<svg class="header-icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${HEADER_ICONS[name]||''}</svg>`;

/* ---------- small helpers used by the pages ---------- */
function fmtDate(v){const d=new Date(v);return isNaN(d)?'':d.toLocaleString('en-GB',{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'})}
async function withBusy(btn,fn){if(btn.disabled)return;btn.disabled=true;btn.classList.add('busy');try{return await fn()}finally{btn.disabled=false;btn.classList.remove('busy')}}
let _tt;function toast(m,t){let e=$('#toast');if(!e){e=document.createElement('div');e.id='toast';e.setAttribute('role','status');document.body.append(e)}e.className='toast '+(t||'');e.textContent=m;clearTimeout(_tt);requestAnimationFrame(()=>e.classList.add('show'));_tt=setTimeout(()=>e.classList.remove('show'),2200)}
let _dlg, _returnFocus, syncProductQuantity;
function sheet(html){syncProductQuantity=null;_returnFocus=document.activeElement;let o=$('#sheet');if(!o){o=document.createElement('div');o.id='sheet';o.className='ov';o.addEventListener('click',e=>{if(e.target===o||e.target.closest('[data-close]'))closeSheet()});document.body.append(o)}o.innerHTML=`<div class="sh" role="dialog" aria-modal="true" aria-label="Product details or confirmation" tabindex="-1">${html}</div>`;o.inert=false;o.setAttribute('aria-hidden','false');o.getBoundingClientRect();o.classList.add('open');document.body.classList.add('lock');o.querySelector('.sh').focus()}
function closeSheet(){syncProductQuantity=null;const o=$('#sheet');if(o){o.classList.remove('open');o.inert=true;o.setAttribute('aria-hidden','true')}document.body.classList.remove('lock');_returnFocus?.focus();if(_dlg){const d=_dlg;_dlg=null;d(false)}}
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeSheet();if(e.key==='Tab'&&$('#sheet.open')){const a=$$('#sheet button:not(:disabled),#sheet a[href],#sheet select,#sheet input');const first=a[0],last=a.at(-1);if(e.shiftKey&&(document.activeElement===first||document.activeElement.classList.contains('sh'))){e.preventDefault();last?.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus()}}});
function confirmDialog(msg,ok='Confirm'){return new Promise(res=>{_dlg=res;sheet(`<button class="x" data-close aria-label="Close">${ic('x')}</button><p class="dm">${esc(msg)}</p><div class="dr"><button class="btn" data-close>Cancel</button><button class="btn dark" data-ok>${esc(ok)}</button></div>`);$('#sheet [data-ok]').onclick=()=>{_dlg=null;closeSheet();res(true)}})}
const emptyHtml=(i,t,p,b)=>`<div class="empty"><div class="big">${ic(i)}</div><h2>${esc(t)}</h2>${p?`<p>${p}</p>`:''}${b||''}</div>`;

/* ---------- products ---------- */
const PC=Object.create(null);
function recentIds(){try{const a=JSON.parse(localStorage.getItem('fz_recent')||'[]');return Array.isArray(a)?a.filter(x=>typeof x==='string').slice(0,8):[]}catch{return []}}
function rememberProduct(id){try{localStorage.setItem('fz_recent',JSON.stringify([id,...recentIds().filter(x=>x!==id)].slice(0,8)));window.dispatchEvent(new Event('recent-changed'))}catch{}}
async function shareProduct(p){const url=new URL('products.html',location.href);url.searchParams.set('product',p.id);try{if(navigator.share){await navigator.share({title:p.name,url:url.href});return}if(navigator.clipboard){await navigator.clipboard.writeText(url.href);toast('Product link copied','ok');return}}catch(e){if(e.name==='AbortError')return}window.prompt('Copy product link',url.href)}

const stockOf=p=>/out/i.test(p.stock_status||'')?'out':/low/i.test(p.stock_status||'')?'low':'in';
function cardQuantity(id){return Shop.cart.get().find(line=>line.product_id===id)?.quantity||0}
function cardCartButtons(id,quantity,out,limit){
  const style='touch-action:manipulation;white-space:nowrap';
  if(!quantity)return `<button type="button" class="btn sm" style="${style}" data-add="${id}" ${out||!limit?'disabled':''}>${ic('plus')}Add</button>`;
  return `<div role="group" aria-label="Cart quantity" style="display:inline-flex;align-items:center;gap:4px;touch-action:manipulation">
    <button type="button" class="btn sm" style="${style};min-width:32px;padding-inline:5px" data-card-minus="${id}" aria-label="Remove one">−</button>
    <span data-card-count aria-live="polite">${quantity}</span>
    <button type="button" class="btn sm" style="${style};min-width:32px;padding-inline:5px" data-add="${id}" aria-label="Add one" ${out||quantity>=limit?'disabled':''}>+</button>
  </div>`;
}
function productCardHtml(p) {
  PC[p.id]=p;
  const stock=stockOf(p),image=(p.images||[])[0],saved=Shop.favs.has(p.id),id=esc(p.id);
  return `<article class="pc"><div><div class="pi">
    <button class="product-image-button" data-open="${id}" aria-label="View ${esc(p.name)}">${image?`<img loading="lazy" decoding="async" src="${esc(image)}" alt="${esc(p.name)}">`:`<span class="missing-photo">${ic('box')}No image</span>`}</button>
    ${stock!=='in'?`<span class="bdg ${stock}">${stock==='out'?'Out of stock':'Low stock'}</span>`:''}
    <button class="hb ${saved?'on':''}" data-fav="${id}" aria-pressed="${saved}" aria-label="Save ${esc(p.name)}">${ic('heart',saved)}</button>
    </div><div class="pm">${esc(p.category_name||'')}</div><h3 class="pt"><button class="product-title-button" data-open="${id}">${esc(p.name)}</button></h3></div>
    <div class="pf"><span class="price">${money(p.selling_price)}${p.compare_at_price>p.selling_price?`<del>${money(p.compare_at_price)}</del><small class="offer">Save ${Math.round((1-p.selling_price/p.compare_at_price)*100)}%</small>`:''}</span>
    <div data-card-cart="${id}" data-out="${stock==='out'}">${cardCartButtons(id,cardQuantity(p.id),stock==='out',cartLimit(p.id))}</div></div></article>`;
}
async function openProduct(id){let p=PC[id];if(!p){try{p=await Shop.product(id)}catch(e){return toast(errMsg(e),'bad')}}if(!p)return toast('Product is no longer available','bad');PC[id]=p;rememberProduct(id);
const im=p.images||[],s=stockOf(p),sv=Shop.favs.has(p.id);let q=1;
sheet(`<button class="x" data-close aria-label="Close">${ic('x')}</button><div class="pd"><div class="pdi"><div class="pi">${im[0]?`<img id="pd-img" src="${esc(im[0])}" alt="${esc(p.name)}">`:ic('box')}</div>${im.length>1?`<div class="th">${im.map((u,i)=>`<button class="${i?'':'on'}" data-th="${esc(u)}" aria-label="Image ${i+1}"><img src="${esc(u)}" alt=""></button>`).join('')}</div>`:''}</div><div class="pdt"><div class="pm">${esc(p.category_name||'')}</div><h2>${esc(p.name)}</h2><div class="big">${money(p.selling_price)}${p.compare_at_price>p.selling_price?` <del class="small muted">${money(p.compare_at_price)}</del>`:''}</div><div id="variant-options"></div><div><span class="st ${s}">${s==='out'?'Out of stock':s==='low'?'Low stock':'In stock'}</span></div>${p.description?`<p class="muted">${esc(p.description)}</p>`:''}<button class="btn" id="share-product" type="button">Share product</button><div class="row" style="align-items:center"><div class="qty"><button id="pq-" aria-label="Less">${ic('minus')}</button><span id="pq">1</span><button id="pq+" aria-label="More">${ic('plus')}</button></div><button class="btn dark" id="pq-add" ${s==='out'||cartLimit(p.id)<=cardQuantity(p.id)?'disabled':''}>${ic('bag')}Add to cart</button><button class="btn" data-fav="${esc(p.id)}">${ic('heart',sv)}${sv?'Saved':'Save'}</button></div></div></div>`);
if(p.variant_group){Shop.products({variantGroup:p.variant_group,limit:100}).then(rows=>{
const root=$('#variant-options');if(!root)return;
const variants=rows.filter(v=>v.variant_group===p.variant_group);
const keys=[...new Set(variants.flatMap(v=>Object.keys(v.attributes||{})))];
if(!keys.length){root.innerHTML='<label class="field"><span>Choose variant</span><select class="in" id="variant-select">'+variants.map(v=>`<option value="${esc(v.id)}" ${v.id===p.id?'selected':''}>${esc(v.name)} · ${money(v.selling_price)}</option>`).join('')+'</select>';$('#variant-select').onchange=e=>openProduct(e.target.value);return}
const selected={...(p.attributes||{})};
const colorNames={black:'#111827',white:'#ffffff',red:'#dc2626',blue:'#2563eb',navy:'#1e3a8a',green:'#16a34a',yellow:'#eab308',grey:'#9ca3af',gray:'#9ca3af',pink:'#ec4899',purple:'#9333ea',brown:'#92400e',orange:'#ea580c',beige:'#d6c2a1'};
const isColor=k=>/colou?r/i.test(k);
const swatch=v=>{const x=String(v).trim().toLowerCase();return /^#[0-9a-f]{6}$/i.test(x)?x:(colorNames[x]||'#d1d5db')};
root.innerHTML=keys.map(key=>{
const values=[...new Set(variants.map(v=>String((v.attributes||{})[key]??'')).filter(Boolean))];
return `<fieldset class="variant-choice"><legend>${esc(key)} <span>${esc(String(selected[key]??''))}</span></legend><div class="variant-values">${values.map(value=>isColor(key)?`<button type="button" class="variant-swatch ${String(selected[key])===value?'selected':''}" data-variant-key="${esc(key)}" data-variant-value="${esc(value)}" aria-label="${esc(key)}: ${esc(value)}" aria-pressed="${String(selected[key])===value}" title="${esc(value)}"><span style="--variant-swatch:${swatch(value)}"></span></button>`:`<button type="button" class="variant-value ${String(selected[key])===value?'selected':''}" data-variant-key="${esc(key)}" data-variant-value="${esc(value)}" aria-pressed="${String(selected[key])===value}">${esc(value)}</button>`).join('')}</div></fieldset>`
}).join('');
root.onclick=e=>{
const button=e.target.closest('[data-variant-key]');if(!button)return;
const key=button.dataset.variantKey,value=button.dataset.variantValue;
const match=variants.find(v=>keys.every(k=>String((v.attributes||{})[k]??'')===String(k===key?value:selected[k]??'')));
if(!match){toast('That combination is not available','bad');return}
openProduct(match.id);
};
}).catch(e=>toast(errMsg(e),'bad'))}
const zoom=$('#pd-img');if(zoom){zoom.tabIndex=0;zoom.setAttribute('role','button');zoom.setAttribute('aria-label','Toggle image zoom');zoom.onclick=()=>zoom.classList.toggle('zoomed');zoom.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();zoom.click()}}}
$('#share-product').onclick=()=>shareProduct(p);const sh=$('#sheet');sh.onclick=e=>{const t=e.target.closest('[data-th]');if(t){const old=$('#pd-img');if(old)old.src=t.dataset.th;else{const img=document.createElement('img');img.id='pd-img';img.alt=p.name;img.src=t.dataset.th;$('.pdi .pi',sh).replaceChildren(img)}$$('.th button',sh).forEach(b=>b.classList.toggle('on',b===t))}};
const quantityLabel=$('#pq');
const minusButton=$('#pq-');
const plusButton=document.getElementById('pq+');
const add=$('#pq-add');
const sync=delta=>{
  const remaining=s==='out'?0:Math.max(0,cartLimit(p.id)-cardQuantity(p.id));
  q=Math.min(remaining,Math.max(1,q+delta));
  if(quantityLabel.textContent!==String(q)){
    quantityLabel.textContent=q;
    motionPulse(quantityLabel);
  }
  minusButton.disabled=q<=1;
  plusButton.disabled=q>=remaining;
  add.disabled=!remaining||add.classList.contains('busy');
};
syncProductQuantity=()=>sync(0);
minusButton.onclick=()=>sync(-1);
plusButton.onclick=()=>sync(1);
sync(0);
add.onclick=async()=>{
  await withBusy(add,async()=>{
    try{
      const changed=await changeCartQuantity(p.id,q);
      if(changed&&add.isConnected&&$('#sheet.open'))closeSheet();
      if(changed)toast('Added to cart','ok');
      else toast('Maximum quantity reached','bad');
    }catch(error){toast(errMsg(error),'bad')}
  });
  if(add.isConnected)sync(0);
}}
document.addEventListener('click',e=>{
const f=e.target.closest('[data-fav]');if(f){e.preventDefault();e.stopPropagation();const id=f.dataset.fav,on=Shop.favs.toggle(id);$$('[data-fav]').forEach(b=>{if(b.dataset.fav===id){b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on));b.innerHTML=ic('heart',on)+(b.classList.contains('btn')?(on?'Saved':'Save'):'')}});motionPulse(f.querySelector('svg'));toast(on?'Saved for later':'Removed from saved');return}
const minus=e.target.closest('[data-card-minus]');
if(minus){e.stopPropagation();const id=minus.dataset.cardMinus;changeCartQuantity(id,-1).catch(error=>toast(errMsg(error),'bad'));return}
const a=e.target.closest('[data-add]');if(a){if(a.disabled||stockOf(PC[a.dataset.add]||{})==='out')return;e.stopPropagation();changeCartQuantity(a.dataset.add,1).catch(error=>toast(errMsg(error),'bad'));return}
const o=e.target.closest('[data-open]');if(o)openProduct(o.dataset.open)});

/* ---------- header, dock, footer, settings ---------- */
const NAV=[['home','index.html','Home','home'],['shop','products.html','Products','grid'],['saved','products.html?saved=1','Saved','heart'],['orders','orders.html','My orders','list'],['cart','cart.html','Cart','bag']];
function counts(){const c=Shop.cart.count(),f=Shop.favs.get().length;$$('[data-cartcount]').forEach(e=>e.textContent=c||'');$$('[data-favcount]').forEach(e=>e.textContent=f||'')}
function renderSiteHeader(active){
$('#util').className='util';$('#util').innerHTML=`<div><b data-biz>FZ Cart</b><span class="hide-s"></span></div><div class="u2"><a id="u-wa" hidden target="_blank" rel="noopener"></a><a href="orders.html">Track order</a></div>`;
const h=$('#site-header');h.className='hd';
h.innerHTML=`<div class="hd-in"><a class="brand" href="index.html" aria-label="FZ Cart home"><span class="mark brand-logo"><img src="icons/logo.png" width="42" height="18" alt=""></span><span><b data-biz>FZ Cart</b></span></a><nav class="nav" aria-label="Main">${NAV.slice(0,4).map(n=>`<a href="${n[1]}" class="${n[0]===active?'on':''}">${n[2]}</a>`).join('')}</nav><div class="acts"><a class="ib" href="account.html" aria-label="My account">${headerIc('user')}</a><button class="ib" id="theme-switch" type="button" aria-label="Switch theme"></button><a class="ib" href="products.html?focus=1" aria-label="Search products">${headerIc('search')}</a><a class="ib" href="products.html?saved=1" aria-label="Wishlist">${headerIc('heart')}<i class="cnt" data-favcount></i></a><a class="btn dark" href="cart.html" aria-label="Cart">${headerIc('bag')}<span class="cart-label">Cart</span><i class="cnt" data-cartcount></i></a></div></div>`;
$('#site-footer').className='ft';
$('#site-footer').innerHTML=`<b data-biz>FZ Cart</b><a href="products.html">Products</a><a href="orders.html">Orders</a><a href="account.html">My account</a><div id="f-contact"></div><div class="cp">&copy; ${new Date().getFullYear()} <span data-biz>FZ Cart</span></div>`;
if(!$('.dock')){const d=document.createElement('nav');d.className='dock';d.setAttribute('aria-label','Quick navigation');d.innerHTML=NAV.map(n=>`<a href="${n[1]}" class="${n[0]===active?'on':''}">${ic(n[3])}<span>${n[2].replace('My orders','Orders')}</span>${n[0]==='cart'?'<i class="cnt" data-cartcount></i>':''}</a>`).join('');document.body.append(d);motionDock(d)}
counts();const toggle=$('#theme-switch');function paintTheme(){const dark=document.documentElement.dataset.shopTheme==='dark';toggle.innerHTML=headerIc(dark?'sun':'moon');toggle.setAttribute('aria-label',dark?'Switch to light mode':'Switch to dark mode');document.querySelector('meta[name="theme-color"]').content=dark?'#101010':'#ffffff'}toggle.onclick=()=>{const next=document.documentElement.dataset.shopTheme==='dark'?'light':'dark';document.documentElement.dataset.shopTheme=next;try{localStorage.setItem('shop-theme',next)}catch{}paintTheme()};paintTheme()}
function updateCardQuantities(){
  syncProductQuantity?.();
  const quantities=new Map(Shop.cart.get().map(line=>[line.product_id,line.quantity]));
  for(const control of document.querySelectorAll('[data-card-cart]')){
    const id=control.dataset.cardCart;
    const quantity=quantities.get(id)||0;
    const count=control.querySelector('[data-card-count]');
    if(count&&quantity){
      if(count.textContent!==String(quantity)){count.textContent=quantity;motionPulse(count)}
      control.querySelector('[data-add]').disabled=control.dataset.out==='true'||quantity>=cartLimit(id);
    }else if(Boolean(count)!==Boolean(quantity)){
      const focused=control.contains(document.activeElement);
      control.innerHTML=cardCartButtons(esc(id),quantity,control.dataset.out==='true',cartLimit(id));
      motionPulse(control.querySelector('[data-card-count]'));
      if(focused)(control.querySelector('[data-add]:not(:disabled)')||control.querySelector('[data-card-minus]'))?.focus({preventScroll:true});
    }else if(!quantity){
      control.querySelector('[data-add]').disabled=control.dataset.out==='true'||cartLimit(id)===0;
    }
  }
}
let previousCartCount=Shop.cart.count();
window.addEventListener('cart-changed',()=>{
  counts();updateCardQuantities();
  const next=Shop.cart.count();
  if(next>previousCartCount)document.querySelectorAll('[data-cartcount]').forEach(badge=>motionPulse(badge.parentElement.querySelector('svg')));
  previousCartCount=next;
});
window.addEventListener('cart-stock-limit',updateCardQuantities);
window.addEventListener('storage',event=>{if(event.key===Shop.cart.KEY){previousCartCount=Shop.cart.count();counts();updateCardQuantities()}});window.addEventListener('favs-changed',counts);
async function applyBusinessSettings(){
try{const s=await Shop.settings();if(!s)return null;window._shopSettings=s;
const n=/^(?:fz|fc)\s*cart$/i.test(s.business_name||'')?'FZ Cart':s.business_name||'FZ Cart';$$('[data-biz]').forEach(e=>e.textContent=n);
const raw=(s.contact_phone||'').trim(),d=raw.replace(/\D/g,'');
if(d){const w=$('#u-wa');if(w){w.href='https://wa.me/'+d;w.textContent='WhatsApp '+raw;w.hidden=false}
const c=$('#f-contact');if(c)c.innerHTML=`<strong style="color:#fff">${esc(raw)}</strong><div class="row mt"><a class="btn sm" style="display:inline-flex;background:#fff;color:#0f172a" href="tel:${esc(raw.replace(/[^+\d]/g,''))}">Call</a><a class="btn sm" style="display:inline-flex;background:#fff;color:#0f172a" target="_blank" rel="noopener" href="https://wa.me/${d}">WhatsApp</a></div>`}
window.dispatchEvent(new Event('settings-loaded'));return s}catch(e){console.error(e);return null}}
if('serviceWorker'in navigator)addEventListener('load',()=>navigator.serviceWorker.register('service-worker.js').catch(()=>{}));

// Handle broken product image URLs without a broken-image icon.
document.addEventListener('error',e=>{const img=e.target;if(!(img instanceof HTMLImageElement)||!img.closest('.pi'))return;const placeholder=document.createElement('span');placeholder.className='missing-photo';placeholder.innerHTML=ic('box')+'Image unavailable';img.replaceWith(placeholder)},true);

// Keyboard access for product cards, without intercepting nested controls.
document.addEventListener('keydown',e=>{if(!['Enter',' '].includes(e.key)||!e.target.matches('[data-open]:not(button)'))return;e.preventDefault();openProduct(e.target.dataset.open)});

window.addEventListener('storage',counts);

window.addEventListener('offline',()=>toast('You are offline. Reconnect to check prices or place an order.','bad'));


/* load shop extras (sold counts, product reviews) */
(function(){var s=document.createElement('script');s.src='shop-extras.js?v=6';s.defer=true;document.head.appendChild(s)})();
