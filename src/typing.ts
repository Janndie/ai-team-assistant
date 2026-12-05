// Telegram chat actions are best-effort and must never block or change a reply.
type Env=Record<string,string|undefined>;
export function startTelegramTyping(event:any,e:Env,fetcher:typeof fetch=fetch,intervalMs=4000,target?:{chat_id:string,message_thread_id?:number}):()=>void{
 const thread=Number(e.TELEGRAM_THREAD_ID);
 if(event?.kind!=='telegram'||!e.TELEGRAM_BOT_TOKEN||(!target&&(!e.TELEGRAM_CHAT_ID||!Number.isInteger(thread)||thread<=0)))return ()=>{};
 const url='https://api.telegram.org/bot'+e.TELEGRAM_BOT_TOKEN+'/sendChatAction';
 const body=JSON.stringify({...(target??{chat_id:e.TELEGRAM_CHAT_ID,message_thread_id:thread}),action:'typing'});
 let stopped=false,inFlight:AbortController|undefined;
 const send=async()=>{
  if(stopped||inFlight)return;
  const controller=new AbortController();inFlight=controller;
  try{
   const r=await fetcher(url,{method:'POST',headers:{'Content-Type':'application/json'},body,redirect:'error',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(3000)])});
   await r.body?.cancel();
  }catch{/* no user-facing message; keep normal processing */}
  finally{inFlight=undefined}
 };
 const timer=setInterval(()=>void send(),intervalMs);timer.unref?.();
 void send();
 return ()=>{if(stopped)return;stopped=true;clearInterval(timer);inFlight?.abort()};
}
