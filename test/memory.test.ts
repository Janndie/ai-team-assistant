import test from 'node:test';
import assert from 'node:assert/strict';
import {memoryCommand,eligibleHistory,buildMemoryContext,handleMemoryCommand,recallMemory,indexMemory,summaryBatch} from '../src/memory.ts';
import {dialogueContents} from '../src/dialogue.ts';
import {telegramEvent} from '../src/core.ts';
test('explicit commands distinguish private from shared',()=>{
 assert.deepEqual(memoryCommand('/remember_shared Общее решение'),{kind:'remember_shared',value:'Общее решение'});
 assert.deepEqual(memoryCommand('запомни: личный факт'),{kind:'remember',value:'личный факт'});
 assert.equal(memoryCommand('как запомнить'),null);
});
test('actor isolation and command exclusion',()=>{
 const item={payload:{kind:'telegram',actorId:'11',text:'old'},answer:'answer'};
 assert(eligibleHistory(item,'11'));
 assert(!eligibleHistory(item,'22'));
 assert(!eligibleHistory({...item,payload:{...item.payload,text:'/remember secret'}},'11'));
 const notes=[{scope:'personal',actor_id:'22',content:'private other participant'},{scope:'personal',actor_id:'11',content:'private owner'},{scope:'shared',actor_id:'22',content:'project'}];
 const c=JSON.stringify(buildMemoryContext([],notes,'11'));
 assert.match(c,/private owner/);assert.match(c,/project/);assert.doesNotMatch(c,/private other participant/);
});
test('commands use trusted actor; forget filters by author',async()=>{
 const calls:any[]=[];const db=async(...a:any[])=>{calls.push(a);return [{}]};
 const event={kind:'telegram',actorId:'22',text:'/remember_shared project'};
 assert.match(await handleMemoryCommand(db,event,'tg:2')??'',/общую/);
 assert.equal(calls[0][2].actor_id,'22');assert.equal(calls[0][2].scope,'shared');
 await handleMemoryCommand(db,{...event,text:'/forget tg:2'},'tg:3');
 assert.match(calls[1][0],/actor_id=eq.22/);
});
test('other participant can explicitly save memory; other topic denied',()=>{
 const b={message:{message_id:123,chat:{id:-1},message_thread_id:2,from:{id:22},text:'/remember important'}};
 assert(telegramEvent(b,'-1',2,['11','22'],['11']));
 assert.equal(telegramEvent(b,'-1',3,['11','22'],['11']),null);
});
test('recall is actor scoped and falls back without embeddings',async()=>{
 const calls:any[]=[];const db=async(...a:any[])=>{calls.push(a);return a[0]==='rpc/team_assistant_memory_recall'?[{id:'tg:2',message:'old',answer:'yes'}]:[]};
 const c=await recallMemory(db,{MEMORY_ENABLED:'true',MEMORY_SEMANTIC:'false'},{kind:'telegram',actorId:'11',text:'old question'},[{id:'tg:1'}]);
 assert.equal(c.length,1);assert.equal(calls[1][2].p_actor,'11');assert.deepEqual(calls[1][2].p_exclude,['tg:1']);assert.equal(calls[1][2].p_vector,null);
});
test('memory disabled or unavailable cannot break ordinary conversation',async()=>{
 const db=async()=>{throw Error('offline')};
 assert.deepEqual(await recallMemory(db,{MEMORY_ENABLED:'false'},{kind:'telegram',actorId:'11',text:'hi'},[]),[]);
 assert.deepEqual(await recallMemory(db,{}, {kind:'telegram',actorId:'11',text:'hi'},[]),[]);
 await indexMemory(db,{MEMORY_ENABLED:'true',MEMORY_SEMANTIC:'false'},['11']);
});
test('quoted notification discards old recall; normal reply includes it as data',()=>{
 const e={kind:'telegram',actorId:'11',owner:true,text:'what',messageId:1};
 const m=[{type:'own_history',message:'old content'}];
 assert.match(JSON.stringify(dialogueContents(e,[],'rule',{},'',m)),/old content/);
 assert.doesNotMatch(JSON.stringify(dialogueContents({...e,quotedMessage:{from:'assistant',text:'AI Team Assistant — GitHub'}},[],'rule',{},'',m)),/old content/);
});

test('summary batch only includes one verified actor, unique source IDs and no command messages',()=>{
 const rows=Array.from({length:12},(_,i)=>({id:'tg:'+i,actor_id:'11',message:'message',answer:'answer'}));
 const b=summaryBatch(rows,['11','22']);
 assert.equal(b?.sourceIds.length,12);assert.equal(b?.actor,'11');
 assert.equal(summaryBatch(rows.slice(1),['11']),null);
 assert.equal(summaryBatch(rows.map((x,i)=>i===1?{...x,actor_id:'22'}:x),['11','22']),null);
 assert.equal(summaryBatch(rows.map((x,i)=>i===1?{...x,message:'/remember secret'}:x),['11']),null);
});
