import test from 'node:test';
import assert from 'node:assert/strict';
import {telegramEvent} from '../src/core.ts';
import {speaker,dialogueContents} from '../src/dialogue.ts';
import {systemPromptFor} from '../src/ai.ts';

const parse=(id:number,message:any={},username='random')=>telegramEvent({message:{chat:{id:-123},message_thread_id:42,from:{id,username},message_id:123,text:'привет',...message}},'-123',42,['11','22','33'],['11'],'bot',true,['33']);
test('respectful role uses numeric identity without altering owner and member',()=>{
 assert.equal(parse(11)?.role,'owner');
 assert.equal(parse(22)?.role,'member');
 assert.equal(parse(33)?.role,'respectful');
 assert.equal(parse(99,{},'untrusted_username'),null);
 assert.equal(parse(33,{},'changed_username')?.role,'respectful');
 assert.equal(parse(33,{chat:{id:-1}}),null);
 assert.equal(parse(33,{message_thread_id:43}),null);
 assert.equal(speaker(parse(33)).name,'Участник с особым тоном');
 assert.equal(parse(33,{text:'Я согласна'})?.role,'respectful');
});
test('tone override applies only to the authenticated respectful participant',()=>{
 const base='original';
 assert.equal(systemPromptFor(parse(11),base),base);
 assert.equal(systemPromptFor(parse(22),base),base);
 assert.equal(systemPromptFor({kind:'github',role:'respectful'},base),base);
 const special=systemPromptFor(parse(33),base);
 assert.match(special,/уважительное общение/);
 assert.match(special,/не оскорбляй/);
 assert.match(special,/приоритетнее общих указаний/);
 assert.match(special,/включая стикеры/);
});
test('sticker and text use the same verified role and isolated personal history',()=>{
 const e=parse(33,{text:undefined,sticker:{file_id:'sticker-1',file_unique_id:'s1'}});
 assert.equal(e?.role,'respectful');
 assert.match(systemPromptFor(e,'base'),/Участник с особым тоном/);
 const context=JSON.stringify(dialogueContents(e,[{payload:{kind:'telegram',actorId:'11',messageId:1,text:'личный контекст другого участника'},answer:'чужой ответ'}],'runtime',{},''));
 assert.match(context,/Участник с особым тоном/);
 assert.doesNotMatch(context,/личный контекст другого участника/);
});
test('quote author preserves member identity after third participant is added',()=>{
 const e=parse(33,{reply_to_message:{chat:{id:-123},message_thread_id:42,from:{id:22},text:'тест',message_id:6}});
 assert.equal(e?.quotedMessage?.from,'member');
});
