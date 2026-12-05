import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync,spawnSync} from 'node:child_process';
import {cleanText,cleanData} from '../src/security.ts';
import {sourceText,getTool} from '../src/repository.ts';
import {collectEvidence,evidenceHeader} from '../src/evidence.ts';
import {withPrivateGithub} from '../src/self-hosted.ts';

// Construct synthetic keys at runtime; do not put complete credential-shaped strings into Git.
const key=['AQ','Ab'].join('.')+'x'.repeat(43)+'-';
test('Gemini auth-key format redacted in nested context and rejected in repository source',()=>{
 assert.equal(cleanText('prefix '+key+' suffix',{}),'prefix [REDACTED] suffix');
 assert.equal(cleanData({nested:{text:key}},{}).nested.text,'[REDACTED]');
 assert.throws(()=>sourceText('const value="'+key+'"'),/source withheld/);
 const pem=['-----BEGIN','PRIVATE KEY-----'].join(' ')+'\nsynthetic\n'+['-----END','PRIVATE KEY-----'].join(' ');
 assert.equal(cleanText(pem,{}),'[REDACTED]');
});

test('Git history scanner detects a removed synthetic Gemini key without echoing it',()=>{
 const cwd=mkdtempSync(join(tmpdir(),'ata-secret-test-'));
 const git=(...args:string[])=>execFileSync('git',args,{cwd,stdio:'pipe'});
 try{
  git('init','-q');
  git('config','user.name','CI Fixture');git('config','user.email','fixture@example.test');
  git('config','commit.gpgsign','false');
  const path=join(cwd,'fixture.txt');
  writeFileSync(path,'synthetic '+key+'\n');
  git('add','fixture.txt');git('commit','-qm','fixture');
  writeFileSync(path,'clean\n');git('add','fixture.txt');git('commit','-qm','clean fixture');
  const r=spawnSync(process.execPath,[fileURLToPath(new URL('../scripts/check-secrets.mjs',import.meta.url))],{cwd,encoding:'utf8'});
  assert.equal(r.status,1);
  assert.match(r.stderr,/fixture\.txt.*gemini-api-key/);
  assert.equal((r.stdout+r.stderr).includes(key),false);
 }finally{rmSync(cwd,{recursive:true,force:true});}
});

const authorization={APP_MODE:'self-hosted',SELF_HOSTED_ACKNOWLEDGE_DATA_TRANSFER:'true',ALLOW_PRIVATE_CHAT:'true',ALLOW_EXTERNAL_AI:'true',ALLOW_REPOSITORY_CONTENT:'true',ALLOW_PRIVATE_REPOSITORY:'true',GITHUB_READ_TOKEN:'synthetic-fixture-token',TELEGRAM_ALLOWED_USER_IDS:'11',TELEGRAM_OWNER_USER_IDS:'11'};
const event={kind:'telegram',audience:'private',actorId:'11',owner:true,text:'Проверь PR #42'};
const rows=[
 {filename:'src/allowed.ts',previous_filename:'docs/hidden-origin.md',status:'renamed',html_url:'https://example.test/docs/hidden-origin.md'},
 {filename:'docs/hidden-target.md',previous_filename:'src/old.ts',status:'renamed'},
 {filename:'src/config/internal.ts',status:'modified'},
 {filename:'src/'+key+'.ts',status:'added'},
 {filename:'src/other.ts',previous_filename:'src/previous.ts',status:'renamed'}
];
const reader=async(path:string)=>{
 if(path==='/pulls/42')return {number:42,title:'Synthetic PR',state:'closed',merged:true,changed_files:rows.length,head:{sha:'a'.repeat(40),ref:'feature'},base:{ref:'main'}};
 if(path.includes('/files?'))return rows;
 if(path.startsWith('/actions/'))return {total_count:0,workflow_runs:[]};
 throw Error('unexpected fixture route');
};
const withPaths=async(enabled:boolean,fn:()=>Promise<void>)=>{
 const before={ALLOW_PRIVATE_SOURCE_TO_AI:process.env.ALLOW_PRIVATE_SOURCE_TO_AI,REPOSITORY_AI_PATH_PREFIXES:process.env.REPOSITORY_AI_PATH_PREFIXES};
 process.env.ALLOW_PRIVATE_SOURCE_TO_AI=String(enabled);process.env.REPOSITORY_AI_PATH_PREFIXES='src';
 try{await withPrivateGithub(authorization,event,fn);}
 finally{for(const [k,v] of Object.entries(before))if(v===undefined)delete process.env[k];else process.env[k]=v;}
};
test('private PR preflight omits forbidden paths and rename origins; incomplete coverage is explicit',async()=>{
 await withPaths(true,async()=>{
  const result=await collectEvidence(event,reader);
  assert.deepEqual(result.files.items.map((f:any)=>f.path),['src/allowed.ts','src/other.ts']);
  assert.equal(result.files.items[0].previous,null);
  assert.equal(result.files.items[1].previous,'src/previous.ts');
  assert.equal(result.files.complete,false);
  assert.match(evidenceHeader(result),/политикой доступа/);
  const output=JSON.stringify(result)+evidenceHeader(result);
  assert.doesNotMatch(output,/hidden-origin|hidden-target|internal\.ts/);
  assert.equal(output.includes(key),false);
 });
 await withPaths(false,async()=>{
  const result=await collectEvidence(event,reader);
  assert.deepEqual(result.files.items,[]);assert.equal(result.files.complete,false);
  assert.doesNotMatch(JSON.stringify(result)+evidenceHeader(result),/allowed\.ts|previous\.ts|hidden-origin/);
 });
});
test('private PR tools filter file rows and review comment paths at API response boundary',async()=>{
 const original=globalThis.fetch;
 globalThis.fetch=async(input,init)=>{
  const url=String(input);assert.equal(new Headers(init?.headers).get('authorization'),'Bearer '+authorization.GITHUB_READ_TOKEN);
  if(url.includes('/files?'))return Response.json(rows);
  if(url.includes('/comments?'))return Response.json([{id:1,path:'src/allowed.ts',body:'not forwarded'},{id:2,path:'docs/hidden-review.md',html_url:'https://example.test/docs/hidden-review.md'}]);
  throw Error('unexpected fixture endpoint');
 };
 try{
  await withPaths(true,async()=>{
   const r=await getTool('gh_get_pr_file_metadata',{pull_number:42});
   const v=JSON.parse(r.data);
   assert.deepEqual(v.map((f:any)=>f.filename),['src/allowed.ts','src/other.ts']);
   assert.equal(v[0].previous_filename,undefined);assert.equal(v[0].html_url,undefined);
   assert.equal(v[1].previous_filename,'src/previous.ts');
   const review=await getTool('gh_get_pr_review_comments',{pull_number:42});
   assert.deepEqual(JSON.parse(review.data),[{id:1,path:'src/allowed.ts'}]);
   assert.doesNotMatch(r.data+review.data,/hidden-origin|hidden-target|hidden-review|internal\.ts/);
   assert.equal((r.data+review.data).includes(key),false);
  });
  await withPaths(false,async()=>{
   assert.deepEqual(JSON.parse((await getTool('gh_get_pr_file_metadata',{pull_number:42})).data),[]);
   assert.deepEqual(JSON.parse((await getTool('gh_get_pr_review_comments',{pull_number:42})).data),[]);
  });
 }finally{globalThis.fetch=original;}
});
