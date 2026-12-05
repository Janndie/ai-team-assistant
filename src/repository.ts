import {githubAuth} from './self-hosted.ts';
import {cleanText} from './security.ts';
import {REPO} from './core.ts';
import {routes} from './spec.ts';
import {scanArchive} from './archive.ts';
const base='https://api.github.com/repos/'+REPO;
const MAX_TEXT=300000;
// Private raw source requires a second explicit opt-in and an allowlist of directories/files.
export function sourcePathAllowed(path:string,env:Record<string,string|undefined>=process.env,privateRead=!!githubAuth().Authorization){
 if(!textPath(path)||cleanText(path)!==path||/(^|\/)(?:config|configs|fixtures|backups?|dumps?|data|logs?|private|\.github)(\/|$)|(^|\/)(?:secrets?|credentials?|tokens?|passwords?)(?:[._-][^/]*)?(\/|$)|\.(?:csv|ini|cfg|toml|json|ya?ml)$/i.test(path))return false;
 if(!privateRead)return true;
 if(env.ALLOW_PRIVATE_SOURCE_TO_AI!=='true')return false;
 const prefixes=String(env.REPOSITORY_AI_PATH_PREFIXES??'').split(',').map(p=>p.trim().replace(/\/$/,'')).filter(p=>safePath(p));
 return prefixes.some(p=>path===p||path.startsWith(p+'/'));
}
// File metadata and raw content must obey the same private path policy.
export function metadataPathAllowed(path:unknown,env:Record<string,string|undefined>=process.env,privateRead=!!githubAuth().Authorization):path is string{
 return typeof path==='string'&&safePath(path)&&cleanText(path,env)===path&&(!privateRead||sourcePathAllowed(path,env,true));
}
export function visibleFileMetadata(v:any,env:Record<string,string|undefined>=process.env,privateRead=!!githubAuth().Authorization){
 if(!v||typeof v!=='object'||!privateRead)return v;
 // Drop an entire out-of-scope file/review row. Never expose a forbidden rename origin or URL.
 for(const k of ['filename','path'])if(v[k]!==undefined&&!metadataPathAllowed(v[k],env,true))return null;
 const out={...v};
 if(out.previous_filename!==undefined&&!metadataPathAllowed(out.previous_filename,env,true))delete out.previous_filename;
 if(v.filename!==undefined||v.path!==undefined||v.previous_filename!==undefined)delete out.html_url;
 return out;
}
export function sourceText(raw:string){const cleaned=redact(raw);if(cleaned.includes('[REDACTED]'))throw Error('Potential secret: source withheld');return cleaned;}
export const safePath=(p:string)=>typeof p==='string'&&p.length>0&&p.length<=500&&!p.startsWith('/')&&!p.includes('\\')&&!/[\x00-\x1f]/.test(p)&&p.split('/').every(s=>s&&s!=='.'&&s!=='..')&&!/(^|\/)(?:\.env[^/]*|\.git|secrets?|credentials?|id_rsa|id_ed25519|[^/]+\.(?:pem|key|p12|pfx|jks|keystore))(\/|$)/i.test(p);
export const textPath=(p:string)=>safePath(p)&&(/(?:^|\/)(README|LICENSE|AGENTS|Dockerfile|Makefile)(?:\.[^/]+)?$/i.test(p)||/\.(cs|md|txt|json|asmdef|asmref|unity|prefab|asset|meta|mat|anim|controller|overridecontroller|shader|hlsl|cginc|uxml|uss|xml|ya?ml|toml|ini|cfg|ts|tsx|js|jsx|py|sh|ps1|bat|sql|csv|csproj|sln|gitignore|gitmodules|gitattributes)$/i.test(p));
export const validRef=(s:string)=>typeof s==='string'&&s.length<=160&&/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(s)&&!s.includes('..')&&!s.includes('//')&&!s.endsWith('/');
const encPath=(p:string)=>p.split('/').map(encodeURIComponent).join('/');
export function redact(s:string){return cleanText(s)}
export function toolPath(name:string,args:any){const path=routes[name];if(!path)throw Error('Unknown tool');return path.replace(/\{(\w+)\}/g,(_,key)=>{const v=args?.[key]??(key==='page'?1:undefined);if(!Number.isSafeInteger(v)||v<1||v>1000000)throw Error('Invalid numeric argument');return String(v)})}
async function get(path:string,accept='application/vnd.github+json',search=false){
 const r=await fetch((search?'https://api.github.com':base)+path,{headers:{...githubAuth(),Accept:accept,'User-Agent':'AI-Team-Assistant','X-GitHub-Api-Version':'2022-11-28'},redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error('GitHub HTTP '+r.status);
 return r;
}
async function limitedText(r:Response,max=MAX_TEXT){if(!r.body)return '';const reader=r.body.getReader();let n=0;const chunks:Uint8Array[]=[];try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>max)throw Error('Text exceeds size limit');chunks.push(value)}}finally{await reader.cancel().catch(()=>{})}return Buffer.concat(chunks).toString('utf8')}
async function resolve(ref='main'){if(!validRef(ref))throw Error('Invalid ref');const r=await (await get('/commits/'+encodeURIComponent(ref))).json();if(!/^[a-f0-9]{40}$/.test(r.sha)||!/^[a-f0-9]{40}$/.test(r.commit?.tree?.sha))throw Error('Invalid commit metadata');return {sha:r.sha,tree:r.commit.tree.sha}}
type Entry={path:string,type:string,sha:string,mode?:string,size?:number};
export const regularBlob=(v:Entry)=>v.type==='blob'&&['100644','100755'].includes(v.mode??'')&&/^[a-f0-9]{40}$/.test(v.sha);
type Snapshot={sha:string,entries:Entry[],truncated:boolean};
const cache=new Map<string,Snapshot>();
async function snapshot(ref='main',prefix=''):Promise<Snapshot>{
 if(prefix&&!safePath(prefix))throw Error('Invalid prefix');
 const c=await resolve(ref),key=(githubAuth().Authorization?'private:':'public:')+c.sha+':'+prefix;
 const old=cache.get(key);if(old)return old;
 let tree=c.tree;
 if(prefix){const folder=await (await get('/contents/'+encPath(prefix)+'?ref='+c.sha)).json();
 if(!Array.isArray(folder))throw Error('Prefix must be a directory');
 // Resolve subtree without relying on the Contents API directory cap.
 let walk=c.tree;for(const segment of prefix.split('/')){const t=await (await get('/git/trees/'+walk)).json();if(t.truncated)throw Error('Directory listing truncated');const item=t.tree.find((v:Entry)=>v.type==='tree'&&v.path===segment);if(!item)throw Error('Directory not found');walk=item.sha}tree=walk;}
 const t=await (await get('/git/trees/'+tree+'?recursive=1')).json();
 const entries=(t.tree??[]).map((v:Entry)=>({...v,path:prefix?prefix+'/'+v.path:v.path})).filter((v:Entry)=>safePath(v.path)).sort((a:Entry,b:Entry)=>a.path.localeCompare(b.path));
 const result={sha:c.sha,entries,truncated:!!t.truncated};if(cache.size>=8)cache.delete(cache.keys().next().value!);cache.set(key,result);return result;
}
export function visibleTreeEntries(entries:Entry[],env:Record<string,string|undefined>=process.env,privateRead=!!githubAuth().Authorization){
 if(!privateRead)return entries;
 const allowedFiles=entries.filter(v=>regularBlob(v)&&sourcePathAllowed(v.path,env,true)).map(v=>v.path);
 const allowedDirs=new Set<string>();
 for(const path of allowedFiles){const parts=path.split('/');for(let i=1;i<parts.length;i++)allowedDirs.add(parts.slice(0,i).join('/'));}
 return entries.filter(v=>regularBlob(v)?sourcePathAllowed(v.path,env,true):v.type==='tree'&&allowedDirs.has(v.path));
}
const page=(v:any)=>Number.isSafeInteger(v)&&v>=1&&v<=100000?v:1;
async function file(ref:string,path:string,start=1,lines=150){
 if(!sourcePathAllowed(path)||!validRef(ref))throw Error('Path/ref forbidden');
 const snap=await snapshot(ref);const {sha}=snap;
 const entry=snap.entries.find(v=>v.path===path);if(!entry||!regularBlob(entry))throw Error('Not a verified regular Git blob');
 const r=await get('/git/blobs/'+entry.sha,'application/vnd.github.raw+json');
 const raw=sourceText(await limitedText(r));if(raw.includes('\0'))throw Error('Binary file');
 const all=raw.split(/\r?\n/),from=Math.max(1,Math.min(1000000,Math.trunc(start)||1)),len=Math.min(300,Math.max(1,Math.trunc(lines)||150));
 return {sha,path,url:'https://github.com/'+REPO+'/blob/'+sha+'/'+encPath(path)+'#L'+from,totalLines:all.length,start:from,end:Math.min(all.length,from+len-1),text:redact(all.slice(from-1,from+len-1).map((v,i)=>(from+i)+': '+v).join('\n')).slice(0,16000)};
}
export const declarations=[
 ...Object.entries(routes).map(([name,path])=>({name,description:'Read-only GitHub '+name+'. Lists may be paginated; response can be truncated. Raw PR diff is unavailable; use scoped repo_read.',parameters:{type:'OBJECT',properties:Object.fromEntries([...path.matchAll(/\{(\w+)\}/g)].map(m=>[m[1],{type:'INTEGER'}])),required:[...path.matchAll(/\{(\w+)\}/g)].map(m=>m[1]).filter(k=>k!=='page')}})),
 ...[
 {name:'repo_tree',description:'List/search full recursive Git tree at ref or directory prefix. Query matches path, page of 100; if truncated narrow prefix. No binary reads.',props:{ref:'STRING',prefix:'STRING',query:'STRING',page:'INTEGER'},required:[]},
 {name:'repo_read',description:'Read allowed text file by branch or immutable SHA with line numbers; max 300 lines. Prefer SHA returned by tree.',props:{ref:'STRING',path:'STRING',start:'INTEGER',lines:'INTEGER'},required:['path']},
 {name:'repo_code_search',description:'GitHub indexed code search on default branch only; may be incomplete. Query is literal words, optional page.',props:{query:'STRING',page:'INTEGER'},required:['query']},
 {name:'repo_full_scan',description:'On explicit deep repository-wide search: stream the GitHub archive for one immutable commit and search literal text across eligible files. Slow and bandwidth-heavy; use only when indexed or targeted search is insufficient. Reports coverage and exclusions.',props:{ref:'STRING',prefix:'STRING',query:'STRING'},required:['query']},
 {name:'repo_scan',description:'Sequential literal content search across allowed text files in recursive tree, including non-indexed files; batches of 8 files, page starts at 1; report coverage/skips. Use same SHA, prefix and query for subsequent pages.',props:{ref:'STRING',prefix:'STRING',query:'STRING',page:'INTEGER'},required:['query']}
 ].map(x=>({name:x.name,description:x.description,parameters:{type:'OBJECT',properties:Object.fromEntries(Object.entries(x.props).map(([k,type])=>[k,{type}])),required:x.required}}))
];
const compact=(v:any)=>{const keys=['id','number','title','body','state','draft','merged','merged_at','closed_at','created_at','updated_at','submitted_at','user','head','base','html_url','changed_files','additions','deletions','filename','status','changes','previous_filename','sha','commit','author','name','protected','labels','assignees','milestone','pull_request','comments','conclusion','head_branch','head_sha','event','run_attempt','path','line','original_line','commit_id','in_reply_to_id'];if(!v||typeof v!=='object')return v;const privateRead=!!githubAuth().Authorization; if(privateRead){const scalar=['id','number','title','state','draft','merged','merged_at','closed_at','created_at','updated_at','submitted_at','html_url','changed_files','additions','deletions','filename','status','changes','previous_filename','sha','name','protected','conclusion','head_branch','head_sha','event','run_attempt','path','line','original_line','commit_id','in_reply_to_id'];return Object.fromEntries(scalar.filter(k=>v[k]!==undefined&&(v[k]===null||['number','boolean','string'].includes(typeof v[k]))).map(k=>[k,v[k]]));}return Object.fromEntries(keys.filter(k=>v[k]!==undefined).map(k=>[k,v[k]]))};
export async function getTool(name:string,a:any={}){
 if(name==='repo_tree'){const s=await snapshot(a.ref??'main',a.prefix??''),q=String(a.query??'').toLowerCase().slice(0,180),p=page(a.page);const items=visibleTreeEntries(s.entries).filter(v=>!q||v.path.toLowerCase().includes(q));return {sha:s.sha,truncated:s.truncated,totalVisible:items.length,page:p,nextPage:p*100<items.length?p+1:null,entries:items.slice((p-1)*100,p*100).map(v=>({path:v.path,type:v.type,size:v.size}))}}
 if(name==='repo_read')return file(a.ref??'main',a.path,a.start,a.lines);
 if(name==='repo_code_search'){const query=String(a.query??'').trim();if(!query||query.length>120||/[:\r\n"\\]/.test(query))throw Error('Invalid search query');const q='"'+query+'" repo:'+REPO;const r=await (await get('/search/code?q='+encodeURIComponent(q)+'&per_page=20&page='+page(a.page),'application/vnd.github+json',true)).json();return {defaultBranchOnly:true,incomplete:!!r.incomplete_results,total:r.total_count,items:(r.items??[]).filter((v:any)=>v.repository?.full_name?.toLowerCase()===REPO.toLowerCase()&&safePath(v.path)&&sourcePathAllowed(v.path)).map((v:any)=>({path:v.path,url:v.html_url,blobSha:v.sha}))}}
 if(name==='repo_full_scan'){if(githubAuth().Authorization&&process.env.ALLOW_PRIVATE_SOURCE_TO_AI!=='true')throw Error('Private source transfer disabled');const query=String(a.query??'').trim(),prefix=String(a.prefix??'');if(!query||query.length>160||prefix&&!safePath(prefix))throw Error('Invalid full scan query');const {sha}=await resolve(a.ref??'main');return scanArchive(sha,query,prefix,sourcePathAllowed,sourceText)}
 if(name==='repo_scan'){const q=String(a.query??'').trim().toLowerCase();if(!q||q.length>160)throw Error('Invalid scan query');const s=await snapshot(a.ref??'main',a.prefix??''),p=page(a.page);const eligible=s.entries.filter(v=>regularBlob(v)&&sourcePathAllowed(v.path));const batch=eligible.slice((p-1)*8,p*8);const matches:any[]=[],skipped:any[]=[];await Promise.all(batch.map(async v=>{try{if((v.size??0)>MAX_TEXT)throw Error('oversize');const r=await get('/git/blobs/'+v.sha,'application/vnd.github.raw+json');const raw=sourceText(await limitedText(r));if(raw.includes('\0'))throw Error('binary');const lines=raw.split(/\r?\n/);const hits=lines.flatMap((line,i)=>line.toLowerCase().includes(q)?[{line:i+1,text:redact(line).slice(0,400)}]:[]);if(hits.length)matches.push({path:v.path,totalHits:hits.length,hits:hits.slice(0,5),url:'https://github.com/'+REPO+'/blob/'+s.sha+'/'+encPath(v.path)+'#L'+hits[0].line})}catch{skipped.push(v.path)}}));return {sha:s.sha,truncatedTree:s.truncated,page:p,eligibleVisible:eligible.length,attempted:batch.length,scanned:batch.length-skipped.length,skipped,nextPage:p*8<eligible.length?p+1:null,matches}}
 if(name==='gh_get_pr_code_diff')return {error:'Raw diffs disabled; use file metadata and explicitly allowed regular Git blobs.'};
 if(name.startsWith('docs_read_')){const path=toolPath(name,a).split('?')[0].replace(/^\/contents\//,'');return file('main',path);}
 const path=toolPath(name,a),raw=false;
 const r=await get(path,name==='gh_get_pr_code_diff'?'application/vnd.github.diff':raw?'application/vnd.github.raw+json':'application/vnd.github+json');
 if(raw){const content=await limitedText(r);return {data:redact(content).slice(0,18000),truncated:content.length>18000}}
 let v=await r.json();if(name==='gh_get_actions_runs')v=v.workflow_runs;
 const privateRead=!!githubAuth().Authorization;
 const filtered=Array.isArray(v)?v.map(x=>visibleFileMetadata(x,process.env,privateRead)).filter(x=>x!==null):visibleFileMetadata(v,process.env,privateRead);
 const data=redact(JSON.stringify(Array.isArray(filtered)?filtered.map(compact):compact(filtered)));
 return {data:data.slice(0,16000),truncated:data.length>16000};
}
