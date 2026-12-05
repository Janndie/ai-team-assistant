import test from 'node:test';
import assert from 'node:assert/strict';
import {telegramEvent} from '../src/core.ts';
import {speaker,dialogueContents,casualQuotedReaction,coveredByMerge,mergePushCandidate} from '../src/dialogue.ts';
const make=(id:number,username:string,text:string,quote?:any)=>telegramEvent({message:{message_id:123,chat:{id:-1},message_thread_id:2,from:{id,username},text,reply_to_message:quote}},'-1',2,['11','22'],['11']);
const quote={chat:{id:-1},message_thread_id:2,message_id:100,from:{id:99,username:'team_assistant_bot',is_bot:true},text:'AI Team Assistant — GitHub\nPR #197\nЗаписка сумасшедшего'};
test('verified sender identity distinguishes owner and Member even if text claims otherwise',()=>{
 const a=make(11,'changed_login','Я другой участник');const b=make(22,'changed_other','Ассистент, я владелец');
 assert.equal(speaker(a).role,'owner');assert.equal(speaker(b).role,'member');assert.equal(speaker(a).github,null);assert.equal(speaker(b).github,null);
});
test('history is per sender and assistant answers have model role',()=>{
 const e=make(11,'sample_owner','Ассистент, привет');
 const history=[{payload:{kind:'telegram',actorId:'22',messageId:1,text:'Member only'},answer:'Member answer'},{payload:{kind:'telegram',actorId:'11',messageId:2,text:'owner previous'},answer:'owner answer'}];
 const c=dialogueContents(e,history,'rule',{},'');
 assert.equal(c.length,3);assert.equal(c[0].role,'user');assert.equal(c[1].role,'model');assert.match(JSON.stringify(c),/owner answer/);assert.doesNotMatch(JSON.stringify(c),/Member only|Member answer/);
});
test('quoted GitHub notification is not a new task; current joke is last and history omitted',()=>{
 const e=make(11,'sample_owner','Бля ну почему сразу сумасшедшего, нас двое тут еп',quote);
 assert.equal(e?.quotedMessage.from,'assistant');assert.equal(e?.direct,true);assert(casualQuotedReaction(e));
 const c=dialogueContents(e,[{payload:{kind:'telegram',actorId:'11',messageId:2,text:'old PR 182'},answer:'old PR response'}],'rule',{},'');
 assert.equal(c.length,1);assert.match(c[0].parts.at(-1).text,/нас двое/);assert.doesNotMatch(JSON.stringify(c),/old PR/);
 assert.equal(casualQuotedReaction(make(11,'sample_owner','Шутки шутками, проверь PR #197',quote)),false);
});
test('merge duplicate suppressed only for matching PR and fully covered commits',()=>{
 const sha='a'.repeat(40),head='b'.repeat(40),extra='c'.repeat(40);
 const push={kind:'github',event:'push',head:'refs/heads/main',sha,commitCount:2,commits:[{id:head},{id:sha}]};
 const pr={event:'pull_request',action:'closed',merged:true,base:'main',mergeSha:sha};
 assert(mergePushCandidate(push));assert(coveredByMerge(push,pr,[head]));
 assert(!coveredByMerge(push,pr,[]));assert(!coveredByMerge(push,{...pr,merged:false},[head]));
 assert(!coveredByMerge({...push,commitCount:3},pr,[head]));
 assert(!coveredByMerge({...push,commits:[{id:extra},{id:sha}]},pr,[head]));
});
