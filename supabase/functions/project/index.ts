import { createClient } from '@supabase/supabase-js';
import { googleOwner, projectAction } from '../_shared/project.mjs';
import { readLimitedBody } from '../_shared/request.mjs';
import { publicContributions } from '../_shared/public-contributions.mjs';
const url=Deno.env.get('SUPABASE_URL'), key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'), app=Deno.env.get('OINK_APP_URL');
if(!url||!key||!app||new URL(app).protocol!=='https:') throw new Error('Missing configuration');
const origin=new URL(app).origin;
const db=createClient(url,key,{auth:{persistSession:false}});
const columns='id,name,description,goal_lovelace,receiving_address,created_at';
const store={
 async get(id:string){const {data,error}=await db.from('projects').select(columns).eq('id',id).maybeSingle();if(error)throw error;return data},
 async create(row:Record<string,unknown>){const {data,error}=await db.from('projects').insert(row).select(columns).single();if(error)throw error;return data},
 async edit(id:string,ownerId:string,name:string,description:string){const {data,error}=await db.from('projects').update({name,description}).eq('id',id).eq('owner_user_id',ownerId).select(columns).maybeSingle();if(error)throw error;return data},
 async list(ownerId:string){const rows=[];for(let offset=0;;offset+=500){const {data,error}=await db.from('projects').select(columns).eq('owner_user_id',ownerId).order('created_at',{ascending:false}).order('id').range(offset,offset+499);if(error)throw error;rows.push(...data);if(data.length<500)return rows}},
 async contributions(id:string){const rows=[];for(let offset=0;;offset+=500){const {data,error}=await db.from('contribution_transactions').select('tx_hash,status,contribution_attempts!inner(display_name,project_id),contribution_outputs(output_index,status)').eq('contribution_attempts.project_id',id).order('first_seen_at',{ascending:false}).order('tx_hash',{ascending:true}).range(offset,offset+499);if(error)throw error;rows.push(...data);if(data.length<500)break;}return publicContributions(rows)},
};
Deno.serve(async req=>{
 const headers={'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS'};
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return new Response('{}',{status:405,headers});
 try{
  const raw=await readLimitedBody(req,12000); if(raw===null)return new Response('{}',{status:413,headers});
  const input=JSON.parse(raw);
  let ownerId:string|null=null;
  if(['create','edit','list'].includes(input?.action)){
   const match=/^Bearer ([^\s]+)$/i.exec(req.headers.get('Authorization')??'');
   if(!match)return new Response(JSON.stringify({error:'Se requiere una sesión'}),{status:401,headers});
   const {data,error}=await db.auth.getUser(match[1]);
   ownerId=error?null:googleOwner(data.user);
   if(!ownerId)return new Response(JSON.stringify({error:'Iniciá sesión con Google'}),{status:401,headers});
   if(input.action==='create'){const limit=await db.rpc('reserve_recovery_issue',{p_user_id:ownerId});if(limit.error)throw limit.error;if(!limit.data)return new Response(JSON.stringify({error:'Demasiadas solicitudes'}),{status:429,headers});}
  }
  const result=await projectAction(input,store,origin,ownerId);
  if(input?.action==='get'&&result.status===200)result.body.contributions=await store.contributions(input.projectId);
  return new Response(JSON.stringify(result.body),{status:result.status,headers});
 }catch(error){console.error('project request failed',error instanceof SyntaxError?'invalid JSON':'server error');return new Response(JSON.stringify({error:'No se pudo procesar la solicitud'}),{status:500,headers})}
});
