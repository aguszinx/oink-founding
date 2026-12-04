// Comprobación pura de una respuesta Blockfrost de Cardano Preprod.
export function verifiedOutputs({tx,utxos,metadata,canonicalBlock}, {hash,address,reference}) {
 if(!/^[a-f0-9]{64}$/.test(hash)||!tx||tx.hash!==hash||tx.valid_contract!==true||!tx.block||!Number.isSafeInteger(tx.block_height)) return [];
 if(!canonicalBlock||canonicalBlock.hash!==tx.block||canonicalBlock.height!==tx.block_height) return [];
 if(!Array.isArray(metadata)||!metadata.some(m=>m.label==='674'&&Array.isArray(m.json_metadata?.msg)&&m.json_metadata.msg.includes(reference))) return [];
 if(utxos?.hash!==hash||!Array.isArray(utxos.outputs)) return [];
 return utxos.outputs.filter(o=>o.address===address&&Number.isSafeInteger(o.output_index)&&o.output_index>=0&&Array.isArray(o.amount)&&o.amount.some(a=>a.unit==='lovelace'&&a.quantity==='2000000')).map(o=>o.output_index);
}
