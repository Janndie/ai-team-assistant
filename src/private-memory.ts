import {cleanText,externalAIEnabled} from './security.ts';
import {privateChatEnabled,privatePrior} from './self-hosted.ts';
import {memoryCommand,embed,summaryBatch,summarizeMemory} from './memory.ts';
type Env=Record<string,string|undefined>;
type Db=(path:string,method?:string,body?:any,prefer?:string)=>Promise<any>;
const MODEL='gemini-embedding-001';
function allowed(event:any,e:Env){
 return privateChatEnabled(e)&&event?.kind==='telegram'&&event.audience==='private'&&/^\d+$/.test(String(event.actorId??''))&&String(e.TELEGRAM_ALLOWED_USER_IDS??'').split(',').map(s=>s.trim()).includes(String(event.actorId));
}
export async function privateCommand(db:Db,event:any,id:string,e:Env){
 const cmd=memoryCommand(event.text??'');
 if(!cmd)return null;
 if(!allowed(event,e)||e.MEMORY_ENABLED!=='true')return 'Личная память отключена или недоступна.';
 if(cmd.kind==='remember_shared')return 'Общие заметки создаются только в общей теме.';
 const actor=String(event.actorId);
 if(cmd.kind==='memory'){
  const notes=await db('team_assistant_memory_notes?scope=eq.personal&actor_id=eq.'+actor+'&select=id,actor_id,scope,content&order=created_at.desc&limit=8');
  const own=(Array.isArray(notes)?notes:[]).filter(n=>n.scope==='personal'&&String(n.actor_id)===actor);
  return own.length?'Личные заметки:\n'+own.map(n=>cleanText(n.id)+': '+cleanText(n.content).slice(0,220)).join('\n'):'Личных заметок пока нет.';
 }
 if(cmd.kind==='forget'){
  if(!/^tg:\d+$/.test(cmd.value))return 'Укажите ID личной заметки: /forget tg:123.';
  const rows=await db('team_assistant_memory_notes?id=eq.'+encodeURIComponent(cmd.value)+'&scope=eq.personal&actor_id=eq.'+actor,'DELETE',undefined,'return=representation');
  return Array.isArray(rows)&&rows.length?'Личная заметка удалена. Исходная переписка удаляется по сроку хранения.':'Личная заметка не найдена.';
 }
 const content=cleanText(cmd.value,e).trim();
 if(!content||content.length>1500||content.includes('[REDACTED]')||!/^tg:\d+$/.test(id))return 'Заметка не сохранена: требуется несекретный текст до 1500 символов.';
 await db('team_assistant_memory_notes?on_conflict=id','POST',{id,actor_id:actor,scope:'personal',content},'resolution=ignore-duplicates,return=minimal');
 return 'Личная заметка сохранена. ID: '+id;
}
export async function privateRecall(db:Db,e:Env,event:any,scope:string,history:any[]){
 if(!allowed(event,e)||e.MEMORY_ENABLED!=='true'||! /^[a-f0-9]{64}$/.test(scope)||event.instanceScope!==scope||memoryCommand(event.text??''))return [];
 const actor=String(event.actorId),result:any[]=[];
 try{
  const notes=await db('team_assistant_memory_notes?scope=eq.personal&actor_id=eq.'+actor+'&select=id,actor_id,scope,content,created_at&order=created_at.desc&limit=8');
  for(const n of Array.isArray(notes)?notes:[])if(n.scope==='personal'&&String(n.actor_id)===actor&&typeof n.content==='string')result.push({type:'personal_note',text:cleanText(n.content,e).slice(0,900)});
 }catch{/* optional */}
 let v:string|null=null;
 if(e.MEMORY_SEMANTIC==='true')try{v=await embed(db,e,event.text,'query')}catch{/* lexical fallback */}
 const request={p_scope:scope,p_actor:actor,p_query:cleanText(event.text,e).slice(0,3000),p_model:MODEL,p_vector:v,p_exclude:privatePrior(history,event,scope).map(x=>x.id).filter(x=>typeof x==='string')};
 let rows:any[]=[];
 try{rows=await db('rpc/team_assistant_private_memory_recall','POST',request);}catch{if(v)try{rows=await db('rpc/team_assistant_private_memory_recall','POST',{...request,p_vector:null});}catch{/* optional */}}
 for(const r of Array.isArray(rows)?rows:[])if(typeof r.message==='string'&&typeof r.answer==='string')result.push({type:'own_history',message:cleanText(r.message,e).slice(0,850),answer:cleanText(r.answer,e).slice(0,1000)});
 if(e.MEMORY_SUMMARY==='true')try{
  const summaries=await db('rpc/team_assistant_private_memory_summary_recall','POST',{p_scope:scope,p_actor:actor,p_query:request.p_query});
  for(const s of Array.isArray(summaries)?summaries:[])if(String(s.actor_id)===actor&&typeof s.content==='string')result.push({type:'own_history_summary_unverified',text:cleanText(s.content,e).slice(0,1200)});
 }catch{/* optional */}
 return result;
}
export async function maintainPrivateMemory(db:Db,e:Env,actors:string[],scope:string){
 if(!privateChatEnabled(e)||!externalAIEnabled(e)||e.MEMORY_ENABLED!=='true'||! /^[a-f0-9]{64}$/.test(scope))return;
 const permitted=actors.filter(a=>/^\d+$/.test(a)&&String(e.TELEGRAM_ALLOWED_USER_IDS??'').split(',').map(s=>s.trim()).includes(a));
 if(!permitted.length)return;
 if(e.MEMORY_SEMANTIC==='true'){
  const rows=await db('rpc/team_assistant_private_memory_pending','POST',{p_scope:scope,p_actors:permitted,p_model:MODEL});
  for(const r of Array.isArray(rows)?rows:[]){
   if(!/^tg:\d+$/.test(r.id)||typeof r.message!=='string'||typeof r.answer!=='string')continue;
   const v=await embed(db,e,'Сообщение: '+cleanText(r.message,e).slice(0,1800)+'\nОтвет: '+cleanText(r.answer,e).slice(0,1800),'index');
   if(!v)break;
   await db('team_assistant_memory_vectors?on_conflict=job_id,model','POST',{job_id:r.id,model:MODEL,embedding:v},'resolution=ignore-duplicates,return=minimal');
  }
 }
 if(e.MEMORY_SUMMARY==='true'){
  const scoped:Db=(path,method,body,prefer)=>path==='rpc/team_assistant_memory_summary_pending'
   ?db('rpc/team_assistant_private_memory_summary_pending',method,{...body,p_scope:scope},prefer)
   :db(path,method,body,prefer);
  await summarizeMemory(scoped,e,permitted);
 }
}
