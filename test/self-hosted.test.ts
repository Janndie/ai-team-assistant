import test from 'node:test';
import assert from 'node:assert/strict';
import {selfHosted,privateChatEnabled,privateEvent,deliveryTarget,privatePrior,privateRepoEnabled,withPrivateGithub,githubAuth,persona,notificationRoute,mentionsConfiguredAssistant} from '../src/self-hosted.ts';
import {liveEnabled,externalAIEnabled,instanceScope,mediaAllowed} from '../src/security.ts';
import {privateCommand,privateRecall,maintainPrivateMemory} from '../src/private-memory.ts';
const env={APP_MODE:'self-hosted',SELF_HOSTED_ACKNOWLEDGE_DATA_TRANSFER:'true',ALLOW_PRIVATE_CHAT:'true',ALLOW_EXTERNAL_AI:'true',ALLOW_REPOSITORY_CONTENT:'true',ALLOW_PRIVATE_REPOSITORY:'true',GITHUB_READ_TOKEN:'synthetic-fixture-token',TELEGRAM_ALLOWED_USER_IDS:'11,22',TELEGRAM_OWNER_USER_IDS:'11',GITHUB_NOTIFICATION_USER_ID:'11',TELEGRAM_BOT_USERNAME:'example_bot',TELEGRAM_CHAT_ID:'-100',TELEGRAM_THREAD_ID:'2',MEMORY_ENABLED:'true'};
const allowed=['11','22'],owners=['11'],scope=instanceScope(env,allowed);
const update=(id=11)=>({update_id:1,message:{message_id:7,chat:{id,type:'private'},from:{id,is_bot:false},text:'synthetic question'}});
test('demo stays offline even with stale live flags; self-hosting requires explicit consent',()=>{
 assert.equal(liveEnabled({APP_MODE:'demo',SYNTHETIC_LIVE_MODE:'true',SYNTHETIC_DATA_ONLY:'true'}),false);
 assert.equal(selfHosted({APP_MODE:'self-hosted'}),false);
 assert.equal(liveEnabled({APP_MODE:'self-hosted',ALLOW_EXTERNAL_AI:'true'}),false);
 assert.equal(liveEnabled(env),true);
 assert.equal(externalAIEnabled({...env,ALLOW_EXTERNAL_AI:'false'}),false);
 assert.equal(mediaAllowed(env),false);
 assert.equal(privateChatEnabled({...env,ALLOW_PRIVATE_CHAT:'false'}),false);
});
test('private events require matching authenticated sender, private chat and allowlist',()=>{
 assert.equal(privateEvent(update(),env,allowed,owners,[])?.audience,'private');
 assert.equal(privateEvent(update(),env,allowed,owners,[])?.owner,true);
 assert.equal(privateEvent(update(22),env,allowed,owners,[])?.owner,false);
 assert.equal(privateEvent(update(33),env,allowed,owners,[]),null);
 for(const change of [{chat:{id:22,type:'private'}},{chat:{id:11,type:'group'}},{message_thread_id:2},{sender_chat:{id:11}},{from:{id:11,is_bot:true}},{message_id:0}]){
  const u=update();Object.assign(u.message,change);assert.equal(privateEvent(u,env,allowed,owners,[]),null);
 }
 const u=update();Object.assign(u.message,{reply_to_message:{chat:{id:22,type:'private'},from:{id:22},text:'foreign fixture'}});
 assert.equal(privateEvent(u,env,allowed,owners,[])?.quotedMessage,null);
});
test('delivery cannot cross private and shared channels; revoked users fail closed',()=>{
 const event=privateEvent(update(),env,allowed,owners,[])!;
 assert.deepEqual(deliveryTarget(event,env,allowed),{chat_id:'11'});
 assert.equal(deliveryTarget(event,env,['22']),null);
 assert.equal(deliveryTarget(event,{...env,ALLOW_PRIVATE_CHAT:'false'},allowed),null);
 assert.deepEqual(deliveryTarget({...event,audience:'shared'},env,allowed),{chat_id:'-100',message_thread_id:2});
 assert.equal(deliveryTarget({...event,audience:undefined},env,allowed),null);
 assert.equal(deliveryTarget({kind:'github',audience:'shared',repositoryPublic:false},env,allowed),null);
 assert.deepEqual(deliveryTarget({kind:'github',audience:'private',actorId:'11'},env,allowed),{chat_id:'11'});
 assert.equal(deliveryTarget({kind:'github',audience:'private',actorId:'22'},env,allowed),null);
});
test('private repository notifications never route into shared chat, including unknown visibility',()=>{
 for(const r of [{private:true},{private:false,visibility:'internal'},{}]){
  assert.equal(notificationRoute(env,r,allowed,owners)?.audience,'private');
  assert.equal(notificationRoute({...env,GITHUB_NOTIFICATION_USER_ID:'22'},r,allowed,owners),null);
 }
 assert.equal(notificationRoute({...env,ALLOW_PRIVATE_REPOSITORY:'false'},{private:false,visibility:'public'},allowed,owners)?.audience,'shared');
 assert.equal(notificationRoute(env,{private:false},allowed,owners)?.audience,'private');
});
test('GitHub token restricted to authorized owner DM and never webhooks; no async leakage',async()=>{
 const p={kind:'telegram',audience:'private',actorId:'11',owner:true};
 const shared={...p,audience:'shared'};
 assert.equal(privateRepoEnabled(env,p),true);
 assert.equal(privateRepoEnabled(env,shared),false);
 assert.equal(privateRepoEnabled(env,{...p,actorId:'22'}),false);
 assert.equal(privateRepoEnabled(env,{...p,actorId:'33'}),false);
 const n={...p,kind:'github',analyzeNotification:true};
 assert.equal(privateRepoEnabled(env,n),false);
 assert.equal(privateRepoEnabled({...env,ALLOW_PRIVATE_GITHUB_AI_NOTIFICATIONS:'true'},n),false);
 const [a,b]=await Promise.all([
  withPrivateGithub(env,p,async()=>{await Promise.resolve();assert.deepEqual(await withPrivateGithub(env,shared,async()=>githubAuth()),{});return githubAuth();}),
  withPrivateGithub(env,shared,async()=>{await Promise.resolve();return githubAuth();})
 ]);
 assert.equal(a.Authorization,'Bearer synthetic-fixture-token');
 assert.deepEqual(b,{});assert.deepEqual(githubAuth(),{});
});
test('private history limited to same actor, instance, policy and audience',()=>{
 const event={audience:'private',actorId:'11'};
 const base={audience:'private',actorId:'11',instanceScope:scope,policyVersion:3};
 const rows=[{id:'a',payload:base},...[
  {audience:'shared'},{actorId:'22'},{instanceScope:'different'},{policyVersion:2}
 ].map((x,i)=>({id:'bad'+i,payload:{...base,...x}}))];
 assert.deepEqual(privatePrior(rows,event,scope).map(x=>x.id),['a']);
 assert.deepEqual(privatePrior(rows,{...event,audience:'shared'},scope),[]);
});
test('private notes require personal scope and actor; never expose shared or foreign notes',async()=>{
 const calls:any[]=[];const db=async(...a:any[])=>{calls.push(a);return [{id:'tg:1',scope:'personal',actor_id:'11',content:'own fixture'},{id:'tg:2',scope:'personal',actor_id:'22',content:'foreign fixture'},{id:'tg:3',scope:'shared',actor_id:'11',content:'shared fixture'}];};
 const event={kind:'telegram',audience:'private',actorId:'11',text:'/memory'};
 const reply=await privateCommand(db,event,'tg:7',env);
 assert.match(reply!,/own fixture/);assert.doesNotMatch(reply!,/foreign fixture|shared fixture/);
 assert.match(calls[0][0],/scope=eq.personal&actor_id=eq.11/);
 await privateCommand(db,{...event,text:'/forget tg:1'},'tg:8',env);
 assert.match(calls[1][0],/scope=eq.personal&actor_id=eq.11/);
 assert.match((await privateCommand(db,{...event,text:'/remember_shared do not publish'},'tg:9',env))!,/только в общей теме/);
 assert.equal(calls.length,2);
 assert.match((await privateCommand(db,{...event,audience:'shared'},'tg:7',env))!,/недоступна/);
 assert.equal(calls.length,2);
 await privateCommand(db,{...event,text:'/remember own note'},'tg:9',env);
 assert.equal(calls[2][2].scope,'personal');assert.equal(calls[2][2].actor_id,'11');
});
test('private recall uses only scoped RPCs and does not run for shared or revoked events',async()=>{
 const calls:any[]=[];const db=async(...a:any[])=>{calls.push(a);return [];};
 const event={kind:'telegram',audience:'private',actorId:'11',instanceScope:scope,text:'synthetic query'};
 assert.deepEqual(await privateRecall(db,env,{...event,audience:'shared'},scope,[]),[]);
 assert.deepEqual(await privateRecall(db,env,{...event,actorId:'33'},scope,[]),[]);
 assert.deepEqual(await privateRecall(db,env,{...event,instanceScope:'foreign'},scope,[]),[]);
 assert.equal(calls.length,0);
 await privateRecall(db,env,event,scope,[]);
 const rpc=calls.find(c=>c[0]==='rpc/team_assistant_private_memory_recall');
 assert.equal(rpc[2].p_scope,scope);assert.equal(rpc[2].p_actor,'11');
 assert(!calls.some(c=>c[0]==='rpc/team_assistant_memory_recall'));
 await maintainPrivateMemory(db,{...env,ALLOW_PRIVATE_CHAT:'false'},allowed,scope);
});
test('operator persona and aliases do not require changing source',()=>{
 const e={...env,ASSISTANT_NAME:'Example Bot',ASSISTANT_CUSTOM_PROMPT:'Use dry technical humor',ASSISTANT_MENTION_ALIASES:'ассистент,пример'};
 assert.match(persona(e),/Example Bot/);assert.match(persona(e),/dry technical humor/);
 assert.doesNotMatch(persona({...e,APP_MODE:'demo'}),/dry technical humor/);
 assert.equal(mentionsConfiguredAssistant('Пример, проверь PR',e),true);
 assert.equal(mentionsConfiguredAssistant('примерный текст',e),false);
 assert.equal(mentionsConfiguredAssistant('@example_bot, hello',e),true);
});
