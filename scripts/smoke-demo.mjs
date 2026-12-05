import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
const port=39123;
const child=spawn(process.execPath,['--experimental-strip-types','src/server.ts'],{
 env:{PATH:process.env.PATH,PORT:String(port),SYNTHETIC_LIVE_MODE:'false',SYNTHETIC_DATA_ONLY:'false'},stdio:['ignore','pipe','pipe']
});
let logs='';
child.stdout.on('data',d=>logs+=d);
child.stderr.on('data',d=>logs+=d);
try{
 const base='http://127.0.0.1:'+port;
 let health;
 for(let i=0;i<50;i++){
  try{const r=await fetch(base+'/health',{signal:AbortSignal.timeout(1000)});health=await r.json();break;}catch{await delay(100);}
 }
 assert.equal(health?.mode,'offline-demo',logs);
 assert.equal(health?.configured,false);
 const demo=await (await fetch(base+'/demo')).json();
 assert.equal(demo.synthetic,true);
 assert.equal(demo.externalCalls,0);
 for(const path of ['/webhooks/github','/webhooks/telegram','/tick']){
  const r=await fetch(base+path,{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
  assert.equal(r.status,503,path);
 }
 console.log('Offline HTTP smoke passed');
}finally{child.kill('SIGTERM');}
