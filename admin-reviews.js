/* Admin: approve, hide or delete customer reviews (per product, with photos). Writes are protected by database RLS (admins only). */
Tabs.push({key:'reviews',order:5.5,label:'Reviews',ico:'<span aria-hidden="true">&#9733;</span>',async render(el){
 const rows=throwIfError(await sb.from('reviews').select('id,display_name,product_name,rating,comment,photos,approved,created_at,orders(order_number)').order('created_at',{ascending:false}).limit(200));
 const byId=Object.fromEntries(rows.map(r=>[r.id,r]));
 const stars=n=>'\u2605'.repeat(n)+'\u2606'.repeat(5-n);
 const url=n=>sb.storage.from('review-photos').getPublicUrl(n).data.publicUrl;
 const photos=r=>(r.photos||[]).length?`<div class="row wrap" style="gap:8px;margin:0 0 10px">${r.photos.map(n=>`<a href="${esc(url(n))}" target="_blank" rel="noopener"><img src="${esc(url(n))}" alt="Review photo" loading="lazy" style="width:72px;height:72px;object-fit:cover;border-radius:10px"></a>`).join('')}</div>`:'';
 const card=r=>`<article class="card mt"><div class="between"><strong>${esc(r.display_name)}</strong><span class="muted small">Order #${esc(r.orders?.order_number??'')} &middot; ${esc(fmtDate(r.created_at))}</span></div><p class="muted small" style="margin:4px 0 0">${esc(r.product_name||'')}</p><p style="margin:6px 0;font-size:20px;color:#f59e0b" aria-label="${r.rating} out of 5">${stars(r.rating)}</p><p style="margin:0 0 10px;white-space:pre-wrap">${esc(r.comment)}</p>${photos(r)}<div class="row wrap" style="gap:8px">${r.approved?`<button class="btn btn-sm" data-rv="hide" data-id="${esc(r.id)}">Hide</button>`:`<button class="btn btn-primary btn-sm" data-rv="approve" data-id="${esc(r.id)}">Approve</button>`}<button class="btn btn-sm" data-rv="delete" data-id="${esc(r.id)}">Delete</button></div></article>`;
 const pending=rows.filter(r=>!r.approved),live=rows.filter(r=>r.approved);
 el.innerHTML=`<section><h2>Waiting for approval <span class="badge">${pending.length}</span></h2>${pending.map(card).join('')||'<p class="muted">No reviews waiting.</p>'}</section><section class="mt"><h2>Shown on the shop <span class="badge">${live.length}</span></h2>${live.map(card).join('')||'<p class="muted">No approved reviews yet.</p>'}</section>`;
 el.onclick=e=>{const b=e.target.closest('[data-rv]');if(!b)return;const id=b.dataset.id,act=b.dataset.rv;
  withBusy(b,async()=>{try{
   if(act==='delete'){if(!(await confirmDialog('Delete this review and its photos permanently?','Delete',true)))return;
    throwIfError(await sb.from('reviews').delete().eq('id',id));
    const ph=byId[id]?.photos||[];if(ph.length){try{await sb.storage.from('review-photos').remove(ph)}catch(_){}}}
   else throwIfError(await sb.from('reviews').update({approved:act==='approve'}).eq('id',id));
   toast(act==='approve'?'Review approved':act==='hide'?'Review hidden':'Review deleted','success');showTab('reviews');
  }catch(err){toast(errMsg(err),'error')}})};
}});
