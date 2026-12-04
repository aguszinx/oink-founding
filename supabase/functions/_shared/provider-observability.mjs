// Cuenta operaciones fallidas, no solicitudes HTTP individuales. Nunca guarda
// direcciones, hashes ni mensajes del proveedor en los logs.
import {requireBlock,requireCompleteEvidence} from './preprod.mjs';
export function instrumentPreprod(provider,log=counts=>console.warn('Preprod provider operations failed',JSON.stringify(counts))){
 const counts={provider_errors:0,transaction_not_found:0};
 const wrap=name=>async(...args)=>{
  try{const result=await provider[name](...args);return name==='transactionEvidence'?requireCompleteEvidence(result,args[0]):name==='blockAt'?requireBlock(result,args[0]):result}catch(error){
   if(name==='transactionEvidence'&&error?.status===404&&error?.resource==='transaction')counts.transaction_not_found++;
   else {
    counts.provider_errors++;
    // Cumulative checkpoints are emitted immediately, even if the invocation
    // never finishes. Powers of two bound logging during a prolonged outage.
    if((counts.provider_errors&(counts.provider_errors-1))===0)try{log({...counts})}catch{}
   }
   throw error;
  }
 };
 return {counts,provider:{transactionEvidence:wrap('transactionEvidence'),blockAt:wrap('blockAt'),transactionInfo:wrap('transactionInfo'),metadataPage:wrap('metadataPage')}};
}
