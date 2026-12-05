import test from 'node:test';
import assert from 'node:assert/strict';
import {cleanText,cleanData,liveEnabled,externalAIEnabled,mediaAllowed,contentAllowed,databaseBase,instanceScope,currentJob,acceptedQuote,notificationEvent,sharedMemoryCommand,PRIVATE_DENIAL,retentionDays} from '../src/security.ts';
import {telegramEvent} from '../src/core.ts';
import {dialogueContents} from '../src/dialogue.ts';
import {analyze,describeMedia} from '../src/ai.ts';
const env={APP_MODE:'synthetic-live',SYNTHETIC_LIVE_MODE:'true',SYNTHETIC_DATA_ONLY:'true',ALLOW_EXTERNAL_AI:'true',ALLOW_REPOSITORY_CONTENT:'true'};
test('safe defaults and explicit synthetic opt-ins',()=>{
 assert.equal(liveEnabled({}),false);
 assert.equal(liveEnabled({APP_MODE:'production',SYNTHETIC_LIVE_MODE:'true',SYNTHETIC_DATA_ONLY:'true'}),false);
 assert.equal(liveEnabled({APP_MODE:'typo',SYNTHETIC_LIVE_MODE:'true',SYNTHETIC_DATA_ONLY:'true'}),false);
 assert.equal(liveEnabled({APP_MODE:'synthetic-live',SYNTHETIC_LIVE_MODE:'true',SYNTHETIC_DATA_ONLY:'true'}),true);
 assert.equal(liveEnabled({APP_MODE:'self-hosted',SELF_HOSTED_ACKNOWLEDGE_DATA_TRANSFER:'true'}),true);
 assert.equal(liveEnabled({APP_MODE:'self-hosted',SELF_HOSTED_ACKNOWLEDGE_DATA_TRANSFER:'false',SYNTHETIC_LIVE_MODE:'true',SYNTHETIC_DATA_ONLY:'true'}),false);
 assert.equal(liveEnabled({SYNTHETIC_LIVE_MODE:'true',SYNTHETIC_DATA_ONLY:'true'}),false);
 assert.equal(externalAIEnabled({SYNTHETIC_LIVE_MODE:'true',SYNTHETIC_DATA_ONLY:'true'}),false);
 assert.equal(mediaAllowed(env),false);
 assert.equal(mediaAllowed({...env,TELEGRAM_MEDIA_ENABLED:'true'}),true);
 assert.equal(contentAllowed(env,{kind:'telegram',owner:true},false),false);
 assert.equal(contentAllowed(env,{kind:'telegram',owner:false},true),false);
 assert.equal(contentAllowed(env,{kind:'github',owner:true},true),false);
 assert.equal(contentAllowed(env,{kind:'telegram',owner:true},true),true);
});
test('shared topic cannot read personal memory; even a bad DB response is filtered',async()=>{
 const calls:any[]=[];const db=async(...args:any[])=>{calls.push(args);return [{id:'tg:1',scope:'personal',content:'private-fixture'},{id:'tg:2',scope:'shared',content:'public-fixture'}];};
 assert.equal(await sharedMemoryCommand(db,{kind:'telegram',actorId:'11',text:'/remember private-fixture'},'tg:3',true),PRIVATE_DENIAL);
 assert.equal(await sharedMemoryCommand(db,{kind:'telegram',actorId:'11',blockedPrivate:true},'tg:3',true),PRIVATE_DENIAL);
 assert.equal(calls.length,0);
 const response=await sharedMemoryCommand(db,{kind:'telegram',actorId:'11',text:'/memory'},'tg:4',true);
 assert.match(response!,/public-fixture/);assert.doesNotMatch(response!,/private-fixture/);assert.match(calls[0][0],/scope=eq.shared/);
 await sharedMemoryCommand(db,{kind:'telegram',actorId:'11',text:'/forget tg:2'},'tg:5',true);
 assert.match(calls[1][0],/scope=eq.shared&actor_id=eq.11/);
});
test('scope includes audience, repository, chat, thread and bot',()=>{
 const e={TEAM_GITHUB_REPOSITORY:'example/test',TELEGRAM_CHAT_ID:'-1',TELEGRAM_THREAD_ID:'2',TELEGRAM_BOT_TOKEN:'dummy-token'};
 const a=instanceScope(e,['11','22']);
 assert.equal(a,instanceScope(e,['22','11']));
 for(const change of [{TELEGRAM_CHAT_ID:'-2'},{TELEGRAM_THREAD_ID:'3'},{TEAM_GITHUB_REPOSITORY:'example/other'},{TELEGRAM_BOT_TOKEN:'other-token'}])assert.notEqual(a,instanceScope({...e,...change},['11','22']));
 assert.notEqual(a,instanceScope(e,['11']));
 assert.equal(currentJob({kind:'telegram',instanceScope:a,actorId:'11'},a,['11']),true);
 assert.equal(currentJob({kind:'telegram',instanceScope:a,actorId:'22'},a,['11']),false);
 assert.equal(currentJob({kind:'telegram',actorId:'11'},a,['11']),false);
});
test('pre-queue and model text redaction, including configured secrets and quotes',()=>{
 const token='ghp_'+'a'.repeat(32);
 const raw='hello '+token+' sample@example.test';
 assert.doesNotMatch(cleanText(raw),/ghp_|sample@example/);
 assert.equal(cleanText('prefix unique-secret-value',{CUSTOM_TOKEN:'unique-secret-value'}),'prefix [REDACTED]');
 assert.doesNotMatch(JSON.stringify(cleanData({nested:{text:raw}})),/ghp_|sample@example/);
 const event=telegramEvent({message:{chat:{id:-1},message_thread_id:2,from:{id:11},message_id:1,text:raw,reply_to_message:{chat:{id:-1},message_thread_id:2,from:{id:22},text:raw}}},'-1',2,['11','22'],['11']);
 assert(event);assert.doesNotMatch(JSON.stringify(event),/ghp_|sample@example/);
 assert.doesNotMatch(JSON.stringify(dialogueContents({...event,text:raw},[],'rule',{},'')),/ghp_|sample@example/);
});
test('quotes must originate from the same authorized audience; no thread fallback',()=>{
 const valid={chat:{id:-1},message_thread_id:2,from:{id:22},text:'synthetic'};
 assert.equal(acceptedQuote(valid,'-1',2,['11','22'],'test_bot'),valid);
 for(const q of [{...valid,chat:{id:-2}},{...valid,message_thread_id:3},{...valid,from:{id:99}},{...valid,from:{id:22,is_bot:true,username:'other_bot'}}]){
  assert.equal(acceptedQuote(q,'-1',2,['11','22'],'test_bot'),null);
  const event=telegramEvent({message:{chat:{id:-1},message_thread_id:2,from:{id:11},text:'hello',reply_to_message:q}},'-1',2,['11','22'],['11']);
  assert.equal(event?.quotedMessage,null);
 }
 assert.equal(telegramEvent({message:{chat:{id:-1},from:{id:11},text:'hello',reply_to_message:valid}},'-1',2,['11','22'],['11']),null);
});
test('GitHub notification drops untrusted title, body, actor, URLs and commits',()=>{
 const event=notificationEvent({event:'pull_request',action:'closed',number:42,merged:true,title:'secret-fixture',body:'secret-fixture',actor:'private-login',url:'https://example.test/secret',commits:[{message:'secret-fixture'}]});
 assert.equal(event.number,42);assert.equal(event.merged,true);
 assert.doesNotMatch(JSON.stringify(event),/secret-fixture|private-login|https:/);
});
test('only canonical HTTPS Supabase endpoints; bounded retention',()=>{
 assert.equal(databaseBase('https://test-project.supabase.co/'),'https://test-project.supabase.co');
 for(const url of ['http://test-project.supabase.co','https://test-project.supabase.co.evil.test','https://u:p@test-project.supabase.co','https://test-project.supabase.co/path','https://test-project.supabase.co?x=y','https://test-project.supabase.co:444'])assert.equal(databaseBase(url),null);
 assert.equal(retentionDays('1'),1);assert.equal(retentionDays('31'),30);assert.equal(retentionDays('0'),30);
});
test('AI disabled by default; automatic notifications never reserve AI budget',async()=>{
 const reserve=async()=>{throw Error('must not call provider');};
 const answer=await analyze({kind:'github',event:'pull_request',action:'closed',number:42,merged:true},[],reserve);
 assert.match(answer,/Merged/);
 assert.match(await analyze({kind:'telegram',text:'hello'},[],reserve),/отключён/);
 assert.equal((await describeMedia({kind:'sticker'},reserve)).mode,'metadata');
});
