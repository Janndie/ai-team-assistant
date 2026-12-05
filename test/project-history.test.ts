import test from 'node:test';
import assert from 'node:assert/strict';
import {historyWindow,projectHistory} from '../src/project-history.ts';
const now=new Date('2026-12-05T06:40:00Z');
test('recognizes quoted 10-hour recap',()=>{
 assert.deepEqual(historyWindow('Хуя ты смену отработал, че за последние 10 часов было в кратце?',now),{from:'2026-12-04T20:40:00.000Z',to:'2026-12-05T06:40:00.000Z',minutes:600});
 assert.equal(historyWindow('Привет',now),null);
});
test('reads only GitHub archive, including suppressed notifications',async()=>{
 let query='';
 const result=await projectHistory(async(q:string)=>{query=q;return [{created_at:now.toISOString(),payload:{kind:'github',event:'pull_request',number:227,title:'P1',merged:true},state:'done',answer:'__NO_REPLY__'}]},{kind:'telegram',text:'что было за последние 10 часов'},now);
 assert.match(query,/payload->>kind=eq.github/);
 assert.equal(result?.available,true);
 assert.equal(result?.events[0].number,227);
 assert.equal(result?.events[0].notification,undefined);
 assert.match(result?.coverage??'',/not proof of inactivity/);
});
test('database failure is not empty history',async()=>{
 const result=await projectHistory(async()=>{throw Error('db')},{kind:'telegram',text:'дай сводку'},now);
 assert.equal(result?.available,false);
});
