/* Shows approved customer reviews on the home page (reads Supabase RPC: public_reviews). */
(function(){
'use strict';
var URL_='https://gcmudhejegesvwdpkkdy.supabase.co';
var KEY='sb_publishable_aY7TUgrMK6vyj9tEusVa1Q_M2rxaDfu';
var main=document.getElementById('main-content');
if(!main)return;
var SHOW=6;

function el(tag,props,kids){
  var e=document.createElement(tag);
  if(props)for(var k in props){if(k==='text')e.textContent=props[k];else if(k==='style')e.style.cssText=props[k];else e.setAttribute(k,props[k])}
  (kids||[]).forEach(function(c){e.appendChild(c)});
  return e;
}
function stars(n){return '\u2605'.repeat(n)+'\u2606'.repeat(5-n)}
function fmt(d){try{return new Date(d).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'})}catch(e){return ''}}

function photoRow(r){
  var ph=r.photos||[];
  if(!ph.length)return null;
  return el('div',{style:'display:flex;flex-wrap:wrap;gap:6px'},ph.map(function(n){
    var u=URL_+'/storage/v1/object/public/review-photos/'+n;
    return el('a',{href:u,target:'_blank',rel:'noopener'},[el('img',{src:u,alt:'Customer photo',loading:'lazy',style:'width:64px;height:64px;object-fit:cover;border-radius:10px;display:block'})]);
  }));
}
function reviewCard(r){
  var kids=[el('div',{style:'color:#f59e0b;font-size:18px;letter-spacing:1px','aria-label':r.rating+' out of 5 stars',text:stars(r.rating)})];
  if(r.product_name)kids.push(el('div',{'class':'muted small',text:r.product_name}));
  kids.push(el('p',{style:'margin:0;white-space:pre-wrap;overflow-wrap:anywhere',text:r.comment}));
  var pr=photoRow(r);if(pr)kids.push(pr);
  kids.push(el('div',{'class':'muted small',style:'margin-top:auto',text:r.name+' \u00b7 '+fmt(r.created_at)}));
  return el('article',{'class':'card',style:'display:flex;flex-direction:column;gap:6px'},kids);
}

function render(data){
  if(!data||!data.count||!data.reviews||!data.reviews.length)return;   // nothing approved yet: show nothing
  var sec=el('section',{'aria-labelledby':'rv-title',id:'reviews-sec'});
  var head=el('div',{'class':'sh-head'},[
    el('div',null,[el('h2',{id:'rv-title',text:'Customer reviews'})]),
    el('span',{'class':'muted small','aria-label':'Average rating '+data.average+' out of 5 from '+data.count+' reviews',text:'\u2605 '+Number(data.average).toFixed(1)+' \u00b7 '+data.count+(data.count===1?' review':' reviews')})
  ]);
  var grid=el('div',{style:'display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(240px,1fr))'});
  var more=null;
  function paint(all){
    grid.replaceChildren.apply(grid,(all?data.reviews:data.reviews.slice(0,SHOW)).map(reviewCard));
    if(more)more.hidden=all||data.reviews.length<=SHOW;
  }
  more=el('button',{type:'button','class':'btn sm',style:'margin-top:12px',text:'Show all reviews'});
  more.addEventListener('click',function(){paint(true)});
  sec.appendChild(head);sec.appendChild(grid);sec.appendChild(more);
  paint(false);
  main.appendChild(sec);
}

fetch(URL_+'/rest/v1/rpc/public_reviews',{
  method:'POST',
  headers:{'Content-Type':'application/json','apikey':KEY},
  body:'{}'
}).then(function(r){return r.ok?r.json():null}).then(render).catch(function(){});
})();
