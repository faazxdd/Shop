/* Shop extras: rating + "N sold" on product cards, reviews and "Similar products" inside the product sheet. */
(function(){
'use strict';
var U='https://gcmudhejegesvwdpkkdy.supabase.co';
var K='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdjbXVkaGVqZWdlc3Z3ZHBra2R5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQ5NDA0MjgsImV4cCI6MjExMDUxNjQyOH0.tVmMPquala5XtrCqztjUEoeDQYWAk4PJcnk515WoBKg';
var HD={'Content-Type':'application/json',apikey:K,Authorization:'Bearer '+K};
function rpc(fn,body){return fetch(U+'/rest/v1/rpc/'+fn,{method:'POST',headers:HD,body:JSON.stringify(body)}).then(function(r){return r.ok?r.json():null})}
function get(path){return fetch(U+'/rest/v1/'+path,{headers:HD}).then(function(r){return r.ok?r.json():[]})}
function el(tag,props,kids){
  var e=document.createElement(tag);
  if(props)for(var k in props){if(k==='text')e.textContent=props[k];else if(k==='style')e.style.cssText=props[k];else e.setAttribute(k,props[k])}
  (kids||[]).forEach(function(c){if(c)e.appendChild(c)});
  return e;
}
function stars(n){return '\u2605'.repeat(n)+'\u2606'.repeat(5-n)}
function fmt(d){try{return new Date(d).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'})}catch(e){return ''}}
function money(v){return 'AED '+Number(v).toFixed(2)}

/* ---------- stats (rating + sold) ---------- */
var stats={},queued={},timer=null,waiting=[];
function fetchStats(ids,cb){
  var need=ids.filter(function(i){return stats[i]===undefined});
  if(!need.length){cb();return}
  waiting.push(cb);
  need.forEach(function(i){queued[i]=1});
  clearTimeout(timer);
  timer=setTimeout(function(){
    var batch=Object.keys(queued).slice(0,100),cbs=waiting;waiting=[];
    batch.forEach(function(i){delete queued[i]});
    rpc('product_stats',{p_ids:batch}).then(function(m){
      batch.forEach(function(i){stats[i]=(m&&m[i])||{sold:0,count:0,avg:null}});
    }).catch(function(){batch.forEach(function(i){stats[i]={sold:0,count:0,avg:null}})}).then(function(){cbs.forEach(function(f){f()})});
  },120);
}
function statText(s){
  var p=[];
  if(s&&s.count>0)p.push('\u2605 '+Number(s.avg).toFixed(1)+' ('+s.count+')');
  if(s&&s.sold>0)p.push(s.sold+' sold');
  return p.join(' \u00b7 ');
}
function typeText(s){return s&&s.type==='dropshipping'?'Dropshipping · ships from supplier':s&&s.type==='own_stock'?'Own stock':''}
function statTag(s){
  var t=statText(s),ty=typeText(s);
  if(!t&&!ty)return null;
  var kids=[];
  if(t)kids.push(el('div',{text:t}));
  if(ty)kids.push(el('div',{text:ty}));
  return el('div',{'class':'stat-tag muted small',style:'margin:2px 0 0'},kids);
}

function scanCards(){
  var map=[];
  document.querySelectorAll('.pc:not([data-st])').forEach(function(c){
    var b=c.querySelector('[data-fav]');if(!b)return;
    c.setAttribute('data-st','1');map.push({c:c,id:b.getAttribute('data-fav')});
  });
  if(!map.length)return;
  fetchStats(map.map(function(x){return x.id}),function(){
    map.forEach(function(x){
      if(!x.c.isConnected||x.c.querySelector('.stat-tag'))return;
      var t=statTag(stats[x.id]),h=x.c.querySelector('.pt');
      if(t&&h&&h.parentNode)h.parentNode.insertBefore(t,h.nextSibling);
    });
  });
}

/* ---------- product sheet ---------- */
function reviewItem(r){
  var kids=[
    el('div',{style:'color:#f59e0b;letter-spacing:1px','aria-label':r.rating+' out of 5 stars',text:stars(r.rating)}),
    el('p',{style:'margin:4px 0;white-space:pre-wrap;overflow-wrap:anywhere',text:r.comment})
  ];
  if((r.photos||[]).length)kids.push(el('div',{style:'display:flex;flex-wrap:wrap;gap:6px;margin:4px 0'},r.photos.map(function(n){
    var u=U+'/storage/v1/object/public/review-photos/'+n;
    return el('a',{href:u,target:'_blank',rel:'noopener'},[el('img',{src:u,alt:'Customer photo',loading:'lazy',style:'width:64px;height:64px;object-fit:cover;border-radius:10px;display:block'})]);
  })));
  kids.push(el('div',{'class':'muted small',text:r.name+' \u00b7 '+fmt(r.created_at)}));
  return el('div',{style:'padding:10px 0;border-top:1px solid rgba(148,163,184,.3)'},kids);
}
function simCard(p){
  var img=(p.images||[])[0];
  return el('button',{type:'button','data-open':p.id,'aria-label':'View '+p.name,style:'min-width:0;width:100%;text-align:left;background:none;border:0;padding:0;cursor:pointer;color:inherit;font:inherit'},[
    el('div',{style:'aspect-ratio:1/1;border-radius:14px;overflow:hidden;background:rgba(148,163,184,.15);display:flex;align-items:center;justify-content:center'},[
      img?el('img',{src:img,alt:'',loading:'lazy',style:'width:100%;height:100%;object-fit:contain;padding:8px;box-sizing:border-box'}):null
    ]),
    el('div',{style:'margin-top:6px;font-weight:600;font-size:14px;line-height:1.25;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden',text:p.name}),
    el('div',{style:'font-size:14px',text:money(p.selling_price)}),
    el('div',{'class':'sim-stat muted small','data-sid':p.id})
  ]);
}
function loadSimilar(pdt,id,holder){
  get('public_products?id=eq.'+id+'&select=category_id,brand,variant_group').then(function(cur){
    cur=cur&&cur[0];if(!cur)return;
    var sel='select=id,name,images,selling_price,stock_status,variant_group';
    var q1=cur.category_id?get('public_products?category_id=eq.'+cur.category_id+'&id=neq.'+id+'&'+sel+'&limit=16'):Promise.resolve([]);
    return q1.then(function(a){
      if(a.length>=8)return a;
      return get('public_products?id=neq.'+id+'&'+sel+'&limit=16').then(function(b){
        var seen={};a.forEach(function(x){seen[x.id]=1});
        return a.concat(b.filter(function(x){return !seen[x.id]}));
      });
    }).then(function(rows){
      var seenG={};if(cur.variant_group)seenG[cur.variant_group]=1;
      var out=[];
      rows.forEach(function(p){
        if(p.variant_group){if(seenG[p.variant_group])return;seenG[p.variant_group]=1}
        if(out.length<10)out.push(p);
      });
      out=out.slice(0,12);
      if(!out.length||!pdt.isConnected||pdt.getAttribute('data-xid')!==id)return;
      holder.appendChild(el('strong',{text:'Similar products'}));
      var cards=out.map(simCard);
      cards.forEach(function(c,i){if(i>=6)c.hidden=true});
      holder.appendChild(el('div',{'class':'sim-grid'},cards));
      if(cards.length>6){
        var more=el('button',{type:'button','class':'btn sm',style:'margin-top:8px',text:'Show more'});
        more.addEventListener('click',function(){cards.forEach(function(c){c.hidden=false});more.hidden=true});
        holder.appendChild(more);
      }
      fetchStats(out.map(function(p){return p.id}),function(){
        out.forEach(function(p){
          var n=holder.querySelector('[data-sid="'+p.id+'"]');if(n)n.textContent=[statText(stats[p.id]),typeText(stats[p.id])].filter(Boolean).join(' · ');
        });
      });
    });
  }).catch(function(){});
}
function scanSheet(){
  var pdt=document.querySelector('#sheet .pdt');
  if(!pdt)return;
  var fav=pdt.querySelector('[data-fav]');if(!fav)return;
  var id=fav.getAttribute('data-fav');
  if(pdt.getAttribute('data-xid')===id)return;
  pdt.setAttribute('data-xid',id);
  var rvHolder=el('div',{'class':'rv-block',style:'margin-top:16px'}),simHolder=el('div',{'class':'sim-block',style:'margin-top:20px'});
  (pdt.parentNode||pdt).appendChild(rvHolder);(pdt.parentNode||pdt).appendChild(simHolder);
  fetchStats([id],function(){
    var big=pdt.querySelector('.big'),t=statTag(stats[id]);
    if(t&&big&&pdt.isConnected&&!pdt.querySelector('.stat-tag'))big.parentNode.insertBefore(t,big.nextSibling);
  });
  rpc('public_reviews',{p_product_id:id}).then(function(d){
    if(!d||!d.count||!pdt.isConnected||pdt.getAttribute('data-xid')!==id)return;
    rvHolder.appendChild(el('strong',{text:'Customer reviews'}));
    rvHolder.appendChild(el('div',{'class':'muted small',style:'margin:2px 0 6px',text:'\u2605 '+Number(d.average).toFixed(1)+' \u00b7 '+d.count+(d.count===1?' review':' reviews')}));
    rvHolder.appendChild(el('div',null,d.reviews.slice(0,5).map(reviewItem)));
  }).catch(function(){});
  loadSimilar(pdt,id,simHolder);
}

var css=document.createElement('style');
css.textContent='#sheet .pd{grid-template-columns:minmax(0,1fr)}'+
 '@media(min-width:720px){#sheet .pd{grid-template-columns:minmax(0,5fr) minmax(0,6fr)}}'+
 '#sheet .pdt{grid-template-columns:minmax(0,1fr)}#sheet .pdi,#sheet .pdt{min-width:0}'+
 '#sheet .rv-block,#sheet .sim-block{grid-column:1/-1;min-width:0;max-width:100%}'+
 '#sheet .sim-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 12px;padding:10px 0 4px}'+
 '@media(min-width:720px){#sheet .sim-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}'+
 '#sheet .sim-grid [hidden]{display:none}';
document.head.appendChild(css);

var t2=null;
function scan(){scanCards();scanSheet()}
new MutationObserver(function(){clearTimeout(t2);t2=setTimeout(scan,60)}).observe(document.body,{childList:true,subtree:true});
scan();
})();
