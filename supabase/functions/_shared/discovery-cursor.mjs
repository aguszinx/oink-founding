import {discoverPage} from './reconcile.mjs';

// Busca la primera página que puede contener la fecha, en orden ascendente.
export async function seekPage(cutoff,page,transactionInfo){
 async function atOrAfter(n){
  const rows=await page(n);if(!Array.isArray(rows))throw Error('Página inválida');
  if(!rows.length)return true;
  const tx=await transactionInfo(rows[0].tx_hash);
  if(!Number.isSafeInteger(tx.block_time))throw Error('Fecha de bloque no disponible');
  return tx.block_time*1000>=cutoff;
 }
 if(await atOrAfter(1))return 1;
 let lo=1,hi=2;
 while(!(await atOrAfter(hi))){lo=hi;hi*=2;if(hi>1048576)throw Error('Índice demasiado grande');}
 while(hi-lo>1){const mid=Math.floor((lo+hi)/2);if(await atOrAfter(mid))hi=mid;else lo=mid;}
 return lo;
}

// Cada ciclo recorre toda la ventana activa, incluso páginas ya vistas: una
// reorganización puede cambiar contenido sin alterar el ancla de la frontera.
async function digestPage(previous,rows){
 const bytes=new TextEncoder().encode(previous+'\n'+JSON.stringify(rows));
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
}

export async function scanCursor({attempts,page,transactionInfo,inspect,cursor,save,limit=10,verifyStable=false}){
 let state=verifyStable?cursor.scan_state??null:null;
 const persist=save;
 save=async value=>persist({...value,scan_state:state});
 if(!attempts.length){await save({next_page:1,anchor_hash:null,cutoff:null,seek_state:null,cycle_start_page:null});return {pages:0,complete:true};}
 const cutoff=Math.min(...attempts.map(a=>new Date(a.created_at).getTime()))-60000;
 if(!Number.isFinite(cutoff))throw Error('Fecha de intento inválida');
 let next=cursor.next_page||1,anchor=cursor.anchor_hash||null,seek=cursor.seek_state||null,start=cursor.cycle_start_page||null;
 const cut=new Date(cutoff).toISOString();
 if(!cursor.cutoff||cutoff<Date.parse(cursor.cutoff)||(!start&&!seek)) {state=null;next=1;anchor=null;start=null;seek={lo:0,hi:1,mode:'expand'};await save({next_page:next,anchor_hash:anchor,cutoff:cut,seek_state:seek,cycle_start_page:start});}
 if(!seek&&anchor&&next>1){const preceding=await page(next-1);if(preceding.length!==100||preceding.at(-1)?.tx_hash!==anchor){state=null;next=1;anchor=null;start=null;seek={lo:0,hi:1,mode:'expand'};await save({next_page:next,anchor_hash:anchor,cutoff:cut,seek_state:seek,cycle_start_page:start});}}
 let probes=0;
 while(seek&&probes<limit){
  const probe=seek.mode==='expand'?seek.hi:Math.floor((seek.lo+seek.hi)/2);
  const rows=await page(probe);if(!Array.isArray(rows))throw Error('Página inválida');
  let after=!rows.length;if(rows.length){const tx=await transactionInfo(rows[0].tx_hash);if(!Number.isSafeInteger(tx.block_time))throw Error('Fecha de bloque no disponible');after=tx.block_time*1000>=cutoff;}
  if(seek.mode==='expand'){
   if(after){if(seek.lo===0){next=1;seek=null}else seek={...seek,mode:'binary'};}
   else {seek={lo:seek.hi,hi:seek.hi*2,mode:'expand'};if(seek.hi>1048576)throw Error('Índice demasiado grande');}
  }else {seek=after?{...seek,hi:probe}:{...seek,lo:probe};}
  if(seek?.mode==='binary'&&seek.hi-seek.lo<=1){next=seek.lo;seek=null;}
  if(!seek)start=next;
  await save({next_page:next,anchor_hash:anchor,cutoff:cut,seek_state:seek,cycle_start_page:start});probes++;
 }
 if(seek)return {pages:0,complete:false};
 let pages=0;
 for(;pages<limit;pages++){
  const rows=await page(next);if(!Array.isArray(rows))throw Error('Página inválida');
  await discoverPage(rows,attempts,inspect);
  if(verifyStable){
   state=state??{phase:'collect',hash:''};
   state={...state,hash:await digestPage(state.hash,rows)};
  }
  // El inicio se recalcula en cada ciclo: una reorganización puede desplazar
  // filas a páginas anteriores sin alterar el ancla de la página final.
  if(rows.length<100){
   if(verifyStable&&state.phase==='collect'){
    state={phase:'verify',expected:state.hash,hash:''};
    await save({next_page:start,anchor_hash:null,cutoff:cut,seek_state:null,cycle_start_page:start});
    return {pages:pages+1,complete:false};
   }
   if(verifyStable&&state.hash!==state.expected){
    state=null;
    await save({next_page:1,anchor_hash:null,cutoff:cut,seek_state:{lo:0,hi:1,mode:'expand'},cycle_start_page:null});
    return {pages:pages+1,complete:false};
   }
   state=null;
   await save({next_page:1,anchor_hash:null,cutoff:cut,seek_state:{lo:0,hi:1,mode:'expand'},cycle_start_page:null});return {pages:pages+1,complete:true};
  }
  anchor=rows.at(-1).tx_hash;next++;
  await save({next_page:next,anchor_hash:anchor,cutoff:cut,seek_state:null,cycle_start_page:start});
 }
 return {pages,complete:false};
}
