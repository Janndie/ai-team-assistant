export const MAX_MEDIA_BYTES=4*1024*1024;
const validId=(s:any)=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,512}$/.test(s);
function file(f:any){
 if(!validId(f?.file_id))return null;
 return {fileId:f.file_id,uniqueId:validId(f.file_unique_id)?f.file_unique_id:null,size:Number.isSafeInteger(f.file_size)&&f.file_size>=0?f.file_size:null};
}
export function telegramMedia(m:any){
 const sticker=m?.sticker;
 if(sticker){
 const main=file(sticker);if(!main)return null;
 const preview=file(sticker.thumbnail);
 const kind=sticker.is_animated?'animated-sticker':sticker.is_video?'video-sticker':'sticker';
 return {...main,kind,preview,emoji:String(sticker.emoji??'').slice(0,32)};
 }
 if(Array.isArray(m?.photo)){
 const candidates=m.photo.map(file).filter((x:any)=>x&&(!x.size||x.size<=MAX_MEDIA_BYTES));
 const main=candidates.at(-1);
 if(main)return {...main,kind:'photo',preview:null,emoji:''};
 }
 if(['image/jpeg','image/png','image/webp'].includes(m?.document?.mime_type)){
 const main=file(m.document);if(main)return {...main,kind:'image-document',preview:null,emoji:''};
 }
 return null;
}
export function mediaLabel(m:any){
 return ({sticker:'Стикер','video-sticker':'Видеостикер','animated-sticker':'Анимированный стикер',photo:'Фото или скриншот','image-document':'Изображение'} as Record<string,string>)[m?.kind]??'Изображение';
}
function mime(bytes:Buffer){
 if(bytes.length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'image/jpeg';
 if(bytes.length>=8&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';
 if(bytes.length>=12&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP')return 'image/webp';
 if(bytes.length>=4&&bytes.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3])))return 'video/webm';
 return null;
}
export async function downloadMedia(ref:any,token:string,fetcher:typeof fetch=fetch){
 if(!validId(ref?.fileId)||!token||ref.size>MAX_MEDIA_BYTES)throw Error('Media unavailable');
 const api='https://api.telegram.org';
 const meta=await fetcher(api+'/bot'+token+'/getFile',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({file_id:ref.fileId}),redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!meta.ok)throw Error('Media unavailable');
 const j=await meta.json(),path=j.result?.file_path;
 if(!j.ok||typeof path!=='string'||!path.split('/').every((v:string)=>/^[a-zA-Z0-9_.-]+$/.test(v)&&v!=='.'&&v!=='..')||j.result?.file_size>MAX_MEDIA_BYTES)throw Error('Media unavailable');
 const r=await fetcher(api+'/file/bot'+token+'/'+path,{redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!r.ok||!r.body||Number(r.headers.get('content-length'))>MAX_MEDIA_BYTES)throw Error('Media unavailable');
 const reader=r.body.getReader();const chunks:Buffer[]=[];let total=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>MAX_MEDIA_BYTES){await reader.cancel();throw Error('Media too large')}chunks.push(Buffer.from(value))}}finally{reader.releaseLock()}
 const bytes=Buffer.concat(chunks),mimeType=mime(bytes);
 if(!mimeType)throw Error('Unsupported media');
 return {inlineData:{mimeType,data:bytes.toString('base64')}};
}
export function mediaCandidates(m:any){
 if(m.kind==='animated-sticker')return m.preview?[{ref:m.preview,mode:'preview'}]:[];
 return [{ref:m,mode:'full'},...(m.preview?[{ref:m.preview,mode:'preview'}]:[])];
}
