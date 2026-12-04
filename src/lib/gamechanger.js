// Basado en los ejemplos oficiales de GameChanger: buildTx, signTxs y submitTxs.
// GameChanger rechaza '&' y '{result}' en returnURLPattern (code-illegal-character,
// probado en Preprod el 2026-12-04) y, sin {result}, reemplaza la consulta por ?result=….
// Por eso el intento viaja en la ruta: /proyecto/<proyecto>/<intento>?result=….
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function paymentReturnURL(origin,projectId,attemptId){
 if(!uuid.test(projectId)||!uuid.test(attemptId)) throw Error('Datos de aporte inválidos');
 return new URL(`/proyecto/${projectId}/${attemptId}`,origin).toString();
}
export function attemptFromPath(pathname,projectId){
 const [section,project,attempt]=pathname.split('/').filter(Boolean);
 return section==='proyecto'&&project===projectId&&uuid.test(attempt??'')?attempt:null;
}
export function paymentScript({address,reference,returnURL}) {
 if(typeof address!=='string'||!address.startsWith('addr_test1')||!/^oink:[a-f0-9]{32}$/.test(reference)||!/^https:\/\//.test(returnURL)||/[&{}?#]/.test(returnURL)) throw Error('Datos de aporte inválidos');
 return {type:'script',title:'Aportar 2 tADA · Oink',description:'Aporte de prueba en Cardano Preprod',exportAs:'payment',return:{mode:'last'},transport:'url',encoding:'base64url',returnURLPattern:returnURL,run:{build:{type:'buildTx',tx:{outputs:{payment:{address,assets:[{policyId:'ada',assetName:'ada',quantity:'2000000'}]}},auxiliaryData:{'674':{msg:[reference]}}}},sign:{type:'signTxs',detailedPermissions:false,txs:["{get('cache.build.txHex')}"]},submit:{type:'submitTxs',mode:'noWait',txs:"{get('cache.sign')}"},result:{type:'macro',run:{txHash:"{get('cache.build.txHash')}"}}}};
}
export function walletUrl(program){const json=JSON.stringify(program);const bytes=new TextEncoder().encode(json);let binary='';for(const b of bytes)binary+=String.fromCharCode(b);const payload=btoa(binary).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');return `https://wallet.gamechanger.finance/api/2/run/0-${payload}?networkTag=preprod&dltTag=cardano`}
