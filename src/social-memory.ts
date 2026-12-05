import {redact} from './repository.ts';
import {memoryCommand} from './memory.ts';
type Db=(path:string,method?:string,body?:any,prefer?:string)=>Promise<any>;
type Extractor=(rows:any[])=>Promise<any>;
const clean=(v:any,n:number)=>redact(String(v??'')).slice(0,n).trim();
const actor=(v:any)=>typeof v==='string'&&/^\d+$/.test(v);
export function socialPrivate(text:string){
 return !!memoryCommand(text)||/^\s*\/(?:private|social_forget)\b|(?:между нами|не рассказывай|не пересказывай|никому не говори|только для тебя|не сохраняй|не запоминай)/iu.test(text)||clean(text,3000).includes('[REDACTED]');
}
export function socialScope(chat:string,thread:number){return /^\-?\d+$/.test(chat)&&Number.isSafeInteger(thread)&&thread>0?chat+':'+thread:null}
export function names(allowed:string[],owners:string[],respectful:string[]){
 let configured:Record<string,string>={};try{const v=JSON.parse(process.env.TELEGRAM_PARTICIPANT_NAMES_JSON||'{}');if(v&&typeof v==='object'&&!Array.isArray(v))configured=v}catch{}
 return Object.fromEntries(allowed.map((id,index)=>[id,typeof configured[id]==='string'&&configured[id].trim()?configured[id].trim().slice(0,80):owners.includes(id)?'Владелец':'Участник '+(index+1)]));
}
export function socialTarget(text:string,people:Record<string,string>){
 const q=text.toLocaleLowerCase();const found=Object.entries(people).filter(([,name])=>name.trim()&&q.includes(name.toLocaleLowerCase()));
 return found.length===1?found[0][0]:null;
}
export function socialTime(text:string,now:Date){
 const s=text.toLowerCase(),m=s.match(/(?:за\s+)?последни[еях]\s+(\d{1,3})\s*(час[аов]*|дн(?:я|ей|и)|сут(?:ки|ок)|минут[аыу]?)/u);
 if(m){const minutes=Number(m[1])*(m[2].startsWith('час')?60:m[2].startsWith('минут')?1:1440);return {from:new Date(now.getTime()-Math.min(43200,Math.max(1,minutes))*60000).toISOString(),before:now.toISOString()}}
 // Calendar-day questions use the configured conversation time zone, not model guesses.
 const tz=process.env.SOCIAL_TIME_ZONE||'UTC';
 try{
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(now);
 const v=Object.fromEntries(parts.map(p=>[p.type,p.value]));
 const midnight=now.getTime()-((+v.hour*60+ +v.minute)*60+ +v.second)*1000-now.getMilliseconds();
 if(/позавчера/u.test(s))return {from:new Date(midnight-172800000).toISOString(),before:new Date(midnight-86400000).toISOString()};
 if(/вчера/u.test(s))return {from:new Date(midnight-86400000).toISOString(),before:new Date(midnight).toISOString()};
 if(/сегодня/u.test(s))return {from:new Date(midnight).toISOString(),before:now.toISOString()};
 }catch{/* fall through */}
 return {from:null,before:now.toISOString()};
}
export function explicitBoundary(text:string){
 if(socialPrivate(text))return null;
 const clear=text.match(/^\s*(?:(?:ассистент|assistant),?\s+)?(?:(?:да|теперь),?\s+)?(?:можешь|можно|разрешаю)\s+(?:снова\s+)?(?:шутить|подкалывать|прикалываться|стебаться)\s+(?:над|про|о|об|по поводу)\s+([^.!?\n]{1,100})/iu);
 const match=clear??text.match(/^\s*(?:(?:ассистент|assistant),?\s+)?(?:больше\s+)?(?:не\s+(?:шути|прикалывайся|подкалывай|издевайся|стеби|стебись|обзывай|говори|упоминай)|пожалуйста,\s*не\s+(?:шути|прикалывайся|подкалывай|говори|упоминай))\s+(?:(?:больше|пожалуйста)\s+)?(?:над|про|о|об|по поводу)\s+([^.!?\n]{1,100})/iu);
 if(!match||!/(?:мо[еёийяю]|меня|мне|мной|мною|мои[мх]|моег[о]|моим|моей|моём)/iu.test(match[1]))return null;
 let topic=clean(match[1].replace(/^(?:моим|моей|моём|моем|мою|мой|мои|моего|моих|моё|мое)\s+/iu,''),80).toLowerCase();
 topic=topic.replace(/[,;]\s*(?:пожалуйста|ладно|окей|ок)\s*$/iu,'').trim();
 if(/^(?:вес(?:а|у|е|ом)?|внешност[ьи]|тел[оа])$/u.test(topic))topic=topic.startsWith('вес')?'вес':topic;
 if(!topic||topic.includes('[REDACTED]'))return null;
 return clear?{kind:'boundary_clear',topic,statement:'Участник явно снял ограничение: '+topic}:{kind:'boundary',topic,statement:'Не шутить и не грубить по поводу: '+topic};
}
export function normalizeFacts(rows:any[],result:any,scope:string){
 const byId=new Map(rows.map(r=>[r.id,r]));
 const out:any[]=[];
 for(const item of Array.isArray(result?.facts)?result.facts.slice(0,40):[]){
 const row:any=byId.get(item?.source_id);
 if(!row||!actor(row.actor_id)||socialPrivate(row.message)||!['fact','preference','agreement','boundary','boundary_clear'].includes(item.kind))continue;
 const evidence=String(item.evidence??'').trim();
 if(evidence.length<4||!row.message.includes(evidence))continue;
 let topic=clean(item.topic,80).toLowerCase(),statement=clean(item.statement,500);
 if(!topic||!statement||topic.includes('[REDACTED]')||statement.includes('[REDACTED]'))continue;
 if(/^вес(?:а|у|е|ом)?$/u.test(topic))topic='вес';
 // Only non-sensitive everyday facts. Boundaries record the topic, never a sensitive value.
 if(item.kind==='boundary'||item.kind==='boundary_clear'){
 if(item.kind==='boundary_clear'&&(!/(?:разрешаю|снимаю|отменяю|больше не против|(?:можно|можешь)\s+(?:снова\s+)?(?:шутить|подкалывать|прикалываться))/iu.test(evidence)||/можно\s+не/iu.test(evidence)))continue;
 if(item.kind==='boundary'&&!/(?:не |хватит|перестань|прекрати|не надо|не нужно)/iu.test(evidence))continue;
 statement=item.kind==='boundary'?'Уважать границу участника: '+topic:'Участник явно снял ограничение: '+topic;
 }else if(/(?:парол|токен|секрет|ключ api|диагноз|болезн|здоровь|лекарств|вес|религи|политическ|сексуаль|адрес|телефон|паспорт|банковск|зарплат|доход|интим|беремен|судимост)/iu.test(topic+' '+statement))continue;
 out.push({source_id:row.id,scope,actor_id:row.actor_id,kind:item.kind,topic,statement,source_at:row.created_at});
 }
 return out;
}
export async function saveBoundary(db:Db,event:any,id:string,date:string,scope:string){
 if(!actor(event.actorId)||event.socialPrivate)return;
 const b=explicitBoundary(event.text);
 if(b)await db('team_assistant_social_profiles?on_conflict=source_id,kind,topic','POST',{...b,source_id:id,scope,actor_id:event.actorId,source_at:date},'resolution=ignore-duplicates,return=minimal');
}
export async function socialContext(db:Db,event:any,people:Record<string,string>,scope:string,now:Date){
 if(event.kind!=='telegram'||!actor(event.actorId)||!people[event.actorId])return null;
 const actors=Object.keys(people),q=clean(event.text,1500),target=socialTarget(q,people),time=socialTime(q,now);
 const profiles=await db('rpc/team_assistant_social_profile_read','POST',{p_scope:scope,p_actors:actors,p_query:q}).catch(()=>null);
 let history:any[]=[],available=true;
 if(!event.socialPrivate){
 try{
 const rows=await db('rpc/team_assistant_social_recall','POST',{p_scope:scope,p_actors:actors,p_query:q,p_from:time.from,p_before:time.before,p_target:target});
 if(!Array.isArray(rows))throw Error('invalid history');
 const detailed=!!target||!!time.from||/помнишь|истори[яию]|о ч[её]м|что (?:говорил|обсуждал|рассказывал|просил|сказал|писал)|вспомни|разговор|переписк/iu.test(q);
 history=rows.filter(r=>people[r.actor_id]).slice(0,detailed?24:8).map(r=>({person:people[r.actor_id],at:r.created_at,message:clean(r.message,850),answer:r.answer?clean(r.answer,850):null}));
 }catch{available=false}
 }
 return {available,profilesAvailable:Array.isArray(profiles),target:target?people[target]:null,window:time,profiles:(Array.isArray(profiles)?profiles:[]).filter(r=>people[r.actor_id]).map(r=>({person:people[r.actor_id],kind:r.kind,topic:clean(r.topic,80),statement:clean(r.statement,500),at:r.source_at})),history,coverage:'Только полученные сообщения разрешённой общей темы, записанные с подтверждённой областью. Выборка ограничена 24 обменами. Отсутствие результата не означает, что разговора не было. Личные заметки и закрытые сообщения не входят.'};
}
export async function extractSocialBatch(db:Db,scope:string,actors:string[],extract:Extractor,now=new Date()){
 const rows=await db('rpc/team_assistant_social_pending','POST',{p_scope:scope,p_actors:actors});
 if(!Array.isArray(rows)||!rows.length)return;
 const candidates=rows.filter(r=>actor(r.actor_id)&&typeof r.message==='string'&&!socialPrivate(r.message)&&r.message.length>=8&&!/^\[.*\]$/u.test(r.message));
 if(candidates.length&&rows.length<5&&now.getTime()-new Date(rows[0].created_at).getTime()<15*60000)return;
 if(candidates.length){
 const result=await extract(candidates.map(r=>({source_id:r.id,message:clean(r.message,1800)})));
 if(!result||!Array.isArray(result.facts))return;
 const facts=normalizeFacts(candidates,result,scope);
 if(facts.length)await db('team_assistant_social_profiles?on_conflict=source_id,kind,topic','POST',facts,'resolution=ignore-duplicates,return=minimal');
 }
 for(const row of rows)if(actor(row.actor_id))await db('rpc/team_assistant_social_mark','POST',{p_id:row.id,p_scope:scope,p_actor:row.actor_id});
}


// Private and pre-scope history stays available for explicit personal recall, not ordinary shared turns.
export function privateRecallRequested(text:string){
 return socialPrivate(text)||/(?:личн[а-яё]*\s+(?:памят|замет|воспомин)|(?:что|чего)\s+(?:ты\s+)?(?:помнишь|запомнил)\s+(?:обо мне|про меня|о мне)|(?:о ч[её]м|что)\s+мы\s+с тобой\s+(?:говорили|обсуждали)|вспомни\s+(?:наш|мой|мою)\s+(?:личн[а-яё]*\s+)?(?:разговор|переписк|истори))/iu.test(text);
}
export function publicPrior(rows:any[],scope:string){
 return rows.filter(r=>r.payload?.socialScope===scope&&r.payload?.socialPrivate!==true&&r.payload?.socialAnswerPrivate!==true);
}
export function publicRecall(rows:any[]){
 return rows.filter(r=>r.type==='shared_note');
}
