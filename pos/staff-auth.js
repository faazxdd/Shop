(function(){
'use strict';
window.fzPosStaffLogin=async function(sb,identifier,password){
  var value=String(identifier||'').trim();
  var email=/^[0-9]{4,12}$/.test(value)?'staff-'+value+'@pos.fzcart.test':value.toLowerCase();
  var result=await sb.auth.signInWithPassword({email:email,password:password});
  if(result.error)throw result.error;
  var user=result.data&&result.data.user;
  if(user&&user.user_metadata&&user.user_metadata.must_change_password){
    var next=window.prompt('First login: create a new password (minimum 8 characters).');
    if(next===null){await sb.auth.signOut();throw new Error('Password change is required before using FZ POS.');}
    var confirm=window.prompt('Confirm your new password.');
    if(next.length<8||next.length>72||next!==confirm){await sb.auth.signOut();throw new Error('Passwords must match and contain 8 to 72 characters. Please sign in again.');}
    var changed=await sb.auth.updateUser({password:next,data:{must_change_password:false}});
    if(changed.error){await sb.auth.signOut();throw changed.error;}
  }
  return result;
};
})();