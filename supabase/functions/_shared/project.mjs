import { paymentAddress } from './cip8.mjs';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const validText = (v,max) => typeof v==='string' && v.trim().length>0 && v.trim().length<=max;
// Solo se llama con el usuario obtenido de auth.getUser, nunca desde el cuerpo.
export function googleOwner(user){return user&&!user.is_anonymous&&typeof user.id==='string'&&uuid.test(user.id)&&Array.isArray(user.identities)&&user.identities.some(identity=>identity?.provider==='google')?user.id:null}
export async function projectAction(input, store, origin, ownerId=null) {
 if (!input || typeof input !== 'object') return {status:400,body:{error:'Solicitud inválida'}};
 if (input.action==='get') {
  if (!uuid.test(input.projectId)) return {status:400,body:{error:'Proyecto inválido'}};
  const p=await store.get(input.projectId);
  return p?.name ? {status:200,body:{project:p}} : {status:404,body:{error:'Proyecto no encontrado'}};
 }
 if(input.action==='list'){
  if(!ownerId)return {status:401,body:{error:'Iniciá sesión con Google'}};
  return {status:200,body:{projects:await store.list(ownerId)}};
 }
 if (input.action==='create') {
  if(!ownerId)return {status:401,body:{error:'Iniciá sesión con Google'}};
  if (!validText(input.name,100)||!validText(input.description,2000)||!Number.isSafeInteger(input.goalLovelace)||input.goalLovelace<1000000||input.goalLovelace>1000000000000000) return {status:400,body:{error:'Revisá los datos del proyecto'}};
  try { paymentAddress(input.address); } catch { return {status:400,body:{error:'Dirección de testnet no admitida'}}; }
  const p=await store.create({name:input.name.trim(),description:input.description.trim(),goal_lovelace:input.goalLovelace,receiving_address:input.address,owner_user_id:ownerId});
  return {status:201,body:{project:p,publicUrl:`${origin}/proyecto/${p.id}`}};
 }
 if (input.action==='edit') {
  if(!ownerId)return {status:401,body:{error:'Iniciá sesión con Google'}};
  if (!uuid.test(input.projectId)||!validText(input.name,100)||!validText(input.description,2000)) return {status:400,body:{error:'Revisá los datos de edición'}};
  const p=await store.edit(input.projectId,ownerId,input.name.trim(),input.description.trim());
  return p?{status:200,body:{project:p}}:{status:403,body:{error:'No podés editar este proyecto'}};
 }
 return {status:400,body:{error:'Solicitud inválida'}};
}
