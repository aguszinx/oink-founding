import {verifiedOutputs} from './contribution-verification.mjs';

// Un hash público solo puede acreditar una referencia ya creada por Oink.
export async function recoverContribution({projectId,hash},store,readEvidence){
 if(typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash))return {status:400,body:{error:'Ingresá un hash válido'}};
 const snapshots=await store.snapshots(projectId,hash);
 let evidence;
 try{evidence=await readEvidence(hash)}catch{return {status:503,body:{error:'No se pudo consultar Preprod; intentá nuevamente'}}}
 const refs=new Set();
 for(const entry of Array.isArray(evidence.metadata)?evidence.metadata:[]){
  if(entry.label==='674'&&Array.isArray(entry.json_metadata?.msg))for(const value of entry.json_metadata.msg){if(typeof value==='string'&&/^oink:[a-f0-9]{32}$/.test(value))refs.add(value)}
 }
 if(refs.size>1)return {status:400,body:{error:'La transacción contiene referencias ambiguas'}};
 const attempts=refs.size?await store.attempts(projectId,[...refs]):[];
 let found=0;
 for(const attempt of attempts){
  const outputs=verifiedOutputs(evidence,{hash,address:attempt.address,reference:attempt.reference});
  if(outputs.length){const revision=snapshots.find(row=>row.attempt_id===attempt.id)?.revision??null;if(!await store.record(attempt.id,hash,evidence.tx.block,evidence.tx.block_height,outputs,revision))return {status:409,body:{error:'El estado cambió; intentá nuevamente'}};found+=outputs.length}
 }
 return found?{status:200,body:{status:'confirmed',outputs:found}}:{status:404,body:{error:'No se encontró un aporte verificable para este proyecto'}};
}
