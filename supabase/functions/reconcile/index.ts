import {createClient} from '@supabase/supabase-js';
import * as provider from '../_shared/preprod.mjs';
import {reconcileTransaction,processDue} from '../_shared/reconcile.mjs';
import {scanCursor} from '../_shared/discovery-cursor.mjs';
import {instrumentPreprod} from '../_shared/provider-observability.mjs';

const url=Deno.env.get('SUPABASE_URL'),key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
if(!url||!key)throw Error('Missing configuration');
const db=createClient(url,key,{auth:{persistSession:false}});
async function rpc(row:any,action:string,block:string|null,height:number|null,outputs:number[]|null,now:string,next:string){
 const {data,error}=await db.rpc('reconcile_contribution_v2',{p_attempt:row.attempt_id,p_hash:row.tx_hash,p_action:action,p_expected_revision:row.revision??null,p_block:block,p_height:height,p_outputs:outputs,p_now:now,p_next:next});if(error)throw error;return data===true;
}
const store={
 confirm:(row:any,outputs:number[],block:string,height:number,now:string,next:string)=>rpc(row,'confirm',block,height,outputs,now,next),
 reorganize:(row:any,now:string)=>rpc(row,'reorganize',null,null,null,now,new Date(Date.parse(now)+60000).toISOString()),
 expire:(row:any,now:string)=>rpc(row,'expire',null,null,null,now,new Date(Date.parse(now)+86400000).toISOString()),
 async postpone(row:any,next:string){const {error}=await db.from('contribution_transactions').update({next_check_at:next}).eq('attempt_id',row.attempt_id).eq('tx_hash',row.tx_hash).eq('status',row.status).eq('revision',row.revision).eq('next_check_at',row.next_check_at);if(error)throw error}
};
Deno.serve(async req=>{
 const token=/^Bearer ([a-f0-9]{64})$/.exec(req.headers.get('authorization')??'')?.[1]??'';
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))),x=>x.toString(16).padStart(2,'0')).join('');
 if(req.method!=='POST'||!token)return new Response(null,{status:401});
 const {data:schedulerDigest,error:authError}=await db.rpc('oink_scheduler_digest');
 if(authError||typeof schedulerDigest!=='string'||digest!==schedulerDigest)return new Response(null,{status:401});
 const observed=instrumentPreprod(provider);
 try{
  const now=new Date(),iso=now.toISOString();
  const cutoff=new Date(now.getTime()-86400000).toISOString();
  const {data:due,error:derror}=await db.from('contribution_transactions').select('*,contribution_attempts!inner(reference,search_until,projects!inner(receiving_address))').or(`status.eq.pending,and(status.eq.confirmed,confirmed_at.gt.${cutoff})`).lte('next_check_at',iso).order('next_check_at').limit(100);if(derror)throw derror;
  const normalize=(tx:any)=>({...tx,reference:tx.contribution_attempts.reference,search_until:tx.contribution_attempts.search_until,address:tx.contribution_attempts.projects.receiving_address});
  const {checked,errors}=await processDue(due.map(normalize),observed.provider,store,now.getTime());
  const lease=crypto.randomUUID();const {data:claimed,error:claimError}=await db.rpc('claim_discovery_cursor',{p_lease:lease});if(claimError)throw claimError;
  let scan={pages:0,complete:false};
  if(claimed?.length){const {data:started,error:startError}=await db.rpc('start_discovery_cycle',{p_lease:lease});if(startError||!started?.length)throw startError??Error('Discovery lease expired');let cursor=started[0];
   const save=async(value:any,release=false)=>{const {data,error}=await db.rpc('save_discovery_progress',{p_lease:lease,p_page:value.next_page,p_anchor:value.anchor_hash,p_cutoff:value.cutoff,p_seek:value.seek_state??null,p_cycle_start:value.cycle_start_page??null,p_scan_state:value.scan_state??null,p_release:release});if(error||!data)throw error??Error('Discovery lease expired');cursor={...cursor,...value}};
   try{
  const attempts=[];for(let offset=0;;offset+=500){const {data,error}=await db.from('contribution_attempts').select('id,reference,created_at,search_until,projects!inner(receiving_address)').is('discovery_done_at',null).order('created_at').order('id').range(offset,offset+499);if(error)throw error;attempts.push(...data);if(data.length<500)break;}
   scan=await scanCursor({verifyStable:true,attempts,page:(page:number)=>observed.provider.metadataPage(page,fetch,'asc'),transactionInfo:observed.provider.transactionInfo,cursor,save,inspect:async(attempt:any,hash:string)=>{
    const {data:snapshot,error}=await db.from('contribution_transactions').select('status,revision,block_hash,block_height,confirmed_at').eq('attempt_id',attempt.id).eq('tx_hash',hash).maybeSingle();if(error)throw error;
    if(snapshot?.status==='confirmed')return; // El seguimiento propio controla reorganizaciones y su frecuencia.
    const row={...snapshot,attempt_id:attempt.id,tx_hash:hash,status:snapshot?.status??'pending',reference:attempt.reference,address:attempt.projects.receiving_address,search_until:attempt.search_until};
    if(await reconcileTransaction(row,observed.provider,store,now.getTime())==='unknown')throw Error('Evidence unavailable; page retained');
   }});if(scan.complete){const {data:finished,error:finishError}=await db.rpc('finish_discovery_cycle',{p_lease:lease,p_attempts:attempts.map((a:any)=>a.id)});if(finishError||!finished)throw finishError??Error('Discovery lease expired');}}finally{await save(cursor,true)}
  }
  if(observed.counts.provider_errors)console.warn('Preprod provider operations failed',JSON.stringify(observed.counts));
  return Response.json({checked,errors,...observed.counts,scan});
 }catch{console.error('Reconciliation failed',JSON.stringify(observed.counts));return Response.json({error:'Reconciliation failed',...observed.counts},{status:503})}
});
