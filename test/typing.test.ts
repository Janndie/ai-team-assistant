import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {startTelegramTyping} from '../src/typing.ts';
const env={TELEGRAM_BOT_TOKEN:'test-token',TELEGRAM_CHAT_ID:'-123',TELEGRAM_THREAD_ID:'7'};
test('typing targets configured topic immediately and refreshes until stopped',async()=>{
 const calls:any[]=[];
 const fake=async(url:any,options:any)=>{calls.push({url,body:JSON.parse(options.body)});return new Response('{"ok":true}')};
 const stop=startTelegramTyping({kind:'telegram'},env,fake,5);
 try{
  assert.equal(calls.length,1);
  assert.match(calls[0].url,/\/sendChatAction$/);
  assert.deepEqual(calls[0].body,{chat_id:'-123',message_thread_id:7,action:'typing'});
  await delay(35);assert.ok(calls.length>=2);
 }finally{stop()}
 const n=calls.length;await delay(20);assert.equal(calls.length,n);stop();
});
test('GitHub jobs do not emit typing',()=>{
 let called=false;
 const stop=startTelegramTyping({kind:'github'},env,async()=>{called=true;return new Response()});stop();assert.equal(called,false);
});
test('typing failure is silent; stopping aborts an in-flight call',async()=>{
 let signal:AbortSignal|undefined;
 const stop=startTelegramTyping({kind:'telegram'},env,async(_url,options)=>{
  signal=options?.signal as AbortSignal;
  throw Error('unavailable');
 });
 await delay(0);assert.ok(signal);stop();
 const abort=startTelegramTyping({kind:'telegram'},env,async(_url,options)=>{
  signal=options?.signal as AbortSignal;
  return new Promise<Response>((_resolve,reject)=>signal!.addEventListener('abort',()=>reject(Error('aborted')),{once:true}));
 });
 abort();assert.equal(signal!.aborted,true);
});
