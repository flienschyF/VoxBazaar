import{STAFF_REAUTH_MESSAGE,staffSignInPath}from'./errorDisplay'
export function validateAdminReason(value) {
 const reason=String(value??'').trim(),length=Array.from(reason).length
 return length<5||length>500?'Enter a reason between 5 and 500 characters.':null
}
export async function saveAdminUserChange(update,id,patch,value) {
 const message=validateAdminReason(value)
 if(message){const error=new Error(message);error.status=422;error.details=[{field:'reason',message}];throw error}
 return update(id,{...patch,reason:String(value).trim()})
}
export const adminUserChangeSignInPath=staffSignInPath('/admin/users')
export const SELLER_CANNOT_BE_STAFF='Seller accounts cannot be staff. Use a separate staff email.'
export const KEEP_ONE_SUPER_ADMIN='Keep at least one active Super Admin with a confirmed second factor. Add or enable another Super Admin first.'
export const ACCOUNT_DISABLED_MESSAGE='This account is disabled. Re-enable it in Users before giving it staff access.'
// ACCOUNT_CONFLICT covers several causes; the API names the cause in details[].reason.
const CONFLICT_MESSAGES={IS_SELLER:SELLER_CANNOT_BE_STAFF,LAST_SUPER_ADMIN:KEEP_ONE_SUPER_ADMIN,ACCOUNT_DISABLED:ACCOUNT_DISABLED_MESSAGE}
export function conflictReason(error){return error?.details?.find(d=>d?.reason)?.reason}
export function adminUserChangeError(error) {
 if(error?.status===401)return{message:STAFF_REAUTH_MESSAGE,signIn:true}
 if(error?.status===403)return{message:'You do not have permission to make this change.'}
 if(error?.status===409&&error?.code==='ACCOUNT_CONFLICT')return{message:CONFLICT_MESSAGES[conflictReason(error)]||'This account change conflicts with the current account state. Review the account and try again.'}
 if(error?.status===422&&error.details?.some(d=>d.field==='staffRole'))return{message:'Choose a valid staff role.'}
 if(error?.status===422)return{reason:error.details?.find(d=>d.field==='reason')?.message||'Check the reason and try again.'}
 if(error?.status===503)return{message:'Account changes are temporarily unavailable. Please try again later.'}
 return{message:'The change could not be saved. Check your connection and retry.'}
}
