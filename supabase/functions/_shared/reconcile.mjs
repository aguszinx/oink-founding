import {verifiedOutputs} from './contribution-verification.mjs';
import {requireBlock,requireCompleteEvidence} from './preprod.mjs';

const MINUTE=60_000, HOUR=60*MINUTE, DAY=24*HOUR;
export function nextVerification(firstConfirmedAt,now){
 const age=now-new Date(firstConfirmedAt).getTime();
 return new Date(now+(age<10*MINUTE?MINUTE:age<HOUR?10*MINUTE:HOUR)).toISOString();
}

// Reprograma respuestas indeterminadas sin cambiar el estado ni sobreescribir
// una actualización concurrente. Un fallo individual no detiene el lote.
export async function processDue(rows,provider,store,now=Date.now()){
 let checked=0,errors=0;
 for(const row of rows){
  let result;
  try{result=await reconcileTransaction(row,provider,store,now);checked++}catch{errors++;result='unknown'}
  if(result==='unknown'||result==='invalid'){
   try{await store.postpone(row,new Date(now+15*MINUTE).toISOString())}catch{errors++}
  }else if(result==='canonical'){
   try{await store.postpone(row,nextVerification(row.confirmed_at||now,now))}catch{errors++}
  }
 }
 return {checked,errors};
}

// El proveedor puede fallar o demorar la indexación: eso no demuestra una reorganización.
export async function reconcileTransaction(row,provider,store,now=Date.now()){
 let evidence, providerError;
 try{evidence=requireCompleteEvidence(await provider.transactionEvidence(row.tx_hash),row.tx_hash)}catch(error){providerError=error}
 if(evidence){
  const outputs=verifiedOutputs(evidence,{hash:row.tx_hash,address:row.address,reference:row.reference});
  if(outputs.length){
   if(!await store.confirm(row,outputs,evidence.tx.block,evidence.tx.block_height,new Date(now).toISOString(),nextVerification(row.confirmed_at||now,now)))return 'unknown';
   return 'confirmed';
  }
  if(row.status!=='confirmed'&&evidence.tx?.hash===row.tx_hash&&evidence.canonicalBlock?.height===evidence.tx.block_height&&evidence.canonicalBlock?.hash===evidence.tx.block){
   // Structurally complete but nonmatching evidence is retried until the
   // deadline. After that it remains recoverable through manual hash lookup.
   const deadline=row.confirmed_at?new Date(row.confirmed_at).getTime()+DAY:new Date(row.search_until).getTime();
   if(row.status==='pending'&&now>=deadline){
    // An unseen nonmatching transaction has no row to expire. It is not a
    // transient failure and must not hold the global discovery cursor.
    if(row.revision==null)return 'invalid';
    if(await store.expire(row,new Date(now).toISOString())===false)return 'unknown';return 'unconfirmed';
   }
   return 'invalid';
  }
 }
 if(row.status==='confirmed'&&row.block_hash&&Number.isSafeInteger(row.block_height)){
  let canonical;
  try{canonical=requireBlock(await provider.blockAt(row.block_height),row.block_height)}catch{return 'unknown'}
  if(canonical.hash!==row.block_hash){
   if(await store.reorganize(row,new Date(now).toISOString())===false)return 'unknown';
   return 'pending';
  }
  return 'canonical';
 }
 const deadline=row.confirmed_at?new Date(row.confirmed_at).getTime()+DAY:new Date(row.search_until).getTime();
 if(row.status==='pending'&&now>=deadline&&(providerError?.status===404&&providerError?.resource==='transaction')){
  if(await store.expire(row,new Date(now).toISOString())===false)return 'unknown';return 'unconfirmed';
 }
 return 'unknown';
}

// Identifica referencias conocidas; la verificación completa ocurre por separado.
export async function discoverPage(rows,attempts,inspect){
 const byRef=new Map(attempts.map(a=>[a.reference,a]));let examined=0;
 for(const row of rows){
  if(typeof row?.tx_hash!=='string'||!/^[a-f0-9]{64}$/.test(row.tx_hash))continue;
  const messages=row.json_metadata?.msg;
  if(!Array.isArray(messages))continue;
  const refs=[...new Set(messages.filter(m=>typeof m==='string'&&byRef.has(m)))];
  if(refs.length!==1)continue;
  await inspect(byRef.get(refs[0]),row.tx_hash);examined++;
 }
 return examined;
}

// Cada pasada vuelve a empezar desde la página más reciente: así las inserciones
// mientras se pagina no se convierten en pérdidas permanentes entre ejecuciones.
export async function scanReferences({attempts,page,transactionInfo,inspect,limit=20}){
 if(!attempts.length)return {pages:0,complete:true};
 const cutoff=Math.min(...attempts.map(a=>new Date(a.created_at).getTime()));
 if(!Number.isFinite(cutoff))throw Error('Fecha de intento inválida');
 let pages=0;
 for(let i=1;i<=limit;i++){
  const rows=await page(i);pages++;
  if(!Array.isArray(rows))throw Error('Página inválida');
  await discoverPage(rows,attempts,inspect);
  if(rows.length===0)return {pages,complete:true};
  const last=rows[rows.length-1];
  const tx=await transactionInfo(last.tx_hash);
  if(!Number.isSafeInteger(tx.block_time))throw Error('Fecha de bloque no disponible');
  if(tx.block_time*1000<cutoff||rows.length<100)return {pages,complete:true};
 }
 return {pages,complete:false};
}
