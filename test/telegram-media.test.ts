import test from 'node:test';
import assert from 'node:assert/strict';
import {telegramEvent} from '../src/core.ts';
import {telegramMedia,mediaCandidates,downloadMedia,MAX_MEDIA_BYTES} from '../src/telegram-media.ts';
import {dialogueContents} from '../src/dialogue.ts';

const sticker={file_id:'sticker-1',file_unique_id:'unique-1',emoji:'😂',file_size:100};
const photo={file_id:'photo-1',file_unique_id:'photo-unique',file_size:120};
const update=(m:any)=>({message:{chat:{id:-123},message_thread_id:42,from:{id:11},message_id:123,...m}});
const parse=(m:any,enabled=true)=>telegramEvent(update(m),'-123',42,['11','22'],['11'],'bot',enabled);
test('authorized media messages are accepted; chat, thread, actor and switch remain enforced',()=>{
 assert.equal(parse({sticker})?.media.kind,'sticker');
 assert.equal(parse({from:{id:22},sticker})?.role,'member');
 assert.equal(parse({from:{id:99},sticker}),null);
 assert.equal(parse({chat:{id:-999},sticker}),null);
 assert.equal(parse({message_thread_id:43,sticker}),null);
 assert.equal(parse({from:{id:11,is_bot:true},sticker}),null);
 assert.equal(parse({sticker},false),null);
 assert.equal(parse({text:'привет'},false)?.text,'привет');
});
test('photo captions and supported image documents',()=>{
 assert.equal(parse({photo:[photo],caption:'Проверь ошибку'})?.text,'Проверь ошибку');
 assert.equal(parse({photo:[photo,{file_id:'large',file_size:MAX_MEDIA_BYTES+1}]})?.media.fileId,'photo-1');
 assert.equal(parse({document:{...photo,mime_type:'image/png'}})?.media.kind,'image-document');
 assert.equal(parse({document:{...photo,mime_type:'application/pdf'}}),null);
});
test('video and animated stickers have explicit preview fallback',()=>{
 const preview={file_id:'thumb',file_unique_id:'thumb-id'};
 const video=telegramMedia({sticker:{...sticker,is_video:true,thumbnail:preview}});
 assert.deepEqual(mediaCandidates(video).map(x=>x.mode),['full','preview']);
 const animated=telegramMedia({sticker:{...sticker,is_animated:true,thumbnail:preview}});
 assert.equal(mediaCandidates(animated)[0].ref.fileId,'thumb');
 assert.equal(mediaCandidates(animated)[0].mode,'preview');
 assert.deepEqual(mediaCandidates(telegramMedia({sticker:{...sticker,is_animated:true}})),[]);
});
test('quoted image is used only from the permitted chat/thread and actor',()=>{
 const quoted={chat:{id:-123},message_thread_id:42,from:{id:22},photo:[photo],message_id:12};
 assert.equal(parse({text:'что здесь?',reply_to_message:quoted})?.mediaQuoted,true);
 assert.equal(parse({text:'что здесь?',reply_to_message:{...quoted,from:{id:99}}})?.media,undefined);
 assert.equal(parse({text:'что здесь?',reply_to_message:{...quoted,message_thread_id:43}})?.media,undefined);
});
test('download uses Telegram only, checks file content and rejects path traversal',async()=>{
 const calls:string[]=[];
 const jpeg=Buffer.from([255,216,255,0,1]);
 const fetcher=async(input:any,init:any)=>{
 calls.push(String(input));assert.equal(init.redirect,'error');
 if(calls.length===1)return Response.json({ok:true,result:{file_path:'photos/file.jpg',file_size:jpeg.length}});
 return new Response(jpeg);
 };
 const result=await downloadMedia({fileId:'photo-1',size:5},'dummy',fetcher as typeof fetch);
 assert.equal(result.inlineData.mimeType,'image/jpeg');
 assert.deepEqual(Buffer.from(result.inlineData.data,'base64'),jpeg);
 assert.deepEqual(calls,['https://api.telegram.org/botdummy/getFile','https://api.telegram.org/file/botdummy/photos/file.jpg']);
 let n=0;
 await assert.rejects(downloadMedia({fileId:'photo-1'},'dummy',(async()=>{n++;return Response.json({ok:true,result:{file_path:'../bad.jpg'}})}) as typeof fetch));
 assert.equal(n,1);
 await assert.rejects(downloadMedia({fileId:'photo-1',size:MAX_MEDIA_BYTES+1},'dummy',fetcher as typeof fetch));
});
test('stream limit and file magic are checked even when reported size is absent',async()=>{
 for(const bytes of [Buffer.alloc(MAX_MEDIA_BYTES+1),Buffer.from('invalid')]){
 let calls=0;
 const f=async()=>++calls===1?Response.json({ok:true,result:{file_path:'photos/file.jpg'}}):new Response(bytes);
 await assert.rejects(downloadMedia({fileId:'photo-1'},'dummy',f as typeof fetch));
 }
});
test('visual evidence is separate from user text and no file IDs enter model context',()=>{
 const event={...parse({sticker}),mediaRecognition:{mode:'full',description:'Смеющийся кот'}};
 const ctx=JSON.stringify(dialogueContents(event,[],'runtime',{},''));
 assert.match(ctx,/Смеющийся кот/);
 assert.match(ctx,/visualEvidence/);
 assert.doesNotMatch(ctx,/sticker-1|unique-1/);
});
