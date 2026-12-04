const endpoint='https://ar03a.gamechanger.finance:2096/blockfrost/api/v0';
export function requireBlock(block,height){
 if(!block||block.height!==height||typeof block.hash!=='string'||!/^[a-f0-9]{64}$/.test(block.hash))throw Error('Bloque Preprod incompleto');
 return block;
}
// A successful HTTP response is not evidence that all fields were indexed.
export function requireCompleteEvidence(evidence,hash){
 const {tx,utxos,metadata,canonicalBlock}=evidence??{};
 if(!tx||tx.hash!==hash||typeof tx.valid_contract!=='boolean'||typeof tx.block!=='string'||!/^[a-f0-9]{64}$/.test(tx.block)||!Number.isSafeInteger(tx.block_height)||tx.block_height<0||
    !canonicalBlock||typeof canonicalBlock.hash!=='string'||!/^[a-f0-9]{64}$/.test(canonicalBlock.hash)||!Number.isSafeInteger(canonicalBlock.height)||canonicalBlock.height<0||
    !utxos||utxos.hash!==hash||!Array.isArray(utxos.outputs)||utxos.outputs.length===0||!utxos.outputs.every(o=>o&&typeof o.address==='string'&&Number.isSafeInteger(o.output_index)&&o.output_index>=0&&Array.isArray(o.amount)&&o.amount.some(a=>a?.unit==='lovelace')&&o.amount.every(a=>a&&typeof a.unit==='string'&&a.unit.length>0&&typeof a.quantity==='string'&&/^[0-9]+$/.test(a.quantity)))||
    !Array.isArray(metadata)||!metadata.every(m=>m&&typeof m.label==='string'&&(m.label!=='674'||(m.json_metadata!==null&&m.json_metadata!==undefined&&(typeof m.json_metadata!=='object'||Array.isArray(m.json_metadata)||!('msg' in m.json_metadata)||(Array.isArray(m.json_metadata.msg)&&m.json_metadata.msg.every(x=>typeof x==='string')))))))throw Error('Evidencia Preprod incompleta');
 return evidence;
}
async function get(path,fetcher){
 const response=await fetcher(endpoint+path,{signal:AbortSignal.timeout(8000),headers:{Accept:'application/json'}});
 if(!response.ok){const error=new Error(`Proveedor Preprod: HTTP ${response.status}`);error.status=response.status;throw error}
 return response.json();
}
export async function transactionEvidence(hash,fetcher=fetch){
 if(typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash))throw Error('Hash inválido');
 let tx;
 try{tx=await get(`/txs/${hash}`,fetcher)}catch(error){if(error?.status===404)error.resource='transaction';throw error}
 const [utxos,metadata]=await Promise.all([get(`/txs/${hash}/utxos`,fetcher),get(`/txs/${hash}/metadata`,fetcher)]);
 if(!Number.isSafeInteger(tx?.block_height)||tx.block_height<0)throw Error('Bloque no disponible');
 const canonicalBlock=await get(`/blocks/${tx.block_height}`,fetcher);
 return requireCompleteEvidence({tx,utxos,metadata,canonicalBlock},hash);
}
export async function blockAt(height,fetcher=fetch){
 if(!Number.isSafeInteger(height)||height<0)throw Error('Altura inválida');
 return requireBlock(await get(`/blocks/${height}`,fetcher),height);
}
export async function transactionInfo(hash,fetcher=fetch){
 if(typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash))throw Error('Hash inválido');
 return get(`/txs/${hash}`,fetcher);
}
export async function metadataPage(page,fetcher=fetch,order='desc'){
 if(!Number.isSafeInteger(page)||page<1)throw Error('Página inválida');
 if(order!=='asc'&&order!=='desc')throw Error('Orden inválido');
 let rows;
 try{rows=await get(`/metadata/txs/labels/674?count=100&page=${page}&order=${order}`,fetcher)}catch(error){if(error.status===404)return [];throw error}
 if(!Array.isArray(rows))throw Error('Respuesta inválida');
 return rows;
}
