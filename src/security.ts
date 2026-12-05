import {createHash,createHmac} from 'node:crypto';
type Env=Record<string,string|undefined>;
export function cleanText(value:unknown,env:Env=process.env):string{
 let s=String(value??'');
 for(const [key,secret] of Object.entries(env)){
  if(secret&&secret.length>=8&&/(?:TOKEN|SECRET|API_KEY|ROLE_KEY|PASSWORD|JWT)$/i.test(key)){
   s=s.split(secret).join('[REDACTED]');
   s=s.split(JSON.stringify(secret).slice(1,-1)).join('[REDACTED]');
  }
 }
 return s.replace(/(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[A-Za-z0-9_-]{30,}|AQ\.Ab[A-Za-z0-9_-]{20,}|(?:sk[-_]|sb_secret_)[A-Za-z0-9_-]{20,}|AKIA[A-Z0-9]{16}|\d{6,}:[A-Za-z0-9_-]{25,}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----)/g,'[REDACTED]')
 .replace(/((?:password|secret|api[_-]?key|token|authorization)\s*["']?\s*[:=]\s*["']?)(?:Bearer\s+)?[^\s"',;]{6,}/gi,'$1[REDACTED]')
 .replace(/(https?:\/\/)[^/\s@]+:[^/\s@]+@/gi,'$1[REDACTED]@')
 .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,'[REDACTED]')
 .replace(/\bBearer\s+[A-Za-z0-9._~+\/=-]{8,}/gi,'Bearer [REDACTED]');
}
export function cleanData(value:any,env:Env=process.env):any{
 if(typeof value==='string')return cleanText(value,env);
 if(Array.isArray(value))return value.map(v=>cleanData(v,env));
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,k==='inlineData'?v:cleanData(v,env)]));
 return value;
}
export function liveEnabled(env:Env){return env.APP_MODE==='self-hosted'?env.SELF_HOSTED_ACKNOWLEDGE_DATA_TRANSFER==='true':env.APP_MODE==='synthetic-live'&&env.SYNTHETIC_LIVE_MODE==='true'&&env.SYNTHETIC_DATA_ONLY==='true';}
export function externalAIEnabled(env:Env){return liveEnabled(env)&&env.ALLOW_EXTERNAL_AI==='true';}
export function mediaAllowed(env:Env){return externalAIEnabled(env)&&env.TELEGRAM_MEDIA_ENABLED==='true';}
export function contentAllowed(env:Env,event:any,publicRepo:boolean){return externalAIEnabled(env)&&env.ALLOW_REPOSITORY_CONTENT==='true'&&event?.kind==='telegram'&&event.owner===true&&publicRepo;}
export function databaseBase(value:string|undefined){
 try{const u=new URL(value??'');if(u.protocol!=='https:'||u.port||u.username||u.password||u.search||u.hash||u.pathname!=='/'||! /^[a-z0-9-]+\.supabase\.co$/i.test(u.hostname))return null;return u.origin;}catch{return null;}
}
export function instanceScope(env:Env,actors:string[]){
 return createHash('sha256').update(JSON.stringify([String(env.TEAM_GITHUB_REPOSITORY??'').toLowerCase(),env.TELEGRAM_CHAT_ID,env.TELEGRAM_THREAD_ID,env.TELEGRAM_BOT_TOKEN,env.TELEGRAM_BOT_USERNAME,[...new Set(actors)].sort(),env.APP_MODE??'',env.ALLOW_PRIVATE_CHAT??'',env.ALLOW_PRIVATE_REPOSITORY??'',env.GITHUB_READ_TOKEN??'',env.TELEGRAM_OWNER_USER_IDS??'',env.GITHUB_NOTIFICATION_USER_ID??'',env.ALLOW_PRIVATE_GITHUB_AI_NOTIFICATIONS??'',env.ALLOW_PRIVATE_SOURCE_TO_AI??'',env.REPOSITORY_AI_PATH_PREFIXES??''])).digest('hex');
}
export function currentJob(event:any,scope:string,actors:string[]){
 return event?.instanceScope===scope&&(event.kind==='github'||event.kind==='telegram'&&actors.includes(String(event.actorId)));
}
export function acceptedQuote(quote:any,chat:string,thread:number,allowed:string[],botUsername:string){
 if(!quote||String(quote.chat?.id)!==chat||Number(quote.message_thread_id)!==thread)return null;
 if(quote.from?.is_bot===true)return botUsername&&String(quote.from.username??'').toLowerCase()===botUsername.toLowerCase()?quote:null;
 return quote.from?.is_bot!==true&&allowed.includes(String(quote.from?.id))?quote:null;
}
export function notificationEvent(event:any){
 return {kind:'github',event:['pull_request','issues','issue_comment','pull_request_review','pull_request_review_comment','check_run','check_suite','status','push'].includes(event.event)?event.event:'other',action:['opened','reopened','closed','ready_for_review','synchronize','assigned','created','submitted','edited','completed','requested','rerequested','deleted'].includes(event.action)?event.action:'',
 number:Number.isSafeInteger(event.number)&&event.number>0?event.number:undefined,merged:typeof event.merged==='boolean'?event.merged:undefined,
 conclusion:typeof event.conclusion==='string'&&['failure','timed_out','action_required','startup_failure','error','success','cancelled','neutral','skipped'].includes(event.conclusion)?event.conclusion:undefined,
 mergeSha:/^[a-f0-9]{40}$/i.test(event.mergeSha??'')?event.mergeSha:undefined,sha:/^[a-f0-9]{40}$/i.test(event.sha??'')?event.sha:undefined,head:event.head==='refs/heads/main'?'refs/heads/main':undefined};
}
export function notificationText(event:any){
 const e=notificationEvent(event);
 return ['GitHub: '+e.event+(e.action?' / '+e.action:''),e.number?'#'+e.number:'',e.merged===true?'Merged':e.merged===false?'Not merged':'',e.conclusion?'CI: '+e.conclusion:''].filter(Boolean).join('\n');
}
export const PRIVATE_DENIAL='Личная память недоступна в общей теме. Не отправляйте сюда личные данные. Используйте личный диалог с ботом, если он включён.';
export function sharedCommand(text:string){
 const m=text.trim().match(/^\/(memory|remember_shared|remember|forget)(?:@[a-zA-Z0-9_]+)?(?:\s+([\s\S]*))?$/i);
 if(m)return {kind:m[1].toLowerCase(),value:(m[2]??'').trim()};
 return /^запомни(?:\s|:)/iu.test(text)?{kind:'remember',value:''}:null;
}
type Db=(path:string,method?:string,body?:any,prefer?:string)=>Promise<any>;
export async function sharedMemoryCommand(db:Db,event:any,jobId:string,enabled:boolean){
 if(event.blockedPrivate)return PRIVATE_DENIAL;
 const cmd=sharedCommand(event.text??'');if(!cmd)return null;
 if(cmd.kind==='remember')return PRIVATE_DENIAL;
 if(!enabled)return 'Общая память отключена.';
 const actor=String(event.actorId??'');if(!/^\d+$/.test(actor))return PRIVATE_DENIAL;
 if(cmd.kind==='memory'){
  const notes=await db('team_assistant_memory_notes?scope=eq.shared&select=id,scope,content&order=created_at.desc,id.desc&limit=8');
  return Array.isArray(notes)&&notes.some(n=>n.scope==='shared')?'Общие заметки:\n'+notes.filter(n=>n.scope==='shared').slice(0,8).map(n=>cleanText(n.id)+': '+cleanText(n.content).slice(0,220)).join('\n'):'Общих заметок пока нет.';
 }
 if(cmd.kind==='forget'){
  if(!/^tg:\d+$/.test(cmd.value))return 'Укажите ID общей заметки: /forget tg:123.';
  const rows=await db('team_assistant_memory_notes?id=eq.'+encodeURIComponent(cmd.value)+'&scope=eq.shared&actor_id=eq.'+actor,'DELETE',undefined,'return=representation');
  return Array.isArray(rows)&&rows.length?'Общая заметка удалена. Исходные сообщения удаляются по сроку хранения.':'Своей общей заметки с таким ID не найдено.';
 }
 const content=cleanText(cmd.value).trim();
 if(!content||content.length>1500||content.includes('[REDACTED]')||!/^tg:\d+$/.test(jobId))return 'Заметка не сохранена: требуется несекретный текст до 1500 символов.';
 await db('team_assistant_memory_notes?on_conflict=id','POST',{id:jobId,actor_id:actor,scope:'shared',content},'resolution=ignore-duplicates,return=minimal');
 return 'Общая заметка сохранена. ID: '+jobId;
}
export function retentionDays(value:string|undefined){const n=Number(value??30);return Number.isSafeInteger(n)&&n>=1&&n<=30?n:30;}

export function aiBudget(env:Env){const v=Number(env.AI_DAILY_LIMIT??1000);return Number.isSafeInteger(v)&&v>=1&&v<=10000?v:1000;}
export function freshTelegramDate(date:unknown,now=Date.now()){return typeof date==='number'&&Number.isSafeInteger(date)&&date>0&&date*1000>=now-24*3600000&&date*1000<=now+120000;}
export function replayFingerprint(raw:Buffer,secret:string,provider:'github'|'telegram'){return createHmac('sha256',secret).update(provider+'\0').update(raw).digest('hex');}
export function runtimeCredential(env:Env,now=Date.now()){
 const key=env.SUPABASE_PUBLISHABLE_KEY?.trim(),token=env.SUPABASE_RUNTIME_JWT?.trim();
 if(!key||!token||(!key.startsWith('sb_publishable_')&&!key.startsWith('eyJ')))return null;
 try{
  const parts=token.split('.');if(parts.length!==3||!parts.every(p=>/^[A-Za-z0-9_-]+$/.test(p)))return null;
  const header=JSON.parse(Buffer.from(parts[0],'base64url').toString()),claims=JSON.parse(Buffer.from(parts[1],'base64url').toString());
  // Local inspection is only a fail-closed configuration guard. PostgREST verifies signature.
  if(!['HS256','ES256','RS256'].includes(header.alg)||claims.role!=='team_assistant_runtime'||!Number.isSafeInteger(claims.exp)||claims.exp*1000<=now||claims.exp*1000>now+86400000*7)return null;
  if(['ES256','RS256'].includes(header.alg)&&(typeof header.kid!=='string'||!header.kid.trim()))return null;
  if(claims.iat!==undefined&&(!Number.isSafeInteger(claims.iat)||claims.exp<=claims.iat||claims.exp-claims.iat>86400*7||claims.iat*1000>now+120000))return null;
  if(key.startsWith('eyJ')){const k=JSON.parse(Buffer.from(key.split('.')[1],'base64url').toString());if(k.role!=='anon')return null;}
  return {key,token};
 }catch{return null;}
}
export function requestGate(limit:number,concurrency:number,periodMs=60000){
 let active=0,used=0,start=0;
 return {enter(now=Date.now()){
  if(now-start>=periodMs){start=now;used=0;}
  if(used>=limit||active>=concurrency)return null;
  used++;active++;let released=false;
  return ()=>{if(!released){released=true;active--;}};
 }};
}
