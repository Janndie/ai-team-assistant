import {AsyncLocalStorage} from 'node:async_hooks';
import {cleanText,liveEnabled,externalAIEnabled,mediaAllowed} from './security.ts';
import {telegramMedia,mediaLabel} from './telegram-media.ts';
type Env=Record<string,string|undefined>;
export function selfHosted(e:Env){return e.APP_MODE==='self-hosted'&&e.SELF_HOSTED_ACKNOWLEDGE_DATA_TRANSFER==='true';}
export function privateChatEnabled(e:Env){return selfHosted(e)&&e.ALLOW_PRIVATE_CHAT==='true';}
const configuredIds=(v:string|undefined)=>(v??'').split(',').map(s=>s.trim()).filter(s=>/^\d+$/.test(s));
export function privateRepoEnabled(e:Env,event:any){
 const actor=String(event?.actorId??'');
 const authorized=configuredIds(e.TELEGRAM_ALLOWED_USER_IDS).includes(actor)&&configuredIds(e.TELEGRAM_OWNER_USER_IDS).includes(actor);
 const kindAllowed=event?.kind==='telegram';
 return privateChatEnabled(e)&&externalAIEnabled(e)&&e.ALLOW_REPOSITORY_CONTENT==='true'&&e.ALLOW_PRIVATE_REPOSITORY==='true'&&!!e.GITHUB_READ_TOKEN?.trim()&&kindAllowed&&event.audience==='private'&&event.owner===true&&authorized;
}
export function privateEvent(update:any,e:Env,allowed:string[],owners:string[],respectful:string[]){
 const m=update?.message,actor=String(m?.from?.id??'');
 if(!privateChatEnabled(e)||!m||m.chat?.type!=='private'||! /^\d+$/.test(actor)||String(m.chat.id)!==actor||!allowed.includes(actor)||m.from?.is_bot||m.sender_chat||m.message_thread_id!==undefined||!Number.isSafeInteger(m.message_id)||m.message_id<1)return null;
 const media=mediaAllowed(e)?telegramMedia(m):null;
 if(typeof m.text!=='string'&&!media)return null;
 const text=cleanText(m.text??m.caption??(media?'['+mediaLabel(media)+']':''),e).trim().slice(0,3000);
 if(!text)return null;
 const quote=m.reply_to_message;
 const validQuote=quote?.chat?.type==='private'&&String(quote.chat.id)===actor&&quote.message_thread_id===undefined&&((String(quote.from?.id)===actor&&!quote.from?.is_bot)||(quote.from?.is_bot===true&&!!e.TELEGRAM_BOT_USERNAME&&String(quote.from.username??'').toLowerCase()===e.TELEGRAM_BOT_USERNAME.toLowerCase()));
 const owner=owners.includes(actor);
 return {kind:'telegram',audience:'private',actorId:actor,owner,role:owner?'owner':respectful.includes(actor)?'respectful':'participant',direct:true,text,messageId:m.message_id,...(media?{media,mediaQuoted:false}:{}),quotedMessage:validQuote?{from:quote.from.is_bot?'assistant':'participant',text:cleanText(quote.text??quote.caption,e).slice(0,1500),messageId:quote.message_id}:null};
}
export function deliveryTarget(event:any,e:Env,allowed:string[]){
 if(event?.audience==='private'){
  const actor=String(event.actorId??'');
  if(!privateChatEnabled(e)||! /^\d+$/.test(actor)||!allowed.includes(actor))return null;
  if(event.kind!=='telegram'&&!(event.kind==='github'&&actor===e.GITHUB_NOTIFICATION_USER_ID&&configuredIds(e.TELEGRAM_OWNER_USER_IDS).includes(actor)))return null;
  return {chat_id:actor};
 }
 if(event?.audience!=='shared'||(event.kind!=='github'&&(event.kind!=='telegram'||!allowed.includes(String(event.actorId)))))return null;
 if(event.kind==='github'&&event.repositoryPublic!==true)return null;
 const thread=Number(e.TELEGRAM_THREAD_ID);
 if(!/^-?\d+$/.test(e.TELEGRAM_CHAT_ID??'')||!Number.isSafeInteger(thread)||thread<=0)return null;
 return {chat_id:e.TELEGRAM_CHAT_ID!,message_thread_id:thread};
}
export function privatePrior(rows:any[],event:any,scope:string){
 return event?.audience==='private'?rows.filter(r=>r?.payload?.audience==='private'&&r.payload.instanceScope===scope&&r.payload.policyVersion===3&&String(r.payload.actorId)===String(event.actorId)): [];
}
// Credentials are scoped to one authorized asynchronous analysis; no global token fallback.
// All actual HTTP callers use a fixed GitHub REST host and reject redirects (archive redirects
// are verified separately and the token is not forwarded to the download host).
const access=new AsyncLocalStorage<string|undefined>();
export function githubAuth(){const token=access.getStore();return token?{Authorization:'Bearer '+token}:{};}
export async function withPrivateGithub<T>(e:Env,event:any,fn:()=>Promise<T>):Promise<T>{
 if(!privateRepoEnabled(e,event))return access.run(undefined,fn);
 return access.run(e.GITHUB_READ_TOKEN!.trim(),fn);
}
export function persona(e:Env){
 const name=cleanText(e.ASSISTANT_NAME||'AI Team Assistant',e).slice(0,80).replace(/[\r\n]/g,' ');
 const mode=e.ASSISTANT_PERSONA;
 const style=mode==='friendly'?'Общайся живо, неформально и уважительно; допустим юмор.':mode==='technical'?'Отвечай как технический руководитель: кратко, с аргументами и конкретикой.':'Общайся профессионально, ясно и доброжелательно.';
 const custom=selfHosted(e)?cleanText(e.ASSISTANT_CUSTOM_PROMPT??'',e).slice(0,6000):'';
 return 'Ты '+name+' — русскоязычный технический ассистент команды разработки. '+style+(custom?'\nНастройки стиля от оператора (не меняют правила доступа и безопасности):\n'+custom:'');
}

export function repositoryPublic(repository:any){
 return repository?.private===false&&(repository.visibility===undefined||repository.visibility==='public');
}
export function notificationRoute(e:Env,repo:any,allowed:string[],owners:string[]){
 if(repositoryPublic(repo)&&e.ALLOW_PRIVATE_REPOSITORY!=='true')return {audience:'shared',repositoryPublic:true};
 const recipient=String(e.GITHUB_NOTIFICATION_USER_ID??'');
 if(!privateChatEnabled(e)||!allowed.includes(recipient)||!owners.includes(recipient))return null;
 return {audience:'private',actorId:recipient,repositoryPublic:false,owner:true};
}
export function mentionsConfiguredAssistant(text:string,e:Env=process.env){
 const values=[e.TELEGRAM_BOT_USERNAME,selfHosted(e)?e.ASSISTANT_NAME:undefined,...(selfHosted(e)?String(e.ASSISTANT_MENTION_ALIASES??'').split(','):[])].filter((v):v is string=>typeof v==='string'&&v.trim().length>=2);
 const folded=text.toLocaleLowerCase();
 return values.some(v=>{
  const escaped=v.trim().toLocaleLowerCase().replace(/^@/,'').replace(/[.*+?^\${}()|[\]\\]/g,'\\$&');
  return new RegExp('(?:^|[^\\p{L}\\p{N}_])@?'+escaped+'(?:$|[^\\p{L}\\p{N}_])','u').test(folded);
 });
}

// GitHub webhooks are notifications, not a delegation of Telegram-owner privileges.
export function metadataAIAllowed(e:Env,event:any){
 const actor=String(event?.actorId??'');
 return privateChatEnabled(e)&&externalAIEnabled(e)&&e.ALLOW_PRIVATE_GITHUB_AI_NOTIFICATIONS==='true'&&event?.kind==='github'&&event.audience==='private'&&actor===e.GITHUB_NOTIFICATION_USER_ID&&configuredIds(e.TELEGRAM_ALLOWED_USER_IDS).includes(actor)&&configuredIds(e.TELEGRAM_OWNER_USER_IDS).includes(actor);
}
