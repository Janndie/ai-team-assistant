// Isolated CI only. No real credentials, provider traffic, or production endpoints.
// Actual application server + PostgreSQL + PostgREST; Telegram/Gemini transport doubles.
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
const nativeFetch=globalThis.fetch;
const rest='http://127.0.0.1:39124';
const app='http://127.0.0.1:39125';
const key='synthetic-ci-signing-fixture-not-a-production-secret';
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function jwt(role,sign=key){
 const message=enc({alg:'HS256',typ:'JWT'})+'.'+enc({role,exp:Math.floor(Date.now()/1000)+3600});
 return message+'.'+createHmac('sha256',sign).update(message).digest('base64url');
}
const runtime=jwt('team_assistant_runtime');
const tgSecret='synthetic-telegram-webhook-fixture';
const ghSecret='synthetic-github-webhook-fixture';
const tickSecret='synthetic-tick-secret-fixture';
Object.assign(process.env,{
 PORT:'39125',APP_MODE:'self-hosted',SELF_HOSTED_ACKNOWLEDGE_DATA_TRANSFER:'true',
 TEAM_GITHUB_REPOSITORY:'example/acceptance',GITHUB_WEBHOOK_SECRET:ghSecret,
 TELEGRAM_BOT_TOKEN:'synthetic-bot-fixture',TELEGRAM_BOT_USERNAME:'fixture_bot',
 TELEGRAM_WEBHOOK_SECRET:tgSecret,TELEGRAM_CHAT_ID:'-100',TELEGRAM_THREAD_ID:'7',
 TELEGRAM_ALLOWED_USER_IDS:'11,22',TELEGRAM_OWNER_USER_IDS:'11',GITHUB_NOTIFICATION_USER_ID:'11',
 ALLOW_PRIVATE_CHAT:'true',ALLOW_EXTERNAL_AI:'true',ALLOW_REPOSITORY_CONTENT:'false',
 ALLOW_PRIVATE_REPOSITORY:'false',ALLOW_PRIVATE_GITHUB_AI_NOTIFICATIONS:'false',
 SUPABASE_URL:'https://acceptance-fixture.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
 SUPABASE_RUNTIME_JWT:runtime,TICK_SECRET:tickSecret,
 GEMINI_API_KEY:'synthetic-primary-fixture',GEMINI_BACKUP_API_KEY:'synthetic-backup-fixture',
 MEMORY_ENABLED:'true',MEMORY_SEMANTIC:'true',MEMORY_SUMMARY:'false',SOCIAL_MEMORY_ENABLED:'false',
 TELEGRAM_MEDIA_ENABLED:'false',AI_DAILY_LIMIT:'100',RETENTION_DAYS:'30'
});
const sent=[],prompts=[],unexpected=[];
let fallback=false,embeddingCalls=0,failDelivery=false;
const response=(body,status=200)=>Response.json(body,{status});
globalThis.fetch=async(input,init={})=>{
 const u=new URL(String(input));
 if(u.origin==='https://acceptance-fixture.supabase.co'&&u.pathname.startsWith('/rest/v1/'))
  return nativeFetch(rest+u.pathname.slice('/rest/v1'.length)+u.search,init);
 if(u.origin==='https://api.telegram.org'){
  const body=JSON.parse(init.body??'{}');
  if(u.pathname.endsWith('/sendChatAction'))return response({ok:true});
  if(u.pathname.endsWith('/sendMessage')){
   if(failDelivery){failDelivery=false;return response({ok:false},503);}
   sent.push(body);return response({ok:true,result:{message_id:sent.length}});
  }
 }
 if(u.origin==='https://generativelanguage.googleapis.com'){
  const body=JSON.parse(init.body??'{}');
  if(u.pathname.endsWith(':embedContent')){embeddingCalls++;return response({embedding:{values:Array.from({length:768},(_,i)=>i===0?1:0)}});}
  if(u.pathname.endsWith(':generateContent')){
   const primary=new Headers(init.headers).get('x-goog-api-key')===process.env.GEMINI_API_KEY;
   prompts.push({body,primary});
   if(primary&&!fallback){fallback=true;return response({error:{code:429}},429);}
   return response({candidates:[{content:{role:'model',parts:[{text:'Synthetic acceptance answer'}]}}]});
  }
 }
 unexpected.push(u.hostname);throw Error('Unexpected outbound request');
};
const pass=name=>console.log('PASS '+name);
async function db(path,method='GET',body,token=runtime){
 const r=await nativeFetch(rest+'/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Prefer:'return=representation'},body:body===undefined?undefined:JSON.stringify(body)});
 const raw=await r.text();return {status:r.status,data:raw?JSON.parse(raw):null};
}
async function post(path,body,headers={}){
 const r=await nativeFetch(app+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
 return r.status;
}
const telegram=(id,actor,text,shared=false,extra={})=>({update_id:id,message:{message_id:id,date:Math.floor(Date.now()/1000),from:{id:actor,is_bot:false},chat:{id:shared?-100:actor,type:shared?'supergroup':'private'},...(shared?{message_thread_id:7}:{}),text,...extra}});
const sendTG=(body,secret=tgSecret)=>post('/webhooks/telegram',body,{'x-telegram-bot-api-secret-token':secret});
const sendGH=(id,body,valid=true)=>post('/webhooks/github',body,{'x-github-event':'pull_request','x-github-delivery':id,'x-hub-signature-256':'sha256='+createHmac('sha256',valid?ghSecret:'wrong-fixture').update(JSON.stringify(body)).digest('hex')});
async function waitJob(id,state='done'){
 for(let i=0;i<120;i++){
  const r=await db('team_assistant_jobs?id=eq.'+encodeURIComponent(id));
  assert.equal(r.status,200,JSON.stringify(r.data));
  const row=r.data[0];if(row?.state===state&&(state!=='pending'||row.attempts>0&&typeof row.answer==='string'))return row;
  if(row?.state==='failed')throw Error('job failed: '+id);
  if(i%10===0)await post('/tick',{}, {authorization:'Bearer '+tickSecret});
  await delay(100);
 }
 throw Error('job did not reach '+state+': '+id);
}
async function noJob(id){const r=await db('team_assistant_jobs?id=eq.'+encodeURIComponent(id));assert.equal(r.status,200);assert.deepEqual(r.data,[]);}
async function tg(id,actor,text,shared=false){
 assert.equal(await sendTG(telegram(id,actor,text,shared)),202);
 const row=await waitJob('tg:'+id);
 const delivery=sent.find(s=>s.reply_parameters?.message_id===id);
 assert(delivery,'missing delivery '+id);assert.equal(String(delivery.chat_id),String(shared?-100:actor));
 assert.equal(delivery.message_thread_id,shared?7:undefined);
 return {row,delivery};
}
try{
 await import('../src/server.ts');
 for(let i=0;i<60;i++){try{const h=await (await nativeFetch(app+'/health')).json();assert.equal(h.configured,true);assert.equal(h.mode,'self-hosted');break;}catch(e){if(i===59)throw e;await delay(100);}}
 for(const role of ['anon','authenticated','service_role'])assert([401,403].includes((await db('team_assistant_jobs','GET',undefined,jwt(role))).status),role);
 assert.equal((await db('team_assistant_jobs','GET',undefined,jwt('team_assistant_runtime','wrong-fixture-signing-material-32chars'))).status,401);
 assert.equal((await db('team_assistant_jobs')).status,200);
 pass('actual PostgREST signature and role boundary');
 assert.equal(await sendTG(telegram(100,11,'rejected'),'wrong'),403);
 assert.equal(await sendTG(telegram(101,99,'unknown sender')),202);await noJob('tg:101');
 assert.equal(await sendTG(telegram(102,11,'wrong topic',true,{message_thread_id:8})),202);await noJob('tg:102');
 assert.equal(await sendTG(telegram(103,11,'stale',false,{date:Math.floor(Date.now()/1000)-90000})),202);await noJob('tg:103');
 assert.equal(await post('/tick',{}, {authorization:'Bearer wrong'}),403);
 pass('webhook authentication, allowlist, topic and freshness');
 const privateMarker='PRIVATE_ALPHA_FIXTURE';const sharedMarker='SHARED_BETA_FIXTURE';
 await tg(110,11,'/remember '+privateMarker);
 const own=await tg(111,11,'/memory');assert(own.delivery.text.includes(privateMarker));
 const foreign=await tg(112,22,'/memory');assert(!foreign.delivery.text.includes(privateMarker));
 const denied=await tg(113,11,'/remember '+privateMarker,true);assert(!denied.delivery.text.includes(privateMarker));
 assert.equal(denied.row.payload.text,'');
 await tg(114,11,'/remember_shared '+sharedMarker,true);
 const shared=await tg(115,22,'/memory',true);assert(shared.delivery.text.includes(sharedMarker));assert(!shared.delivery.text.includes(privateMarker));
 const notes=(await db('team_assistant_memory_notes')).data;
 assert.equal(notes.length,2);assert(notes.some(n=>n.scope==='personal'&&String(n.actor_id)==='11'&&n.content===privateMarker));
 pass('private and shared memory end-to-end');
 await tg(120,11,'Synthetic private recall question?');
 const privatePrompts=prompts.filter(p=>JSON.stringify(p.body).includes('Synthetic private recall question?'));
 assert(privatePrompts.some(p=>!p.primary&&JSON.stringify(p.body).includes(privateMarker)));
 assert(privatePrompts.some(p=>p.primary));assert(!privatePrompts.some(p=>JSON.stringify(p.body).includes(sharedMarker)));
 await tg(121,22,'Synthetic other actor question?');
 const other=prompts.filter(p=>JSON.stringify(p.body).includes('Synthetic other actor question?'));
 assert(other.length>0);assert(!other.some(p=>JSON.stringify(p.body).includes(privateMarker)));
 await tg(122,11,'Synthetic shared recall question?',true);
 const group=prompts.filter(p=>JSON.stringify(p.body).includes('Synthetic shared recall question?'));
 assert(group.some(p=>JSON.stringify(p.body).includes(sharedMarker)));assert(!group.some(p=>JSON.stringify(p.body).includes(privateMarker)));
 for(let i=0;i<50;i++){if((await db('team_assistant_memory_vectors')).data.some(v=>v.job_id==='tg:120'))break;await delay(100);}
 assert((await db('team_assistant_memory_vectors')).data.some(v=>v.job_id==='tg:120'));
 const indexed=(await db('team_assistant_jobs?id=eq.tg%3A120')).data[0];
 const semantic=(await db('rpc/team_assistant_private_memory_recall','POST',{p_scope:indexed.payload.instanceScope,p_actor:'11',p_query:'unrelated synthetic search',p_model:'gemini-embedding-001',p_vector:'['+Array.from({length:768},(_,i)=>i===0?1:0).join(',')+']',p_exclude:[]}));
 assert.equal(semantic.status,200,JSON.stringify(semantic.data));assert(semantic.data.some(r=>r.id==='tg:120'));assert(!semantic.data.some(r=>r.id==='tg:121'||r.id==='tg:122'));
 assert(embeddingCalls>0);
 assert((await db('team_assistant_budget')).data.reduce((a,b)=>a+b.used,0)>=prompts.length+embeddingCalls);
 pass('provider 429 fallback, embeddings, real vector persistence and prompt isolation');
 const body={repository:{full_name:'example/acceptance',private:false,visibility:'public'},action:'closed',pull_request:{number:42,merged:true,title:'synthetic PR'},sender:{login:'fixture'}};
 assert.equal(await sendGH('bad-signature',body,false),403);await noJob('gh:bad-signature');
 assert.equal(await sendGH('public-first',body),202);await waitJob('gh:public-first');
 assert(sent.some(s=>String(s.chat_id)==='-100'&&s.message_thread_id===7&&s.text.includes('#42')));
 assert.equal(await sendGH('public-replay',body),202);await noJob('gh:public-replay');
 const restricted={...body,repository:{...body.repository,private:true,visibility:'private'},pull_request:{...body.pull_request,number:43}};
 assert.equal(await sendGH('private-first',restricted),202);await waitJob('gh:private-first');
 assert(sent.some(s=>String(s.chat_id)==='11'&&s.message_thread_id===undefined&&s.text.includes('#43')));
 assert(!sent.some(s=>String(s.chat_id)==='-100'&&s.text.includes('#43')));
 pass('signed GitHub events, replay ledger and private delivery');
 failDelivery=true;
 assert.equal(await sendTG(telegram(130,11,'Synthetic retry question?')),202);
 const pending=await waitJob('tg:130','pending');assert.equal(pending.attempts,1);assert(pending.answer);
 const before=prompts.length;
 assert.equal((await db('team_assistant_jobs?id=eq.tg%3A130','PATCH',{available_at:new Date(Date.now()-1000).toISOString()})).status,200);
 await waitJob('tg:130');assert.equal(prompts.length,before);
 assert.equal(sent.filter(s=>s.reply_parameters?.message_id===130).length,1);
 pass('delivery failure retries with persisted answer');
 assert.equal(unexpected.length,0);
 console.log('E2E ACCEPTANCE PASSED');
 process.exit(0);
}catch(e){console.error('E2E ACCEPTANCE FAILED',e);process.exit(1);}
