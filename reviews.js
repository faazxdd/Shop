/* orders.html: per-product reviews with photos, for delivered orders only. */
(function(){
'use strict';
var U=SUPABASE_URL;
var K=SUPABASE_ANON_KEY;
var list=document.getElementById('list');
if(!list)return;
var state={};
var MAXP=3;

function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function rpc(fn,body){
  return fetch(U+'/rest/v1/rpc/'+fn,{method:'POST',headers:{'Content-Type':'application/json',apikey:K},body:JSON.stringify(body)}).then(function(r){return r.json()});
}
function phoneFor(n){
  try{
    var l=(typeof Shop!=='undefined'&&Shop.myOrders&&Shop.myOrders.get())||[];
    for(var i=0;i<l.length;i++){if(String(l[i].n)===String(n))return l[i].p||''}
  }catch(e){}
  return '';
}
function uuid(){
  if(window.crypto&&crypto.randomUUID)return crypto.randomUUID();
  var b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;
  var h=Array.prototype.map.call(b,function(x){return('0'+x.toString(16)).slice(-2)}).join('');
  return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
}
function compress(file){
  return new Promise(function(res,rej){
    var img=new Image(),u=URL.createObjectURL(file);
    img.onload=function(){
      var s=Math.min(1,1280/Math.max(img.naturalWidth,img.naturalHeight)),c=document.createElement('canvas');
      c.width=Math.max(1,Math.round(img.naturalWidth*s));c.height=Math.max(1,Math.round(img.naturalHeight*s));
      c.getContext('2d').drawImage(img,0,0,c.width,c.height);URL.revokeObjectURL(u);
      c.toBlob(function(b){b?res(b):rej(new Error('photo'))},'image/jpeg',0.82);
    };
    img.onerror=function(){URL.revokeObjectURL(u);rej(new Error('photo'))};
    img.src=u;
  });
}
function upload(blob,orderNumber,phone,productId){
  var data=new FormData();
  data.append('order_number',String(orderNumber));
  data.append('phone',String(phone));
  data.append('product_id',String(productId));
  data.append('photo',blob,'review.jpg');
  return fetch(U+'/functions/v1/review-photo-upload',{method:'POST',headers:{apikey:K},body:data})
    .then(function(r){return r.ok?r.json():Promise.reject(new Error('upload'))})
    .then(function(result){if(!result||typeof result.name!=='string')throw new Error('upload');return result.name});
}

var ERR={
  invalid_phone:'Could not verify this order.',invalid_rating:'Please choose a star rating.',
  invalid_comment:'Please write at least 3 characters (max 500).',order_not_found:'Could not verify this order.',
  order_not_completed:'You can review after the order is delivered.',already_reviewed:'You already reviewed this product.',
  product_not_in_order:'This product is not in the order.',too_many_photos:'You can add up to 3 photos.',invalid_photo:'Photo could not be used.'
};

function starsHtml(r){
  var s='';
  for(var i=1;i<=5;i++)s+='<button type="button" data-rv-star="'+i+'" aria-label="'+i+' star'+(i>1?'s':'')+'" style="background:none;border:0;padding:2px 3px;font-size:30px;line-height:1;cursor:pointer;color:'+(i<=r?'#f59e0b':'#94a3b8')+'">'+(i<=r?'\u2605':'\u2606')+'</button>';
  return '<div role="group" aria-label="Rating" style="display:flex;gap:2px;margin:4px 0 10px">'+s+'</div>';
}

function render(slot,n){
  var st=state[n]||(state[n]={open:false,items:null,loading:false,err:'',form:null,msg:''});
  var h='';
  if(!st.open){
    h=(st.msg?'<div class="msg good" style="margin-top:12px">'+esc(st.msg)+'</div>':'')+
      '<div style="margin-top:12px"><button type="button" class="btn sm" data-rv-open>Rate your products</button></div>';
  }else if(st.loading){
    h='<p class="muted" style="margin-top:12px">Loading\u2026</p>';
  }else if(st.form){
    var f=st.form,thumbs='';
    f.files.forEach(function(x,i){
      thumbs+='<span style="position:relative;display:inline-block"><img src="'+x._u+'" alt="" style="width:64px;height:64px;object-fit:cover;border-radius:10px;display:block"><button type="button" data-rv-rm="'+i+'" aria-label="Remove photo" style="position:absolute;top:-6px;right:-6px;width:22px;height:22px;border-radius:50%;border:0;background:#111;color:#fff;font-size:14px;line-height:22px;padding:0;cursor:pointer">\u00d7</button></span>';
    });
    h='<div style="margin-top:14px;padding-top:14px;border-top:1px solid rgba(148,163,184,.35)">'+
      '<strong>'+esc(f.name)+'</strong>'+starsHtml(f.rating)+
      '<label class="field"><span>Your review</span><textarea class="in" data-rv-text maxlength="500" rows="3" placeholder="How was this product?"></textarea></label>'+
      '<div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:10px 0">'+thumbs+
      (f.files.length<MAXP?'<label class="btn sm" style="cursor:pointer">Add photo<input type="file" accept="image/*" multiple data-rv-file hidden></label>':'')+'</div>'+
      '<div class="err" '+(f.err?'':'hidden')+'>'+esc(f.err||'')+'</div>'+
      '<div style="display:flex;gap:8px;margin-top:8px"><button type="button" class="btn dark sm" data-rv-submit'+(f.busy?' disabled':'')+'>'+(f.busy?'Sending\u2026':'Submit review')+'</button>'+
      '<button type="button" class="btn sm" data-rv-back'+(f.busy?' disabled':'')+'>Back</button></div></div>';
  }else{
    var rows='';
    (st.items||[]).forEach(function(it,i){
      rows+='<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:8px 0"><span>'+esc(it.name)+'</span>'+
        (it.reviewed?'<span class="muted small">\u2713 Reviewed</span>':'<button type="button" class="btn sm" data-rv-pick="'+i+'">Write review</button>')+'</div>';
    });
    h='<div style="margin-top:14px;padding-top:10px;border-top:1px solid rgba(148,163,184,.35)">'+
      (st.msg?'<div class="msg good" style="margin-bottom:8px">'+esc(st.msg)+'</div>':'')+
      (st.err?'<div class="err">'+esc(st.err)+'</div>':'')+
      (rows||'<p class="muted">Nothing to review for this order.</p>')+
      '<button type="button" class="btn sm" data-rv-close style="margin-top:6px">Close</button></div>';
  }
  slot.innerHTML=h;
  var ta=slot.querySelector('[data-rv-text]');if(ta)ta.value=st.form.text;
}

function inject(){
  var cards=list.querySelectorAll('.order-card');
  for(var i=0;i<cards.length;i++){
    var c=cards[i];
    if(c.querySelector('.rv-slot')||!c.querySelector('.msg.good'))continue;
    var n=c.getAttribute('data-n');
    if(!n||!phoneFor(n))continue;
    var slot=document.createElement('div');slot.className='rv-slot';c.appendChild(slot);render(slot,n);
  }
}
function nOf(el){return el.closest('.order-card').getAttribute('data-n')}
function stOf(n){return state[n]||(state[n]={open:false,items:null,loading:false,err:'',form:null,msg:''})}

list.addEventListener('click',function(e){
  var t=e.target,slot=t.closest&&t.closest('.rv-slot');
  if(!slot)return;
  var n=nOf(slot),st=stOf(n),b;
  if(t.closest('[data-rv-open]')){
    st.open=true;st.loading=true;st.msg='';st.err='';render(slot,n);
    rpc('order_review_items',{p_order_number:String(n),p_phone:phoneFor(n)}).then(function(r){
      st.items=Array.isArray(r)?r:[];st.err=Array.isArray(r)?'':'Could not load. Please try again later.';
    }).catch(function(){st.items=[];st.err='Could not load. Check your connection.'}).then(function(){st.loading=false;render(slot,n)});
    return;
  }
  if(t.closest('[data-rv-close]')){st.open=false;st.msg='';st.err='';render(slot,n);return}
  if(b=t.closest('[data-rv-pick]')){var it=st.items[Number(b.getAttribute('data-rv-pick'))];st.msg='';st.form={pid:it.product_id,name:it.name,rating:0,text:'',files:[],busy:false,err:''};render(slot,n);return}
  if(t.closest('[data-rv-back]')){st.form=null;render(slot,n);return}
  if(b=t.closest('[data-rv-rm]')){var f0=st.form;f0.text=(slot.querySelector('[data-rv-text]')||{value:f0.text}).value;var gone=f0.files.splice(Number(b.getAttribute('data-rv-rm')),1)[0];if(gone)URL.revokeObjectURL(gone._u);render(slot,n);return}
  if(b=t.closest('[data-rv-star]')){var f1=st.form;f1.text=(slot.querySelector('[data-rv-text]')||{value:f1.text}).value;f1.rating=Number(b.getAttribute('data-rv-star'));f1.err='';render(slot,n);return}
  if(t.closest('[data-rv-submit]')){
    var f=st.form;f.text=(slot.querySelector('[data-rv-text]')||{value:f.text}).value;
    var txt=f.text.trim();
    if(!f.rating){f.err=ERR.invalid_rating;render(slot,n);return}
    if(txt.length<3){f.err=ERR.invalid_comment;render(slot,n);return}
    f.busy=true;f.err='';render(slot,n);
    Promise.all(f.files.map(function(x){return compress(x).then(function(blob){return upload(blob,n,phoneFor(n),f.pid)})})).then(function(names){
      return rpc('submit_review',{p_order_number:String(n),p_phone:phoneFor(n),p_product_id:f.pid,p_rating:f.rating,p_comment:txt,p_photos:names});
    }).then(function(res){
      if(res&&(res.ok||res.error==='already_reviewed')){
        st.items.forEach(function(x){if(x.product_id===f.pid)x.reviewed=true});
        f.files.forEach(function(x){URL.revokeObjectURL(x._u)});
        st.form=null;st.msg='Thanks for your review!';
      }else{f.busy=false;f.err=ERR[res&&res.error]||'Could not send your review. Please try again.'}
    }).catch(function(){f.busy=false;f.err='Could not upload. Check your connection and try again.'}).then(function(){render(slot,n)});
  }
});

list.addEventListener('input',function(e){
  var ta=e.target.closest&&e.target.closest('[data-rv-text]');
  if(ta){var st=stOf(nOf(ta));if(st.form)st.form.text=ta.value}
});
list.addEventListener('change',function(e){
  var inp=e.target.closest&&e.target.closest('[data-rv-file]');
  if(!inp)return;
  var slot=inp.closest('.rv-slot'),n=nOf(slot),f=stOf(n).form;if(!f)return;
  f.text=(slot.querySelector('[data-rv-text]')||{value:f.text}).value;
  Array.prototype.forEach.call(inp.files,function(file){
    if(f.files.length<MAXP&&/^image\//.test(file.type)){file._u=URL.createObjectURL(file);f.files.push(file)}
  });
  render(slot,n);
});

new MutationObserver(inject).observe(list,{childList:true,subtree:true});
inject();
})();
