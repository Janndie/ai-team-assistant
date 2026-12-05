import {selfHosted,privateChatEnabled,privateEvent,deliveryTarget,privatePrior,notificationRoute,metadataAIAllowed} from './self-hosted.ts';
import {privateCommand,privateRecall,maintainPrivateMemory} from './private-memory.ts';
import {createServer} from 'node:http';
import {githubEvent,githubSignature,telegramEvent,equal,REPO} from './core.ts';
import {analyze,describeMedia,extractSocialFacts} from './ai.ts';
import {socialPrivate,socialScope,names,socialContext,saveBoundary,extractSocialBatch,privateRecallRequested,publicPrior} from './social-memory.ts';
import {eligibleHistory} from './memory.ts';
import {telegramHtml} from './evidence.ts';
import {startTelegramTyping} from './typing.ts';
import {cleanText,cleanData,liveEnabled,externalAIEnabled,mediaAllowed,databaseBase,instanceScope,currentJob,notificationEvent,notificationText,sharedCommand,sharedMemoryCommand,retentionDays,aiBudget,runtimeCredential,requestGate,replayFingerprint,freshTelegramDate} from './security.ts';
const e=process.env;
const required=['TEAM_GITHUB_REPOSITORY','GITHUB_WEBHOOK_SECRET','TELEGRAM_BOT_TOKEN','TELEGRAM_BOT_USERNAME','TELEGRAM_WEBHOOK_SECRET','TELEGRAM_CHAT_ID','TELEGRAM_THREAD_ID','TELEGRAM_ALLOWED_USER_IDS','SUPABASE_URL','SUPABASE_PUBLISHABLE_KEY','SUPABASE_RUNTIME_JWT','TICK_SECRET'];
const ids=(v:string|undefined)=>(v??'').split(',').map(x=>x.trim()).filter(x=>/^\d+$/.test(x));
const allowedIds=()=>[...new Set(ids(e.TELEGRAM_ALLOWED_USER_IDS))];
const ownerIds=()=>ids(e.TELEGRAM_OWNER_USER_IDS).filter(id=>allowedIds().includes(id));
const respectfulIds=()=>ids(e.TELEGRAM_RESPECTFUL_USER_IDS).filter(id=>allowedIds().includes(id)&&!ownerIds().includes(id));
const scope=()=>instanceScope(e,allowedIds());
const currentScope=()=>socialScope(e.TELEGRAM_CHAT_ID??'',Number(e.TELEGRAM_THREAD_ID));
const memoryEnabled=()=>e.MEMORY_ENABLED==='true';
const socialEnabled=()=>memoryEnabled()&&e.SOCIAL_MEMORY_ENABLED==='true'&&externalAIEnabled(e);
const people=()=>names(allowedIds(),ownerIds(),respectfulIds());
const privateRepoConfigured=()=>e.ALLOW_PRIVATE_REPOSITORY!=='true'||(selfHosted(e)&&privateChatEnabled(e)&&!!e.GITHUB_READ_TOKEN?.trim()&&e.ALLOW_REPOSITORY_CONTENT==='true');
const configured=()=>liveEnabled(e)&&privateRepoConfigured()&&/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(e.TEAM_GITHUB_REPOSITORY??'')&&required.every(k=>!!e[k]?.trim())&&!!databaseBase(e.SUPABASE_URL)&&!!runtimeCredential(e)&&allowedIds().length>0&&!!currentScope()&&(!externalAIEnabled(e)||!!e.GEMINI_API_KEY?.trim())&&[e.GITHUB_WEBHOOK_SECRET,e.TELEGRAM_WEBHOOK_SECRET,e.TICK_SECRET].every(v=>(v??'').length>=24)&&new Set([e.GITHUB_WEBHOOK_SECRET,e.TELEGRAM_WEBHOOK_SECRET,e.TICK_SECRET]).size===3;
const db=async(path:string,method='GET',body?:any,prefer?:string)=>{
 const credential=runtimeCredential(e),url=databaseBase(e.SUPABASE_URL);
 if(!url||!credential)throw Error('Invalid runtime database credential');
 const r=await fetch(url+'/rest/v1/'+path,{method,headers:{apikey:credential.key,Authorization:'Bearer '+credential.token,'Content-Type':'application/json',...(prefer?{Prefer:prefer}:{})},body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error('Database HTTP '+r.status);
 const text=await r.text();return text?JSON.parse(text):null;
};
// An instance is permanently bound to one repository/chat/topic/audience/bot.
// Old unbound databases fail closed. No automatic migration or rebinding of data.
const bound=async()=>await db('rpc/team_assistant_bind_instance','POST',{p_scope:scope()})===true;
const reserveAI=()=>db('rpc/team_assistant_reserve','POST',{p_limit:aiBudget(e)});
let nextCleanup=0,nextSocial=0;
async function cleanup(){if(Date.now()<nextCleanup)return;await db('rpc/team_assistant_cleanup','POST',{p_days:retentionDays(e.RETENTION_DAYS),p_scope:scope()});nextCleanup=Date.now()+3600000;}
async function publicRepo(event:any){
 if(!externalAIEnabled(e)||e.ALLOW_REPOSITORY_CONTENT!=='true'||e.ALLOW_PRIVATE_REPOSITORY==='true'||event.kind!=='telegram'||event.owner!==true)return false;
 try{const r=await fetch('https://api.github.com/repos/'+REPO,{headers:{Accept:'application/vnd.github+json','User-Agent':'AI-Team-Assistant'},redirect:'error',signal:AbortSignal.timeout(10000)});if(!r.ok)return false;const j=await r.json();return j.private===false&&j.visibility==='public'&&String(j.full_name).toLowerCase()===REPO.toLowerCase();}catch{return false;}
}
const scopedQuery=()=> '&payload->>instanceScope=eq.'+scope();
async function maintainSocial(){
 const area=currentScope();if(!socialEnabled()||!area||Date.now()<nextSocial)return;
 nextSocial=Date.now()+5*60000;
 await extractSocialBatch(db,area,allowedIds(),rows=>extractSocialFacts(cleanData(rows),async()=>!!await db('rpc/team_assistant_social_reserve','POST',{p_limit:Math.max(0,Math.min(100,Math.floor(Number(e.SOCIAL_DAILY_LIMIT??30)||0)))})&&!!await reserveAI()));
}
let busy=false;
async function drain(){
 if(busy||!configured())return;
 busy=true;
 try{
  if(!await bound())return;
  await cleanup();
  await db('rpc/team_assistant_reap_exhausted','POST',{});
  for(let j=0;j<5;j++){
   const [job]=await db('rpc/team_assistant_claim','POST',{});if(!job)break;
   const q='team_assistant_jobs?id=eq.'+encodeURIComponent(job.id)+'&lease_token=eq.'+job.lease_token;
   const patch=(v:any)=>db(q,'PATCH',v,'return=representation');
   if(!currentJob(job.payload,scope(),allowedIds())){await patch({state:'failed',payload:{discarded:true},answer:null,lease_until:null});continue;}
   const target=deliveryTarget(job.payload,e,allowedIds());
   if(!target){await patch({state:'failed',payload:{discarded:true},answer:null,lease_until:null});continue;}
   const stopTyping=startTelegramTyping(job.payload,e,fetch,4000,target);
   try{
    let event=cleanData(job.payload);
    // Never consume persisted answers from an older policy/instance.
    if(event.policyVersion!==3){await patch({state:'failed',payload:{discarded:true},answer:null,lease_until:null});continue;}
    const area=currentScope()!;
    const isPrivate=event.audience==='private';
    // Recompute privileges from current server configuration, never from persisted role alone.
    if(event.kind==='telegram')event={...event,owner:ownerIds().includes(String(event.actorId)),role:ownerIds().includes(String(event.actorId))?'owner':respectfulIds().includes(String(event.actorId))?'respectful':event.role==='member'?'member':'participant',displayName:people()[String(event.actorId)]};
    const command=isPrivate?await privateCommand(db,event,job.id,e):await sharedMemoryCommand(db,event,job.id,memoryEnabled());
    let answer=job.answer??command;
    if(!answer&&event.kind==='github'){
     const fallback=notificationText(event)+(isPrivate&&event.title?'\n'+cleanText(event.title).slice(0,180):'');
     if(isPrivate&&metadataAIAllowed(e,event)){try{answer=await analyze(event,[],reserveAI,[],false);}catch{answer=fallback;}}
     else answer=fallback;
    }
    if(!answer){
     const rows=memoryEnabled()?await db('team_assistant_jobs?state=eq.done&payload->>kind=eq.telegram&payload->>actorId=eq.'+event.actorId+scopedQuery()+'&payload->>policyVersion=eq.3&payload->>audience=eq.'+(isPrivate?'private':'shared')+'&select=id,payload,answer,created_at&order=created_at.desc,id.desc&limit=20'):[];
     const recent=(isPrivate?privatePrior(rows,event,scope()):publicPrior(rows,area).filter((x:any)=>x.payload.audience==='shared'&&x.payload.instanceScope===scope()&&x.payload.policyVersion===3)).filter((x:any)=>eligibleHistory(x,String(event.actorId))&&!x.payload.blockedPrivate).slice(0,12).reverse();
     if(event.media&&mediaAllowed(e)){
      const recognition=await describeMedia(event.media,reserveAI);
      event={...event,mediaRecognition:{mode:recognition.mode,description:cleanText(recognition.description).slice(0,1500)}};
     }
     if(!isPrivate&&socialEnabled()){
      try{await saveBoundary(db,event,job.id,job.created_at,area)}catch{/* optional */}
      try{const shared=await socialContext(db,event,people(),area,new Date(job.created_at));if(shared)event={...event,socialContext:cleanData(shared)};}catch{/* optional */}
     }
     let sharedNotes:any[]=[];
     if(memoryEnabled()&&!isPrivate){
      try{const notes=await db('team_assistant_memory_notes?scope=eq.shared&select=id,scope,content&order=created_at.desc&limit=8');
       sharedNotes=notes.filter((n:any)=>n.scope==='shared').map((n:any)=>({type:'shared_note',text:cleanText(n.content).slice(0,900)}));}catch{/* optional */}
     }
     // Personal recall is only constructed in an authenticated private conversation.
     const recalled=isPrivate?await privateRecall(db,e,event,scope(),recent):sharedNotes;
     answer=await analyze(event,recent,reserveAI,recalled,await publicRepo(event));
    }
    answer=cleanText(answer);
    if(!answer)throw Error('Empty answer');
    if(!(await patch({answer})).length)throw Error('Lease lost');
    if(!answer.startsWith('__NO_REPLY__')||event.direct){
     // Recheck the audience and binding immediately before delivery.
     const verifiedTarget=deliveryTarget(event,e,allowedIds());
     if(!currentJob(event,scope(),allowedIds())||!verifiedTarget||JSON.stringify(verifiedTarget)!==JSON.stringify(target)||!await bound())throw Error('Audience changed');
     let text=answer.replace(/^\[\[TEAM_ASSISTANT_DIRECT_REPLY\]\]\s*/i,'');
     if(text.startsWith('__NO_REPLY__'))text='Уточните, что нужно разобрать.';
     stopTyping();
     const r=await fetch('https://api.telegram.org/bot'+e.TELEGRAM_BOT_TOKEN+'/sendMessage',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...verifiedTarget,text:telegramHtml(text),parse_mode:'HTML',link_preview_options:{is_disabled:true},...(event.kind==='telegram'?{reply_parameters:{message_id:event.messageId,allow_sending_without_reply:true}}:{})}),redirect:'error',signal:AbortSignal.timeout(15000)});
     if(!r.ok||!(await r.json()).ok)throw Error('Telegram delivery failed');
    }
    await patch({state:'done',lease_until:null});
   }catch(err){
    const quota=err instanceof Error&&err.message==='AI_BUDGET_EXHAUSTED';
    await patch({state:job.attempts>=5?'failed':'pending',available_at:new Date(Date.now()+(quota?3600000:Math.min(3600000,30000*2**job.attempts))).toISOString(),lease_until:null});
    console.error('Job failed; retry policy applied');
   }finally{stopTyping();}
  }
  try{await maintainSocial()}catch{/* optional */}
  try{await maintainPrivateMemory(db,e,allowedIds(),scope());}catch{/* optional */}
 }catch{console.error('Queue or instance binding unavailable');}finally{busy=false;}
}
const enqueue=async(id:string,payload:any,fingerprint:string)=>db('rpc/team_assistant_enqueue_once','POST',{p_id:id,p_payload:payload,p_fingerprint:fingerprint});
// Separate unauthenticated body buffering from the authenticated work budget.
const candidateGate=requestGate(Number.MAX_SAFE_INTEGER,16),authenticatedGate=requestGate(120,8);
const server=createServer(async(req,res)=>{
 const send=(status:number,obj:any)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(obj));};
 const header=(k:string)=>String(req.headers[k]??'');
 let releaseCandidate:(()=>void)|null=null,releaseAuthenticated:(()=>void)|null=null;
 try{
  const path=new URL(req.url??'/','http://localhost').pathname.replace(/\/+$/,'')||'/';
  if((req.method==='GET'||req.method==='HEAD')&&(path==='/'||path==='/health'))return send(200,{ok:true,configured:configured(),mode:!liveEnabled(e)?'offline-demo':selfHosted(e)?'self-hosted':'synthetic-live'});
  if(req.method==='GET'&&path==='/demo'&&!liveEnabled(e))return send(200,{mode:'offline-demo',synthetic:true,event:{kind:'github',event:'pull_request',action:'closed',number:42,merged:true},notification:notificationText({event:'pull_request',action:'closed',number:42,merged:true}),memory:{visibility:'shared',example:'Synthetic project note'},externalCalls:0});
  if(req.method!=='POST'||!['/webhooks/github','/webhooks/telegram','/tick'].includes(path))return send(404,{ok:false,error:'not_found'});
  if(!configured())return send(503,{ok:false,error:'not_configured'});
  
  if(path==='/tick'){if(!equal(header('authorization'),'Bearer '+e.TICK_SECRET))return send(403,{ok:false});releaseAuthenticated=authenticatedGate.enter();if(!releaseAuthenticated)return send(429,{ok:false});send(202,{ok:true});void drain();return;}
  if(path==='/webhooks/telegram'&&!equal(header('x-telegram-bot-api-secret-token'),e.TELEGRAM_WEBHOOK_SECRET!)){req.resume();return send(403,{ok:false});}
  if(path==='/webhooks/github'&&!/^sha256=[a-f0-9]{64}$/.test(header('x-hub-signature-256'))){req.resume();return send(403,{ok:false});}
  if(!/^application\/json(?:\s*;|$)/i.test(header('content-type'))){req.resume();return send(415,{ok:false});}
  if(Number(header('content-length'))>2*1024*1024){req.resume();return send(413,{ok:false});}
  if(path==='/webhooks/github'){releaseCandidate=candidateGate.enter();if(!releaseCandidate){req.resume();return send(429,{ok:false});}}else{releaseAuthenticated=authenticatedGate.enter();if(!releaseAuthenticated){req.resume();return send(429,{ok:false});}}
  let size=0;const chunks:Buffer[]=[];
  for await(const c of req){size+=c.length;if(size>2*1024*1024){send(413,{ok:false});return;}chunks.push(c);}
  const raw=Buffer.concat(chunks);let event:any,id:string,fingerprint:string;
  if(path==='/webhooks/github'){
   if(!githubSignature(raw,e.GITHUB_WEBHOOK_SECRET!,header('x-hub-signature-256')))return send(403,{ok:false});
   releaseCandidate?.();releaseCandidate=null;releaseAuthenticated=authenticatedGate.enter();if(!releaseAuthenticated)return send(429,{ok:false});
   fingerprint=replayFingerprint(raw,e.GITHUB_WEBHOOK_SECRET!,'github');
   id='gh:'+header('x-github-delivery');if(!/^gh:[a-zA-Z0-9-]{1,100}$/.test(id))return send(400,{ok:false});
   const payload=JSON.parse(raw.toString());
   const parsed=githubEvent(header('x-github-event'),payload);
   const route=parsed?notificationRoute(e,payload.repository,allowedIds(),ownerIds()):null;
   event=parsed&&route?{...notificationEvent(parsed),...route}:null;
   if(event&&event.audience==='private'){
    event={...event,title:cleanText(parsed!.title).slice(0,180),direct:parsed!.direct===true,analyzeNotification:e.ALLOW_PRIVATE_GITHUB_AI_NOTIFICATIONS==='true',isPR:parsed!.isPR===true};
    // Never retain webhook body/comments for privileged analysis.
   }
  }else{
   const b=JSON.parse(raw.toString());if(!Number.isSafeInteger(b.update_id)||b.update_id<0)return send(400,{ok:false});id='tg:'+b.update_id;
   if(!freshTelegramDate(b.message?.date))return send(202,{ok:true});fingerprint=replayFingerprint(raw,e.TELEGRAM_WEBHOOK_SECRET!,'telegram');
   event=privateEvent(b,e,allowedIds(),ownerIds(),respectfulIds());
   if(!event&&b?.message?.chat?.type!=='private')event=telegramEvent(b,e.TELEGRAM_CHAT_ID!,Number(e.TELEGRAM_THREAD_ID),allowedIds(),ownerIds(),e.TELEGRAM_BOT_USERNAME,mediaAllowed(e),respectfulIds(),socialEnabled());
   if(event&&event.audience!=='private'){
    event={...event,audience:'shared'};
    const cmd=sharedCommand(event.text);
    const privateText=(cmd?.kind==='remember')||(cmd?.kind==='remember_shared'&&privateRecallRequested(cmd.value))||(!cmd&&privateRecallRequested(event.text))||socialPrivate(String(event.quotedMessage?.text??''));
    if(privateText){
     // Store only the fixed denial marker and delivery metadata, not private text or media.
     event={kind:'telegram',audience:'shared',actorId:event.actorId,messageId:event.messageId,direct:true,text:'',blockedPrivate:true,socialPrivate:true};
    }else{
     event=cleanData({...event,actor:undefined,socialPrivate:!!cmd});
     if(event.archiveOnly&&cmd)event={...event,archiveOnly:false};
    }
    event={...event,socialScope:currentScope()};
   }else if(event){event=cleanData({...event,socialPrivate:true});}
  }
  if(event){if(!await bound())return send(503,{ok:false,error:'instance_not_bound'});await enqueue(id,{...event,instanceScope:scope(),policyVersion:3},fingerprint!);}
  send(202,{ok:true});void drain();
 }catch{if(!res.headersSent)send(503,{ok:false});}finally{releaseCandidate?.();releaseAuthenticated?.();}
});
server.requestTimeout=20000;server.headersTimeout=10000;
server.listen(Number(e.PORT)||3000,'0.0.0.0',()=>{console.log('AI Team Assistant listening');void drain();});
setInterval(()=>void drain(),30000).unref();process.on('SIGTERM',()=>server.close());
