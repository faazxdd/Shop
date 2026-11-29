/* Customer reviews for orders.html (delivered orders only).
   Talks to Supabase RPC: submit_review. Reviews show publicly after admin approval. */
(function(){
'use strict';
var URL_='https://gcmudhejegesvwdpkkdy.supabase.co';
var KEY='sb_publishable_aY7TUgrMK6vyj9tEusVa1Q_M2rxaDfu';
var list=document.getElementById('list');
if(!list)return;

var state={};            // per-order draft, survives the 30s list refresh
var DONE_KEY='rv-done';
function getDone(){try{return JSON.parse(localStorage.getItem(DONE_KEY)||'[]')}catch(e){return[]}}
function markDone(n){try{var d=getDone();if(d.indexOf(String(n))<0)d.push(String(n));localStorage.setItem(DONE_KEY,JSON.stringify(d))}catch(e){}}
function isDone(n){return getDone().indexOf(String(n))>=0}

function phoneFor(n){
  try{
    var l=(typeof Shop!=='undefined'&&Shop.myOrders&&Shop.myOrders.get())||[];
    for(var i=0;i<l.length;i++){if(String(l[i].n)===String(n))return l[i].p||''}
  }catch(e){}
  return '';
}

var ERRORS={
  invalid_phone:'Could not verify this order. Please re-add it using the order number and phone.',
  invalid_rating:'Please choose a star rating.',
  invalid_comment:'Please write at least 3 characters (max 500).',
  order_not_found:'Could not verify this order.',
  order_not_completed:'You can review an order after it is delivered.',
  already_reviewed:'You have already reviewed this order.'
};

function stars(n,rating){
  var s='';
  for(var i=1;i<=5;i++){
    s+='<button type="button" data-rv-star="'+i+'" aria-label="'+i+' star'+(i>1?'s':'')+'" style="background:none;border:0;padding:2px 3px;font-size:30px;line-height:1;cursor:pointer;color:'+(i<=rating?'#f59e0b':'#94a3b8')+'">'+(i<=rating?'\u2605':'\u2606')+'</button>';
  }
  return '<div role="group" aria-label="Rating" style="display:flex;gap:2px;margin:4px 0 10px">'+s+'</div>';
}

function render(slot,n){
  var st=state[n]||(state[n]={open:false,rating:0,text:'',err:'',done:false});
  if(st.done||isDone(n)){
    slot.innerHTML='<div class="msg good" style="margin-top:12px">Thanks for your review! It will appear on the shop page after the shop approves it.</div>';
    return;
  }
  if(!st.open){
    slot.innerHTML='<div class="mt" style="margin-top:12px"><button type="button" class="btn sm" data-rv-open>Rate this order</button></div>';
    return;
  }
  slot.innerHTML=
    '<div style="margin-top:14px;padding-top:14px;border-top:1px solid rgba(148,163,184,.35)">'+
    '<strong>Rate your order</strong>'+stars(n,st.rating)+
    '<label class="field"><span>Your review</span><textarea class="in" data-rv-text maxlength="500" rows="3" placeholder="Tell others about your experience"></textarea></label>'+
    '<div class="err" data-rv-err'+(st.err?'':' hidden')+'>'+(st.err||'')+'</div>'+
    '<div style="display:flex;gap:8px;margin-top:8px"><button type="button" class="btn dark sm" data-rv-submit>Submit review</button><button type="button" class="btn sm" data-rv-cancel>Cancel</button></div>'+
    '</div>';
  var ta=slot.querySelector('[data-rv-text]');
  if(ta)ta.value=st.text;
}

function inject(){
  var cards=list.querySelectorAll('.order-card');
  for(var i=0;i<cards.length;i++){
    var c=cards[i];
    if(c.querySelector('.rv-slot'))continue;
    if(!c.querySelector('.msg.good'))continue;     // only delivered orders
    var n=c.getAttribute('data-n');
    if(!n||!phoneFor(n))continue;
    var slot=document.createElement('div');
    slot.className='rv-slot';
    c.appendChild(slot);
    render(slot,n);
  }
}

function slotOf(el){return el.closest('.rv-slot')}
function nOf(el){return el.closest('.order-card').getAttribute('data-n')}

list.addEventListener('click',function(e){
  var t=e.target;
  var slot=t.closest&&slotOf(t);
  if(!slot)return;
  var n=nOf(slot),st=state[n]||(state[n]={open:false,rating:0,text:'',err:'',done:false});
  if(t.closest('[data-rv-open]')){st.open=true;render(slot,n);return}
  if(t.closest('[data-rv-cancel]')){st.open=false;st.err='';render(slot,n);return}
  var star=t.closest('[data-rv-star]');
  if(star){var ta=slot.querySelector('[data-rv-text]');if(ta)st.text=ta.value;st.rating=Number(star.getAttribute('data-rv-star'));st.err='';render(slot,n);return}
  var sub=t.closest('[data-rv-submit]');
  if(sub){
    var ta2=slot.querySelector('[data-rv-text]');if(ta2)st.text=ta2.value;
    var errEl=slot.querySelector('[data-rv-err]');
    function fail(m){st.err=m;if(errEl){errEl.textContent=m;errEl.hidden=false}}
    if(!st.rating){fail(ERRORS.invalid_rating);return}
    var txt=st.text.trim();
    if(txt.length<3){fail(ERRORS.invalid_comment);return}
    var phone=phoneFor(n);
    if(!phone){fail(ERRORS.invalid_phone);return}
    sub.disabled=true;
    fetch(URL_+'/rest/v1/rpc/submit_review',{
      method:'POST',
      headers:{'Content-Type':'application/json','apikey':KEY},
      body:JSON.stringify({p_order_number:String(n),p_phone:phone,p_rating:st.rating,p_comment:txt})
    }).then(function(r){return r.json()}).then(function(res){
      if(res&&res.ok){st.done=true;markDone(n);render(slot,n);return}
      var code=res&&res.error;
      if(code==='already_reviewed'){st.done=true;markDone(n);render(slot,n);return}
      sub.disabled=false;fail(ERRORS[code]||'Could not send your review. Please try again.');
    }).catch(function(){sub.disabled=false;fail('Could not send your review. Check your connection and try again.')});
  }
});

list.addEventListener('input',function(e){
  var ta=e.target.closest&&e.target.closest('[data-rv-text]');
  if(!ta)return;
  var n=nOf(ta);
  (state[n]||(state[n]={open:true,rating:0,text:'',err:'',done:false})).text=ta.value;
});

new MutationObserver(inject).observe(list,{childList:true,subtree:true});
inject();
})();
