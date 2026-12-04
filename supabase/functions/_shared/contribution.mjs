const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const txHash=/^[0-9a-f]{64}$/;
export async function contributionAction(input,store,userId){
 if(!input||typeof input!=='object')return {status:400,body:{error:'Solicitud inválida'}};
 if(input.action==='create'){
  if(!uuid.test(input.projectId)||!userId||!(input.name===null||(typeof input.name==='string'&&input.name.trim().length>0&&input.name.trim().length<=80)))return {status:400,body:{error:'Revisá los datos del aporte'}};
  const project=await store.project(input.projectId);if(!project?.name)return {status:404,body:{error:'Proyecto no encontrado'}};
  const reference='oink:'+Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
  const attempt=await store.create({project_id:input.projectId,requester_user_id:userId,reference,display_name:input.name===null?null:input.name.trim()});
  return {status:201,body:{attemptId:attempt.id,reference,address:project.receiving_address}};
 }
 if(input.action==='submitted'){
  if(!userId||!uuid.test(input.attemptId)||typeof input.txHash!=='string'||!txHash.test(input.txHash))return {status:400,body:{error:'Hash inválido'}};
  const attempt=await store.attempt(input.attemptId,userId);if(!attempt)return {status:404,body:{error:'Intento no encontrado'}};
  const known=await store.hashes(attempt.id);if(known.some(h=>h!==input.txHash))return {status:409,body:{error:'Este intento ya tiene una transacción informada'}};
  await store.pending(attempt.id,input.txHash);return {status:200,body:{status:'submitted'}};
 }
 return {status:400,body:{error:'Solicitud inválida'}};
}
