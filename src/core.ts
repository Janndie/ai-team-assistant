import {mentionsConfiguredAssistant} from './self-hosted.ts';
import {acceptedQuote,cleanText} from './security.ts';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {telegramMedia,mediaLabel} from './telegram-media.ts';
export const REPO=process.env.TEAM_GITHUB_REPOSITORY?.trim()||'example/team-project';
export function equal(a:string,b:string){const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y)}
export function githubSignature(raw:Buffer,secret:string,signature:string){return !!secret&&equal('sha256='+createHmac('sha256',secret).update(raw).digest('hex'),signature)}
export const mention=/(?:\b(?:team assistant|assistant)\b|ассистент|@team_assistant_bot)/iu;
export function githubEvent(event:string,b:any){
 if(b.repository?.full_name?.toLowerCase()!==REPO.toLowerCase())return null;
 const p=b.pull_request,i=b.issue,c=b.comment??b.review,action=b.action??'';
 const comment=String(c?.body??'').slice(0,2500),actor=b.sender?.login??'',bot=b.sender?.type==='Bot'||/\[bot\]$/i.test(actor);
 const direct=!bot&&!!c&&((mention.test(comment)||mentionsConfiguredAssistant(comment))||(/(?:бот|bot|ассистент|\bai\b|ии)/i.test(comment)&&/провер|тест|глянь|скажи|объясни/i.test(comment)));
 const ci=b.check_run??b.check_suite;const failure=['failure','timed_out','action_required','startup_failure','error'].includes(ci?.conclusion??b.state);
 const important=direct||(['pull_request_review','pull_request_review_comment','issue_comment'].includes(event)&&!bot&&!!comment)||event==='pull_request'&&['opened','reopened','ready_for_review','synchronize','closed'].includes(action)||event==='issues'&&['opened','reopened','closed','assigned'].includes(action)||['check_run','check_suite','status'].includes(event)&&failure||event==='push'&&b.ref==='refs/heads/main';
 if(!important)return null;
 return {kind:'github',event,action,direct,actor,isPR:!!p||!!i?.pull_request,number:p?.number??i?.number,title:String(p?.title??i?.title??ci?.name??b.ref??event).slice(0,180),url:c?.html_url??p?.html_url??i?.html_url??ci?.html_url??b.compare??'',state:p?.state??i?.state,draft:p?.draft,merged:p?.merged,mergeSha:p?.merge_commit_sha,commitCount:Array.isArray(b.commits)?b.commits.length:0,head:p?.head?.ref??b.ref,base:p?.base?.ref,sha:p?.head?.sha??ci?.head_sha??b.after??b.sha,comment,body:String(p?.body??i?.body??'').slice(0,2000),status:ci?.status??b.state,conclusion:ci?.conclusion,commits:(Array.isArray(b.commits)?b.commits:[]).slice(0,10).map((v:any)=>({id:v.id,message:String(v.message??'').slice(0,200)}))};
}
export function telegramEvent(b:any,chat:string,thread:number,allowed:string[],owners:string[]=[],botUsername='team_assistant_bot',mediaEnabled=true,respectfulIds:string[]=[],capturePassive=false){
 const permitted=[...new Set(allowed)];
 const m=b.message;if(!m||m.sender_chat||String(m.chat?.id)!==chat||Number(m.message_thread_id)!==thread||m.from?.is_bot||!permitted.includes(String(m.from?.id)))return null;
 const ownMedia=mediaEnabled?telegramMedia(m):null;
 const quote=acceptedQuote(m.reply_to_message,chat,thread,permitted,botUsername);
 const quotedMedia=mediaEnabled&&quote&&String(quote.chat?.id)===chat&&Number(quote.message_thread_id)===thread&&!quote.from?.is_bot&&permitted.includes(String(quote.from?.id))?telegramMedia(quote):null;
 const media=ownMedia??(typeof m.text==='string'&&m.text.trim()?quotedMedia:null);
 if(typeof m.text!=='string'&&!media)return null;
 const text=(cleanText(m.text??m.caption??'').trim()||(media?'['+mediaLabel(media)+']':'')).slice(0,3000),reply=quote?.from?.is_bot===true,direct=(mention.test(text)||mentionsConfiguredAssistant(text))||reply||text.toLowerCase().includes('@'+botUsername.toLowerCase());
 if(!text)return null;
 const addressedElsewhere=!direct&&/^(?:коллега|codex|кодекс)(?=\s|[,!:—-])/i.test(text);
 if(addressedElsewhere&&!capturePassive)return null;
 const owner=owners.includes(String(m.from.id));
 const others=permitted.filter(id=>!owners.includes(id)&&!respectfulIds.includes(id));
 const roleOf=(id:string)=>owners.includes(id)?'owner':respectfulIds.includes(id)?'respectful':others.length===1&&owners.length===1&&others[0]===id?'member':'participant';
 const role=roleOf(String(m.from.id));
 const passive=addressedElsewhere||(!direct&&!owner&&role!=='respectful'&&!ownMedia&&!/[?？]|^\/(help|progress|prs|issues|today|scan|memory|remember_shared|remember|forget)\b|^запомни(?:\s|:)|(?:^|\s)(что|почему|как|сколько|где|когда|зачем|провер[а-яё]*|глянь|посмотр[а-яё]*|объясн[а-яё]*|подскаж[а-яё]*|оцени|покажи|расскажи|тест|привет)(?=\s|$|[,.!?])/i.test(text));
 if(passive&&!capturePassive)return null;
 return {kind:'telegram',text,...(passive?{archiveOnly:true}:{}),...(media?{media,mediaQuoted:!ownMedia}:{}),actor:String(m.from.username??m.from.id),actorId:String(m.from.id),owner,role,direct,quotedMessage:quote?{from:reply?'assistant':roleOf(String(quote.from?.id))==='participant'?'other':roleOf(String(quote.from?.id)),text:cleanText(quote.text??quote.caption).slice(0,1500),messageId:quote.message_id}:null,messageId:m.message_id};
}
