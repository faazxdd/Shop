/* Keyboard-first workflow for FZ Cashier POS desktop terminals. */
(function(){
 'use strict';
 document.addEventListener('keydown',function(e){
  if(e.defaultPrevented||e.altKey||e.ctrlKey||e.metaKey)return;
  var t=e.target,tag=t&&t.tagName,typing=tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT'||(t&&t.isContentEditable);
  if(e.key==='F2'){e.preventDefault();var s=document.getElementById('pb-search');if(s){s.focus();s.select();}return;}
  if(e.key==='F3'){
   e.preventDefault();
   var input=document.getElementById('pb-search'),pad=document.getElementById('pb-keypad');
   var qty=input?input.value.trim():'';
   if(!/^\d{1,3}$/.test(qty)||Number(qty)<1){var s3=document.getElementById('pb-search');if(s3)s3.focus();return;}
   qty.split('').forEach(function(d){var key=pad&&pad.querySelector('[data-key="'+d+'"]');if(key)key.click();});
   var q=pad&&pad.querySelector('[data-key="qty"]');if(q)q.click();
   return;
  }
  if(e.key==='F4'){e.preventDefault();var d=document.getElementById('pb-discount');if(d){d.focus();d.select();}return;}
  if(e.key==='F6'){e.preventDefault();var h=document.getElementById('pb-hold');if(h&&!h.disabled)h.click();return;}
  if(e.key==='F8'){e.preventDefault();var r=document.querySelector('#nav [data-page="Sales Return"]');if(r)r.click();return;}
  if(e.key==='F9'){e.preventDefault();var c=document.getElementById('pb-checkout');if(c&&!c.disabled)c.click();return;}
  if(e.key==='Escape'){var cancel=document.getElementById('pb-settle-cancel');if(cancel){cancel.click();return;}}
  if(e.key==='Enter'&&t&&t.id==='pb-search')return;
  if(e.key==='Delete'&&!typing){var all=document.querySelectorAll('#pb-cart .pb-remove');var remove=all[all.length-1];if(remove)remove.click();}
 });
 document.addEventListener('DOMContentLoaded',function(){var s=document.getElementById('pb-search');if(s)s.focus();});
})();
