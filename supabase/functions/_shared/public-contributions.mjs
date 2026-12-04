// Solo cuentan las salidas verificadas en Preprod. Un hash informado por el cliente
// sin salidas verificadas se lista como 'submitted' y no suma a ningún total.
export function publicContributions(transactions){
 const entries=[];
 for(const tx of transactions){
  const outputs=Array.isArray(tx.contribution_outputs)?tx.contribution_outputs:[];
  if(outputs.length){for(const output of outputs)entries.push({hash:tx.tx_hash,index:output.output_index,status:output.status,name:tx.contribution_attempts.display_name,amount_lovelace:2000000});}
  else entries.push({hash:tx.tx_hash,index:null,status:tx.status==='unconfirmed'?'unconfirmed':'submitted',name:tx.contribution_attempts.display_name,amount_lovelace:0});
 }
 const sum=status=>entries.filter(e=>e.status===status).reduce((total,e)=>total+e.amount_lovelace,0);
 return {entries,confirmed_lovelace:sum('confirmed'),pending_lovelace:sum('pending')};
}
