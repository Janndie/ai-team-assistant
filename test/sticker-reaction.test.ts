import test from 'node:test';
import assert from 'node:assert/strict';
import {stickerReaction,dialogueContents} from '../src/dialogue.ts';

const event={kind:'telegram',text:'[Стикер]',media:{kind:'sticker',emoji:'😳'},actorId:'11',owner:true,messageId:8,direct:true,quotedMessage:{from:'assistant',text:'Блядь, охуеть поворот: у нас новая идея.',messageId:7},mediaRecognition:{mode:'full',description:'Удивлённый герой, надпись «Джарвис, че за хуйня»'}};
const history=[{payload:{kind:'telegram',actorId:'11',messageId:1,text:'Старый вопрос про архитектуру'},answer:'Старый PR'},{payload:{kind:'telegram',actorId:'22',messageId:2,text:'Чужой диалог'},answer:'Чужой ответ'}];
const build=(e:any)=>dialogueContents(e,history,'runtime',{target:{number:123}},'GitHub header',[{text:'Другая старая тема'}]);
test('sticker reply prioritizes exact quoted turn and does not inject unrelated memories',()=>{
 assert.equal(stickerReaction(event),true);
 const contents=build(event);
 const data=JSON.parse(contents[0].parts[1].text);
 assert.equal(data.target.text,event.quotedMessage.text);
 assert.equal(data.visualEvidence.description,event.mediaRecognition.description);
 assert.deepEqual(data.recentConversation,[]);
 assert.doesNotMatch(JSON.stringify(contents),/Старый PR|Чужой ответ|Другая старая тема|GitHub header/);
 assert.match(contents[0].parts[0].text,/Не описывай картинку/);
});
test('unquoted sticker uses only own recent conversation',()=>{
 const contents=build({...event,quotedMessage:null});
 const data=JSON.parse(contents[0].parts[1].text);
 assert.equal(data.target,null);
 assert.equal(data.recentConversation.length,1);
 assert.equal(data.recentConversation[0].assistant,'Старый PR');
 assert.doesNotMatch(JSON.stringify(contents),/Чужой ответ/);
});
test('quoted sticker with textual question and photos retain normal analysis mode',()=>{
 for(const e of [{...event,text:'Что на стикере?',mediaQuoted:true},{...event,text:'[Фото или скриншот]',media:{kind:'photo'}},{...event,text:'Что означает этот стикер?'}]){
 assert.equal(stickerReaction(e),false);
 assert.match(JSON.stringify(build(e)),/verifiedGitHub/);
 }
});
test('animated and video stickers are reactions too',()=>{
 for(const [kind,text] of [['animated-sticker','[Анимированный стикер]'],['video-sticker','[Видеостикер]']])assert.equal(stickerReaction({...event,media:{kind},text}),true);
});
