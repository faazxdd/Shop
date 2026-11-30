/* orders.html: shows supplier shipment status / tracking for dropshipping items of each order. */
(function(){
'use strict';
var U='https://gcmudhejegesvwdpkkdy.supabase.co';
var K='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdjbXVkaGVqZWdlc3Z3ZHBra2R5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQ5NDA0MjgsImV4cCI6MjExMDUxNjQyOH0.tVmMPquala5XtrCqztjUEoeDQYWAk4PJcnk515WoBKg';
var list=document.getElementById('list');
if(!list)return;
var cache={};
var TXT={preparing:'Being prepared by our supplier',shipped:'Shipped',delivered:'Delivered',cancelled:'Cancelled',returned:'Returned'};

function phoneFor(n){
  try{
    var l=(typeof Shop!=='undefined'&&Shop.myOrders&&Shop.myOrders.get())||[];
    for(var i=0;i<l.length;i++){if(String(l[i].n)===String(n))return l[i].p||''}
  }catch(e){}
  return '';
}
function el(tag,props,kids){
  var e=document.createElement(tag);
  if(props)for(var k in props){if(k==='text')e.textContent=props[k];else if(k==='style')e.style.cssText=props[k];else e.setAttribute(k,props[k])}
  (kids||[]).forEach(function(c){if(c)e.appendChild(c)});
  return e;
}
function draw(card,items){
  if(!items||!items.length||card.querySelector('.ship-slot'))return;
  var box=el('div',{'class':'ship-slot',style:'margin-top:12px;padding-top:10px;border-top:1px solid rgba(148,163,184,.35)'},[el('strong',{text:'Supplier shipment'})]);
  items.forEach(function(it){
    var kids=[el('div',{text:it.name+' \u2014 '+(TXT[it.stage]||it.stage)})];
    if(it.tracking_number){
      var line=el('div',{'class':'muted small'},[]);
      line.appendChild(document.createTextNode((it.carrier?it.carrier+' \u00b7 ':'')+'Tracking: '+it.tracking_number+' '));
      if(it.tracking_url&&/^https?:\/\//i.test(it.tracking_url))line.appendChild(el('a',{href:it.tracking_url,target:'_blank',rel:'noopener noreferrer',text:'Track parcel'}));
      kids.push(line);
    }
    box.appendChild(el('div',{style:'margin-top:6px'},kids));
  });
  card.appendChild(box);
}
function inject(){
  var cards=list.querySelectorAll('.order-card');
  for(var i=0;i<cards.length;i++){
    (function(card){
      if(card.querySelector('.ship-slot'))return;
      var n=card.getAttribute('data-n'),p=n&&phoneFor(n);
      if(!n||!p)return;
      var c=cache[n];
      if(c&&Date.now()-c.t<45000){draw(card,c.items);return}
      if(c&&c.busy)return;
      cache[n]={t:0,items:[],busy:true};
      fetch(U+'/rest/v1/rpc/order_shipments',{method:'POST',headers:{'Content-Type':'application/json',apikey:K,Authorization:'Bearer '+K},body:JSON.stringify({p_order_number:String(n),p_phone:p})})
        .then(function(r){return r.ok?r.json():[]}).then(function(d){
          cache[n]={t:Date.now(),items:Array.isArray(d)?d:[],busy:false};
          var live=list.querySelector('.order-card[data-n="'+n+'"]');
          if(live)draw(live,cache[n].items);
        }).catch(function(){cache[n]={t:Date.now(),items:[],busy:false}});
    })(cards[i]);
  }
}
new MutationObserver(inject).observe(list,{childList:true,subtree:true});
inject();
})();
