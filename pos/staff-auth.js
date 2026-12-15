(function(){
'use strict';
function passwordDialog(sb){
 return new Promise(function(resolve,reject){
  var overlay=document.createElement('div');
  overlay.style.cssText='position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.72);display:grid;place-items:center;padding:18px;';
  overlay.innerHTML='<section style="width:min(100%,420px);background:#fff;color:#171717;border-radius:14px;padding:22px;font:14px system-ui"><h2 style="margin:0 0 8px">Create your new password</h2><p style="color:#666;font-size:12px;line-height:1.5">This temporary password works only for your first sign-in. Choose a private password with at least 8 characters.</p><form id="fz-staff-password-form"><label style="display:block;margin:12px 0 6px">New password<input id="fz-staff-new-password" type="password" minlength="8" maxlength="72" autocomplete="new-password" required style="display:block;width:100%;box-sizing:border-box;padding:12px;border:1px solid #ccc;border-radius:8px;margin-top:5px"></label><label style="display:block;margin:12px 0 6px">Confirm new password<input id="fz-staff-confirm-password" type="password" minlength="8" maxlength="72" autocomplete="new-password" required style="display:block;width:100%;box-sizing:border-box;padding:12px;border:1px solid #ccc;border-radius:8px;margin-top:5px"></label><p id="fz-staff-password-error" style="color:#a22;font-size:12px"></p><div style="display:flex;gap:8px;justify-content:flex-end"><button id="fz-staff-cancel" type="button" style="padding:10px 14px;border:1px solid #ddd;border-radius:8px;background:#fff">Sign out</button><button type="submit" style="padding:10px 14px;border:0;border-radius:8px;background:#171717;color:#fff;font-weight:700">Save password</button></div></form></section>';
  document.body.appendChild(overlay);
  var form=overlay.querySelector('#fz-staff-password-form'),error=overlay.querySelector('#fz-staff-password-error');
  overlay.querySelector('#fz-staff-cancel').onclick=async function(){overlay.remove();await sb.auth.signOut();reject(new Error('Password change is required before using FZ POS.'));};
  form.onsubmit=async function(e){
   e.preventDefault();
   var next=overlay.querySelector('#fz-staff-new-password').value,confirm=overlay.querySelector('#fz-staff-confirm-password').value;
   if(next.length<8||next.length>72||next!==confirm){error.textContent='Passwords must match and contain 8 to 72 characters.';return;}
   var button=form.querySelector('button[type="submit"]');button.disabled=true;error.textContent='';
   var changed=await sb.auth.updateUser({password:next,data:{must_change_password:false}});
   if(changed.error){error.textContent=changed.error.message;button.disabled=false;return;}
   overlay.remove();resolve(true);
  };
  overlay.querySelector('#fz-staff-new-password').focus();
 });
}
window.fzPosStaffLogin=async function(sb,identifier,password){
 var value=String(identifier||'').trim();
 var email=/^[0-9]{4,12}$/.test(value)?'staff-'+value+'@pos.fzcart.test':value.toLowerCase();
 var result=await sb.auth.signInWithPassword({email:email,password:password});
 if(result.error)throw result.error;
 var user=result.data&&result.data.user;
 if(user&&user.user_metadata&&user.user_metadata.must_change_password)await passwordDialog(sb);
 return result;
};
})();