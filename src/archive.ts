import {githubAuth} from './self-hosted.ts';
import {Readable} from 'node:stream';
import {createGunzip} from 'node:zlib';
import {REPO} from './core.ts';
const MAX_FILE=300000,MAX_ARCHIVE=700*1024*1024,MAX_FILES=150000;
const decode=(v:Buffer)=>v.toString('utf8').split('\0')[0].trim();
function octal(v:Buffer){if(v[0]&0x80)throw Error('Unsupported tar size');const s=decode(v);if(!/^[0-7]*$/.test(s))throw Error('Invalid tar size');const n=parseInt(s||'0',8);if(!Number.isSafeInteger(n)||n<0)throw Error('Invalid tar size');return n}
function paxPath(v:Buffer){let offset=0,path:string|undefined;while(offset<v.length){const space=v.indexOf(32,offset);if(space<0)break;const n=Number(v.subarray(offset,space).toString());if(!Number.isSafeInteger(n)||n<=space-offset+1||offset+n>v.length)break;const entry=v.subarray(space+1,offset+n-1).toString();if(entry.startsWith('path='))path=entry.slice(5);offset+=n}return path}
export async function scanTar(chunks:AsyncIterable<Uint8Array>,sha:string,query:string,allowed:(path:string)=>boolean,redact:(text:string)=>string,prefix=''){
 const iterator=chunks[Symbol.asyncIterator]();let remainder=Buffer.alloc(0),total=0,files=0,scanned=0,skipped=0,excluded=0,matchingFiles=0,totalHits=0,pendingPath:string|undefined;const hits:any[]=[];
 const take=async(n:number):Promise<Buffer|null>=>{const parts:Buffer[]=[];let needed=n;while(needed){if(!remainder.length){const next=await iterator.next();if(next.done){if(needed===n)return null;throw Error('Truncated tar archive')}remainder=Buffer.from(next.value);total+=remainder.length;if(total>MAX_ARCHIVE)throw Error('Archive exceeds safety limit')}const part=remainder.subarray(0,needed);parts.push(part);remainder=remainder.subarray(part.length);needed-=part.length}return Buffer.concat(parts,n)};
 const skip=async(n:number)=>{while(n){const step=Math.min(n,65536);if(!await take(step))throw Error('Truncated tar body');n-=step}};
 const needle=query.toLowerCase();
 try{
 while(true){const h=await take(512);if(!h)throw Error('Tar end marker missing');if(h.every(x=>x===0)){const end=await take(512);if(!end||!end.every(x=>x===0))throw Error('Tar end marker incomplete');break}
 const size=octal(h.subarray(124,136)),kind=String.fromCharCode(h[156]||48),shortName=decode(h.subarray(0,100)),dir=decode(h.subarray(345,500));
 const fullName=pendingPath??(dir?dir+'/'+shortName:shortName);
 if(kind==='x'||kind==='L'){if(size>65536)throw Error('Oversize tar metadata');const data=await take(size);if(!data)throw Error('Truncated tar metadata');pendingPath=kind==='L'?decode(data):paxPath(data);await skip((512-size%512)%512);continue}
 pendingPath=undefined;
 if(kind==='0'||kind==='7'){files++;if(files>MAX_FILES)throw Error('Archive exceeds file count limit');const slash=fullName.indexOf('/'),path=slash>=0?fullName.slice(slash+1):'';
 if(!path||!allowed(path)||(prefix&&path!==prefix&&!path.startsWith(prefix+'/'))){excluded++;await skip(size)}
 else if(size>MAX_FILE){skipped++;await skip(size)}
 else{const data=await take(size);if(!data)throw Error('Truncated text');let checked:string|null=null;try{checked=data.includes(0)?null:redact(data.toString('utf8'));}catch{/* potential secret: skip entire file */}if(checked===null){skipped++}else{scanned++;const lines=checked.split(/\r?\n/),samples:any[]=[];let count=0;for(let i=0;i<lines.length;i++)if(lines[i].toLowerCase().includes(needle)){count++;if(samples.length<3)samples.push({line:i+1,text:redact(lines[i]).slice(0,350)})}if(count){matchingFiles++;totalHits+=count;if(hits.length<40)hits.push({path,count,samples,url:'https://github.com/'+REPO+'/blob/'+sha+'/'+path.split('/').map(encodeURIComponent).join('/')+'#L'+samples[0].line})}}}
 }else{await skip(size)}
 await skip((512-size%512)%512);
 }
 return {sha,complete:true,files,scanned,skipped,excluded,matchingFiles,totalHits,returnedMatches:hits.length,moreMatches:matchingFiles>hits.length,matches:hits};
 }finally{await iterator.return?.()}
}
export async function scanArchive(sha:string,query:string,prefix:string,allowed:(path:string)=>boolean,redact:(text:string)=>string){
 if(!/^[a-f0-9]{40}$/.test(sha))throw Error('Invalid SHA');
 const signal=AbortSignal.timeout(90000);
 const first=await fetch('https://api.github.com/repos/'+REPO+'/tarball/'+sha,{headers:{...githubAuth(),Accept:'application/vnd.github+json','User-Agent':'AI-Team-Assistant'},redirect:'manual',signal});
 if(![301,302,303,307,308].includes(first.status))throw Error('GitHub archive HTTP '+first.status);
 const location=first.headers.get('location');if(!location)throw Error('Archive location missing');const url=new URL(location);
 if(url.protocol!=='https:'||url.hostname!=='codeload.github.com'||url.port||url.username||url.password||!url.pathname.toLowerCase().startsWith('/'+REPO.toLowerCase()+'/'))throw Error('Unexpected archive host');
 await first.body?.cancel();
 const r=await fetch(url,{redirect:'error',signal});if(!r.ok||!r.body)throw Error('Archive download failed');
 const input=Readable.fromWeb(r.body as any);const gunzip=createGunzip();input.on('error',err=>gunzip.destroy(err));input.pipe(gunzip);
 try{return await scanTar(gunzip,sha,query,allowed,redact,prefix)}finally{input.destroy();gunzip.destroy()}
}
