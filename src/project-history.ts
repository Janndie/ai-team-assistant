import {redact} from './repository.ts';

export function historyWindow(text:string,now=new Date()){
 const t=String(text??'').toLowerCase();
 const match=t.match(/(?:за\s+)?(?:последни[еях]|прошедши[еях])\s+(\d{1,3})\s*(час[аов]*|дн(?:я|ей|и)|сут(?:ки|ок)|минут[аыу]?)/u);
 const ask=/(?:истори[яию]|сводк|дай\s+отч[её]т|что\s+(?:было|произошло|сделано|изменилось)|че\s+за|ч[её]\s+(?:было|произошло)|что\s+нового|итог[аи]?\s+смены|активност)/u.test(t);
 let minutes=0;
 if(match){const unit=match[2];minutes=Number(match[1])*(unit.startsWith('час')?60:unit.startsWith('минут')?1:1440);}
 else if(ask&&/(?:за\s+сутки|последние\s+сутки|за\s+день|за\s+24\s+часа)/u.test(t))minutes=1440;
 else if(ask)minutes=1440;
 if(!Number.isFinite(minutes)||minutes<=0)return null;
 minutes=Math.min(minutes,30*1440);
 return {from:new Date(now.getTime()-minutes*60000).toISOString(),to:now.toISOString(),minutes};
}

export async function projectHistory(db:any,event:any,now=new Date()){
 if(event.kind!=='telegram')return null;
 const window=historyWindow(event.text,now);
 if(!window)return null;
 try{
 const rows=await db('team_assistant_jobs?payload->>kind=eq.github&created_at=gte.'+encodeURIComponent(window.from)+'&created_at=lte.'+encodeURIComponent(window.to)+'&select=id,created_at,payload,state,answer&order=created_at.desc,id.desc&limit=101');
 if(!Array.isArray(rows))throw Error('History unavailable');
 const events=rows.slice(0,100).reverse().map((r:any)=>{
 const p=r.payload??{};
 const safe=(v:any,n:number)=>redact(String(v??'')).slice(0,n);
 return {receivedAt:r.created_at,event:safe(p.event,40),action:safe(p.action,40),number:p.number,actor:safe(p.actor,80),title:safe(p.title,180),url:safe(p.url,250),head:safe(p.head,120),sha:safe(p.sha,80),merged:p.merged,conclusion:safe(p.conclusion,40),status:safe(p.status,40),commitCount:p.commitCount,commits:Array.isArray(p.commits)?p.commits.slice(0,5).map((c:any)=>({id:safe(c.id,80),message:safe(c.message,160)})):[],processingState:r.state,notification:r.state==='done'&&typeof r.answer==='string'&&!r.answer.startsWith('__NO_REPLY__')?safe(r.answer,500):undefined};
 });
 return {source:'stored_github_webhooks',window,available:true,truncated:rows.length>100,events,coverage:'Only received and retained important webhook events. Time is receipt time, not necessarily event time. Missing events are not proof of inactivity. Verify against live GitHub when needed.'};
 }catch{return {source:'stored_github_webhooks',window,available:false,events:[],coverage:'Archive query failed. Do not infer inactivity.'};}
}
