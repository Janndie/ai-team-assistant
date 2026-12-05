import {githubAuth} from './self-hosted.ts';
import {REPO} from './core.ts';
import {redact,metadataPathAllowed} from './repository.ts';
type Reader=(path:string)=>Promise<any>;
const api='https://api.github.com/repos/'+REPO;
async function read(path:string){
 const r=await fetch(api+path,{headers:{...githubAuth(),Accept:'application/vnd.github+json','User-Agent':'AI-Team-Assistant','X-GitHub-Api-Version':'2022-11-28'},redirect:'error',signal:AbortSignal.timeout(12000)});
 if(!r.ok)throw Error('GitHub HTTP '+r.status);return r.json();
}
const number=(n:any)=>Number.isSafeInteger(n)&&n>0&&n<1000000;
const sha=(s:any)=>typeof s==='string'&&/^[a-f0-9]{40}$/i.test(s);
const clean=(s:any,max=400)=>redact(String(s??'')).slice(0,max);
function pr(p:any){if(!number(p?.number)||!['open','closed'].includes(p.state))throw Error('Invalid PR response');return {number:p.number,title:clean(p.title),state:p.state,merged:typeof p.merged==='boolean'?p.merged:null,draft:p.draft===true,base:clean(p.base?.ref,160),head:clean(p.head?.ref,160),headSha:sha(p.head?.sha)?p.head.sha:null,changedFiles:Number.isSafeInteger(p.changed_files)?p.changed_files:null,url:'https://github.com/'+REPO+'/pull/'+p.number}}
async function files(n:number,get:Reader,patches=false){
 const items:any[]=[];let complete=false,filtered=false;
 for(let page=1;page<=3;page++){
 const rows=await get('/pulls/'+n+'/files?per_page=100&page='+page);if(!Array.isArray(rows))throw Error('Invalid file list');
 for(const f of rows){
  if(!metadataPathAllowed(f.filename)){filtered=true;continue;}
  const previous=metadataPathAllowed(f.previous_filename)?f.previous_filename:null;
  if(f.previous_filename!==undefined&&f.previous_filename!==null&&!previous)filtered=true;
  items.push({path:f.filename,previous,status:clean(f.status,40)});
 }
 if(rows.length<100){complete=true;break;}
 }
 return {items,complete:complete&&!filtered,filtered};
}
export async function collectEvidence(event:any,get:Reader=read){
 const errors:string[]=[],trace:any[]=[];const call:Reader=async path=>{try{const v=await get(path);trace.push({path,ok:true});return v}catch(e){const message=e instanceof Error&&/^GitHub HTTP \d{3}$/.test(e.message)?e.message:'GitHub read failed';trace.push({path,ok:false,error:message});throw Error(message)}};
 const attempt=async<T>(name:string,f:()=>Promise<T>):Promise<T|null>=>{try{return await f()}catch(e){errors.push(name+': '+(e instanceof Error?e.message:'failed'));return null}};
 const text=String(event.text??'');const match=text.match(/(?:\bPR\s*#?\s*|(?:пул[- ]?реквест|pull request)\s*#?\s*|\/pull\/|#)(\d{1,6})/i);
 const target=event.kind==='github'&&(event.isPR===true||/^pull_request/.test(event.event))&&number(event.number)?event.number:event.kind==='telegram'&&match?Number(match[1]):null;
 const overlapWanted=event.kind==='telegram'&&/конфликт|пересечен|дублирован/i.test(text);
 const listWanted=event.kind==='telegram'&&(/\/prs\b|(?:открыт|список|актуальн|сколько).{0,35}(?:\bPR\b|пул[- ]?реквест)/i.test(text)||overlapWanted);
 const result:any={target:null,files:null,ci:null,openPRs:null,overlaps:null,issue:null,errors,trace};
 if(number(target)){
 result.target=await attempt('PR metadata',async()=>pr(await call('/pulls/'+target)));
 if(result.target){
 const wantsPatch=/анализ|код|diff|ревью|review|проверь|изменен/i.test(text+' '+String(event.comment??''))||event.event==='pull_request';
 const [f,ci]=await Promise.all([attempt('PR files',()=>files(target,call,wantsPatch)),result.target.headSha?attempt('CI',async()=>{const h=result.target.headSha;const a=await attempt('Actions',async()=>{const v=await call('/actions/runs?head_sha='+h+'&per_page=30');if(!Array.isArray(v?.workflow_runs))throw Error('Invalid Actions response');return v});const runs=a?.workflow_runs.map((v:any)=>({id:Number.isSafeInteger(v.id)&&v.id>0?v.id:null,name:clean(v.name),status:v.status,conclusion:v.conclusion,url:v.html_url,jobs:null as any}));const failed=(runs??[]).filter((v:any)=>v.id&&['failure','timed_out','action_required','startup_failure','cancelled'].includes(v.conclusion)).slice(0,3);await Promise.all(failed.map(async(v:any)=>{v.jobs=await attempt('Actions job details (CI result unchanged)',async()=>{const j=await call('/actions/runs/'+v.id+'/jobs?per_page=30');if(!Array.isArray(j?.jobs))throw Error('Invalid Actions jobs response');return {total:j.total_count,runs:j.jobs.map((x:any)=>({name:clean(x.name),status:x.status,conclusion:x.conclusion}))}})}));return {sha:h,actions:a?{total:a.total_count,runs}:null}}):null]);
 result.files=f;result.ci=ci;
 }
 }else if(event.kind==='github'&&number(event.number)&&['issues','issue_comment'].includes(event.event)){
 result.issue=await attempt('Issue',async()=>{const i=await call('/issues/'+event.number);return {number:i.number,title:clean(i.title),state:i.state,url:i.html_url}});
 }
 if(listWanted||(result.target?.state==='open')){
 const open=await attempt('Open PRs',async()=>{const v=await call('/pulls?state=open&per_page=30&page=1');if(!Array.isArray(v))throw Error('Invalid PR list');return {items:v.map(pr),complete:v.length<30}});
 result.openPRs=open;
 if(open&&(overlapWanted||result.target?.state==='open')){
 const candidates=open.items.filter((v:any)=>v.number!==target).slice(0,5);
 const maps=await Promise.all(candidates.map(async(v:any)=>({number:v.number,files:await attempt('PR '+v.number+' files',()=>files(v.number,call))})));
 if(result.target?.state==='open')maps.unshift({number:target,files:result.files});
 const pairs:any[]=[];for(let i=0;i<maps.length;i++)for(let j=i+1;j<maps.length;j++){const a=maps[i],b=maps[j];if(!a.files||!b.files)continue;const paths=new Set(a.files.items.flatMap((f:any)=>[f.path,...(f.previous?[f.previous]:[])]));const common=[...new Set<string>(b.files.items.flatMap((f:any)=>[f.path,...(f.previous?[f.previous]:[])]).filter((p:string)=>paths.has(p)))];if(common.length)pairs.push({a:a.number,b:b.number,count:common.length,paths:common.slice(0,12)});}
 result.overlaps={checked:maps.filter(m=>m.files).map(m=>m.number),complete:open.complete&&candidates.length===open.items.filter((v:any)=>v.number!==target).length&&maps.every(m=>m.files?.complete),pairs,note:'Общие пути означают риск пересечения, не доказанный merge conflict.'};
 }
 }
 return result;
}
export function evidenceHeader(e:any){
 const lines:string[]=[];
 if(e.target){const p=e.target;const status=p.merged===true?'влит':p.merged===false?(p.state==='closed'?'закрыт без merge':p.draft?'открыт (draft)':'открыт'):'статус merge не подтверждён';lines.push('**Проверено GitHub:** PR #'+p.number+' — '+status+'.'+(p.changedFiles!==null?' Изменено файлов: '+p.changedFiles+'.':''));if(e.files?.items.length)lines.push('Примеры файлов: '+e.files.items.slice(0,3).map((x:any)=>x.path).join(', ')+'.');if(e.files&&!e.files.complete)lines.push(e.files.filtered?'Список файлов ограничен политикой доступа и/или пагинацией.':'Список файлов ограничен первыми 300.');if(e.ci){const a=e.ci.actions?.runs;lines.push('CI по HEAD: '+(a?.length?a.slice(0,5).map((x:any)=>x.name+': '+(x.conclusion??x.status)).join('; '):e.ci.actions?'запуски Actions не найдены':'статус неизвестен — Actions API недоступен')+'.');for(const run of a??[]){const failedJobs=run.jobs?.runs.filter((j:any)=>['failure','timed_out','action_required','startup_failure','cancelled'].includes(j.conclusion));if(failedJobs?.length)lines.push('Проблемные задания '+run.name+': '+failedJobs.slice(0,5).map((j:any)=>j.name+': '+j.conclusion).join('; ')+'.');}}}
 else if(e.errors.some((x:string)=>x.startsWith('PR metadata')))lines.push('**PR не проверен:** GitHub API недоступен; статус merge неизвестен.');
 if(e.openPRs)lines.push('Открытые PR: '+(e.openPRs.items.map((p:any)=>'#'+p.number).join(', ')||'нет')+(e.openPRs.complete?'': ' (первая страница)')+'.');
 if(e.overlaps)lines.push('Пересечения файлов: '+(e.overlaps.pairs.map((p:any)=>'#'+p.a+'/#'+p.b+' ('+p.count+')').join(', ')||'не обнаружены в проверенной выборке')+(e.overlaps.complete?'': ' (неполное покрытие)')+'.');
 return lines.join('\n');
}
export function telegramHtml(text:string){
 const esc=(s:string)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
 // Only locally generated tags are allowed; never pass arbitrary HTML from model or repo.
 const raw=text.slice(0,3900).replace(/[\uD800-\uDBFF]$/,'');let out='',last=0;
 const re=/\x60([^\x60\n]+)\x60|\*\*([^*\n]+)\*\*/g;
 for(const m of raw.matchAll(re)){const i=m.index!;out+=esc(raw.slice(last,i))+(m[1]!==undefined?'<code>'+esc(m[1])+'</code>':'<b>'+esc(m[2])+'</b>');last=i+m[0].length;}
 return out+esc(raw.slice(last));
}
