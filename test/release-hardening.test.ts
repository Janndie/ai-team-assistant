import test from 'node:test';
import assert from 'node:assert/strict';
import {aiBudget,freshTelegramDate,replayFingerprint,runtimeCredential,requestGate} from '../src/security.ts';
import {metadataAIAllowed,privateRepoEnabled,withPrivateGithub,githubAuth} from '../src/self-hosted.ts';
import {sourcePathAllowed,sourceText,regularBlob,visibleTreeEntries,getTool} from '../src/repository.ts';
import {embed} from '../src/memory.ts';
const env={APP_MODE:'self-hosted',SELF_HOSTED_ACKNOWLEDGE_DATA_TRANSFER:'true',ALLOW_PRIVATE_CHAT:'true',ALLOW_EXTERNAL_AI:'true',ALLOW_PRIVATE_REPOSITORY:'true',ALLOW_REPOSITORY_CONTENT:'true',ALLOW_PRIVATE_GITHUB_AI_NOTIFICATIONS:'true',GITHUB_READ_TOKEN:'synthetic-test-value',TELEGRAM_ALLOWED_USER_IDS:'11,22',TELEGRAM_OWNER_USER_IDS:'11',GITHUB_NOTIFICATION_USER_ID:'11'};
test('webhook notifications cannot acquire owner GitHub credentials',async()=>{
 const event={kind:'github',audience:'private',actorId:'11',owner:true,analyzeNotification:true};
 assert.equal(metadataAIAllowed(env,event),true);
 assert.equal(privateRepoEnabled(env,event),false);
 assert.deepEqual(await withPrivateGithub(env,event,async()=>githubAuth()),{});
 assert.equal(metadataAIAllowed(env,{...event,actorId:'22'}),false);
 assert.equal(metadataAIAllowed(env,{...event,audience:'shared'}),false);
 assert.equal(privateRepoEnabled(env,{...event,kind:'telegram'}),true);
});
test('private source transfer requires explicit paths, excludes config and secrets',()=>{
 assert.equal(sourcePathAllowed('src/index.ts',env,true),false);
 const e={...env,ALLOW_PRIVATE_SOURCE_TO_AI:'true',REPOSITORY_AI_PATH_PREFIXES:'src,docs/public.md'};
 assert.equal(sourcePathAllowed('src/index.ts',e,true),true);
 assert.equal(sourcePathAllowed('src2/index.ts',e,true),false);
 assert.equal(sourcePathAllowed('docs/private.md',e,true),false);
 for(const p of ['src/.env','src/private/a.ts','src/config/a.ts','src/secrets.ts','src/settings.json','src/../other.ts'])assert.equal(sourcePathAllowed(p,e,true),false,p);
 assert.equal(sourcePathAllowed('docs/public.md',e,true),true);
 assert.equal(sourceText('ordinary synthetic text'),'ordinary synthetic text');
 assert.throws(()=>sourceText('const token = "'+'ghp_'+'a'.repeat(32)+'"'),/source withheld/);
 for(const mode of ['120000','160000','040000',undefined])assert.equal(regularBlob({path:'src/link.ts',type:'blob',sha:'a'.repeat(40),mode}),false);
 assert.equal(regularBlob({path:'src/file.ts',type:'blob',sha:'a'.repeat(40),mode:'100644'}),true);
});
test('private repository tree and code-search paths obey the explicit source allowlist',()=>{
 const env={ALLOW_PRIVATE_SOURCE_TO_AI:'true',REPOSITORY_AI_PATH_PREFIXES:'src'};
 const entries:any[]=[
  {path:'src',type:'tree',sha:'a'.repeat(40),mode:'040000'},
  {path:'src/index.ts',type:'blob',sha:'b'.repeat(40),mode:'100644'},
  {path:'src/utils',type:'tree',sha:'c'.repeat(40),mode:'040000'},
  {path:'src/utils/math.ts',type:'blob',sha:'d'.repeat(40),mode:'100644'},
  {path:'src/config',type:'tree',sha:'e'.repeat(40),mode:'040000'},
  {path:'src/config/secret.ts',type:'blob',sha:'f'.repeat(40),mode:'100644'},
  {path:'docs',type:'tree',sha:'1'.repeat(40),mode:'040000'},
  {path:'docs/private.md',type:'blob',sha:'2'.repeat(40),mode:'100644'}
 ];
 const visible=visibleTreeEntries(entries,env,true).map(x=>x.path);
 assert.deepEqual(visible,['src','src/index.ts','src/utils','src/utils/math.ts']);
 assert.deepEqual(visibleTreeEntries(entries,env,false),entries);
 assert.deepEqual(visibleTreeEntries(entries,{...env,ALLOW_PRIVATE_SOURCE_TO_AI:'false'},true),[]);
});
test('raw diffs are disabled without fetching',async()=>{
 const r=await getTool('gh_get_pr_code_diff',{pull_number:42});
 assert.match(r.error,/Raw diffs disabled/);
});
test('replay fingerprint ignores delivery headers; stale Telegram rejected',()=>{
 const raw=Buffer.from('synthetic body');
 assert.equal(replayFingerprint(raw,'fixture-secret','github'),replayFingerprint(raw,'fixture-secret','github'));
 assert.notEqual(replayFingerprint(raw,'fixture-secret','github'),replayFingerprint(raw,'other-secret','github'));
 assert.notEqual(replayFingerprint(raw,'fixture-secret','github'),replayFingerprint(raw,'fixture-secret','telegram'));
 const now=1000000000;
 assert.equal(freshTelegramDate(now/1000,now),true);
 assert.equal(freshTelegramDate(now/1000-86401,now),false);
 assert.equal(freshTelegramDate(now/1000+121,now),false);
 assert.equal(freshTelegramDate(undefined,now),false);
});
test('auth work quota separate from candidate body concurrency',()=>{
 const candidates=requestGate(10,1),auth=requestGate(1,1);
 const release=candidates.enter(100);assert(release);assert.equal(candidates.enter(100),null);
 const a=auth.enter(100);assert(a);a();release();assert.equal(auth.enter(100),null);
 const b=auth.enter(60100);assert(b);b();
});
test('runtime accepts only bounded custom-role JWT claims and public API key',()=>{
 const now=1700000000000;
 const encode=(v:any)=>Buffer.from(JSON.stringify(v)).toString('base64url');
 const token=(role:string,exp:number,iat:number|undefined,alg='HS256',kid?:string)=>encode({alg,typ:'JWT',...(kid?{kid}:{})})+'.'+encode({role,exp,...(iat===undefined?{}:{iat})})+'.fixture';
 const e={SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',SUPABASE_RUNTIME_JWT:token('team_assistant_runtime',now/1000+60,now/1000)};
 assert(runtimeCredential(e,now));
 assert(runtimeCredential({...e,SUPABASE_RUNTIME_JWT:token('team_assistant_runtime',now/1000+60,undefined)},now));
 assert(runtimeCredential({...e,SUPABASE_RUNTIME_JWT:token('team_assistant_runtime',now/1000+60,undefined,'ES256','fixture-kid')},now));
 assert(runtimeCredential({...e,SUPABASE_RUNTIME_JWT:token('team_assistant_runtime',now/1000+60,undefined,'RS256','fixture-kid')},now));
 assert.equal(runtimeCredential({...e,SUPABASE_RUNTIME_JWT:token('team_assistant_runtime',now/1000+60,undefined,'ES256')},now),null);
 assert.equal(runtimeCredential({...e,SUPABASE_RUNTIME_JWT:token('team_assistant_runtime',now/1000+60,now/1000+300)},now),null);
 assert.equal(runtimeCredential({...e,SUPABASE_RUNTIME_JWT:token('team_assistant_runtime',now/1000+60,now/1000+86400*8)},now),null);
 assert.equal(runtimeCredential({...e,SUPABASE_RUNTIME_JWT:token('team_assistant_runtime',now/1000+60,undefined,'EdDSA','fixture-kid')},now),null);
 assert.equal(runtimeCredential({...e,SUPABASE_RUNTIME_JWT:token('team_assistant_runtime',now/1000+60,'invalid' as any)},now),null);
 for(const role of ['service_role','authenticated','anon'])assert.equal(runtimeCredential({...e,SUPABASE_RUNTIME_JWT:token(role,now/1000+60)},now),null);
 assert.equal(runtimeCredential({...e,SUPABASE_PUBLISHABLE_KEY:'sb_secret_fixture'},now),null);
 assert.equal(runtimeCredential({...e,SUPABASE_RUNTIME_JWT:token('team_assistant_runtime',now/1000-1)},now),null);
 assert.equal(runtimeCredential({...e,SUPABASE_RUNTIME_JWT:token('team_assistant_runtime',now/1000+86400*8)},now),null);
});
test('embedding respects both memory bucket and global AI budget',async()=>{
 const calls:string[]=[];
 const db=async(path:string)=>{calls.push(path);return path.includes('memory_reserve');};
 const fetcher=async()=>{throw Error('must not fetch if global budget exhausted');};
 const result=await embed(db,{...env,GEMINI_API_KEY:'synthetic-key',MEMORY_SEMANTIC:'true',AI_DAILY_LIMIT:'9'},'synthetic','index',fetcher as any);
 assert.equal(result,null);
 assert.deepEqual(calls,['rpc/team_assistant_memory_reserve','rpc/team_assistant_reserve']);
 assert.equal(aiBudget({AI_DAILY_LIMIT:'9'}),9);assert.equal(aiBudget({AI_DAILY_LIMIT:'NaN'}),1000);
});
