import test from 'node:test';
import assert from 'node:assert/strict';
import {telegramEvent} from '../src/core.ts';
import {dialogueContents} from '../src/dialogue.ts';
import {systemPromptFor} from '../src/ai.ts';
import {socialScope,socialPrivate,explicitBoundary,normalizeFacts,socialContext,extractSocialBatch,names,socialTarget,socialTime,publicPrior,publicRecall,privateRecallRequested} from '../src/social-memory.ts';

const now=new Date('2026-12-05T07:30:00Z');
const people=names(['11','22','33'],['11'],['33']);
const scope='-100:42';
test('identity mapping remains separate; scope is explicit',()=>{
 assert.deepEqual(people,{'11':'Владелец','22':'Участник 2','33':'Участник 3'});
 assert.equal(socialScope('-100',42),scope);
 assert.equal(socialScope('other',42),null);
 assert.equal(socialTarget('о чем с Участник 2 говорил?',people),'22');
});
test('passive messages are archived only for permitted participants and scope',()=>{
 const event={message:{chat:{id:-100},message_thread_id:42,from:{id:22},text:'Я люблю шахматы',message_id:7}};
 assert.equal(telegramEvent(event,'-100',42,['11','22','33'],['11'],'bot',true,['33']),null);
 const captured=telegramEvent(event,'-100',42,['11','22','33'],['11'],'bot',true,['33'],true);
 assert.equal(captured?.archiveOnly,true);
 assert.equal(captured?.role,'member');
 assert.equal(telegramEvent(event,'-100',43,['11','22','33'],['11'],'bot',true,['33'],true),null);
 assert.equal(telegramEvent(event,'-100',42,['11'],['11'],'bot',true,['33'],true),null);
});
test('private requests excluded from shared memory',()=>{
 for(const t of ['/remember секретная заметка','/memory','между нами, я люблю чай','не запоминай это','никому не говори'])assert.equal(socialPrivate(t),true);
 assert.equal(socialPrivate('мне нравится шахматы'),false);
});
test('explicit boundaries and revocations normalize to the same topic',()=>{
 const b=explicitBoundary('Не шути над моим весом');
 assert.equal(b?.kind,'boundary');
 assert.equal(b?.topic,'вес');
 assert.equal(explicitBoundary('Можешь снова шутить над моим весом')?.kind,'boundary_clear');
 assert.equal(explicitBoundary('Не шути над его весом'),null);
 assert.equal(explicitBoundary('Если я скажу: не шути над моим весом'),null);
 assert.equal(explicitBoundary('Не можешь шутить над моим весом'),null);
});
test('model facts must quote source and are assigned to authenticated source author',()=>{
 const rows=[{id:'tg:1',actor_id:'22',message:'Мне нравится шахматы',created_at:now.toISOString()},{id:'tg:2',actor_id:'11',message:'Не шути над моим весом',created_at:now.toISOString()}];
 const data={facts:[
 {source_id:'tg:1',actor_id:'11',kind:'preference',topic:'шахматы',statement:'Любит шахматы',evidence:'Мне нравится шахматы'},
 {source_id:'tg:1',kind:'fact',topic:'неверно',statement:'Выдумка',evidence:'этого нет'},
 {source_id:'tg:2',kind:'boundary',topic:'весом',statement:'не шутить',evidence:'Не шути над моим весом'},
 {source_id:'tg:2',kind:'fact',topic:'вес',statement:'Вес 90 кг',evidence:'Не шути над моим весом'},
 {source_id:'tg:99',kind:'fact',topic:'игры',statement:'Любит игры',evidence:'чужое'}]};
 const facts=normalizeFacts(rows,data,scope);
 assert.equal(facts.length,2);
 assert.equal(facts[0].actor_id,'22');
 assert.equal(facts[1].actor_id,'11');
 assert.equal(facts[1].topic,'вес');
 assert.equal(facts[1].kind,'boundary');
});
test('shared query targets member but boundaries include all three',async()=>{
 const calls:any[]=[];
 const db=async(path:string,method?:string,body?:any)=>{
 calls.push({path,body});
 if(path.includes('profile_read'))return [{actor_id:'22',kind:'boundary',topic:'вес',statement:'Не шутить',source_at:now.toISOString()}];
 return [{actor_id:'22',message:'Я люблю шахматы',answer:'Понял',created_at:now.toISOString()},{actor_id:'99',message:'чужое',created_at:now.toISOString()}];
 };
 const event={kind:'telegram',actorId:'11',owner:true,text:'О чем ты с Участник 2 говорил вчера?'};
 const result=await socialContext(db,event,people,scope,now);
 assert.equal(result?.target,'Участник 2');
 assert.equal(result?.history.length,1);
 assert.equal(result?.profiles[0].person,'Участник 2');
 assert.deepEqual(calls[0].body.p_actors,['11','22','33']);
 assert.equal(calls[1].body.p_target,'22');
 assert.equal(calls[1].body.p_scope,scope);
 assert.ok(calls[1].body.p_from);
 const context=JSON.stringify(dialogueContents({...event,socialContext:result},[],'runtime',{},''));
 assert.match(context,/Я люблю шахматы/);
 assert.match(context,/Поведенческие границы/);
 assert.doesNotMatch(context,/чужое/);
 assert.match(systemPromptFor({...event,socialContext:result},'base'),/Не нарушай их при смене собеседника/);
});
test('sticker keeps explicit boundaries but no unrelated recalled history when replying',()=>{
 const event={kind:'telegram',actorId:'11',owner:true,text:'[Стикер]',media:{kind:'sticker'},quotedMessage:{from:'assistant',text:'Текущая шутка'},socialContext:{profiles:[{person:'Участник 2',kind:'boundary',topic:'вес'}],history:[{message:'старая посторонняя тема'}]}};
 const context=JSON.stringify(dialogueContents(event,[],'runtime',{},''));
 assert.match(context,/Текущая шутка/);
 assert.match(context,/границы/);
 assert.match(context,/Участник 2/);
 assert.doesNotMatch(context,/старая посторонняя тема/);
});
test('batch extraction only marks successfully processed public rows',async()=>{
 const old='2026-12-05T06:00:00Z';
 const rows=[{id:'tg:1',actor_id:'22',message:'Мне нравится шахматы',created_at:old}];
 const calls:any[]=[];
 const db=async(path:string,method?:string,body?:any)=>{calls.push({path,body});return path.includes('pending')?rows:null};
 await extractSocialBatch(db,scope,['11','22'],async()=>null,now);
 assert.equal(calls.length,1);
 calls.length=0;
 await extractSocialBatch(db,scope,['11','22'],async()=>({facts:[]}),now);
 assert.equal(calls.length,2);
 assert.equal(calls[1].path,'rpc/team_assistant_social_mark');
});

test('ordinary public context never includes private or legacy notes and answers',()=>{
 const rows=[{payload:{socialScope:scope},answer:'public'},{payload:{socialScope:scope,socialPrivate:true},answer:'private'},{payload:{socialScope:scope,socialAnswerPrivate:true},answer:'hidden'},{payload:{},answer:'legacy'}];
 assert.deepEqual(publicPrior(rows,scope).map(r=>r.answer),['public']);
 assert.deepEqual(publicRecall([{type:'shared_note'},{type:'personal_note'},{type:'own_history'}]),[{type:'shared_note'}]);
 assert.equal(privateRecallRequested('Что ты помнишь обо мне?'),true);
 assert.equal(privateRecallRequested('О чём говорил с Участник 2 вчера?'),false);
});
