import test from 'node:test';import assert from 'node:assert/strict';
import {collectEvidence,evidenceHeader,telegramHtml} from '../src/evidence.ts';
import {githubEvent} from '../src/core.ts';
const h='a'.repeat(40);
const pr=(n:number,merged=false)=>({number:n,title:'[Draft] integration',state:merged?'closed':'open',merged,draft:false,changed_files:2,head:{sha:h,ref:'feature'},base:{ref:'main'}});
test('issue_comment on PR preserves PR identity',()=>{
 const e=githubEvent('issue_comment',{repository:{full_name:'example/team-project'},action:'created',sender:{login:'example'},issue:{number:183,state:'closed',pull_request:{url:'x'}},comment:{body:'Ассистент, проверь PR'}});
 assert.equal(e?.isPR,true);assert.equal(e?.direct,true);
});
test('authoritative merge result overrides closed state and misleading title',async()=>{
 const seen:string[]=[];
 const e=await collectEvidence({kind:'github',event:'issue_comment',isPR:true,number:183,comment:'проверь файлы'},async path=>{
 seen.push(path);if(path==='/pulls/183')return pr(183,true);
 if(path.includes('/files?'))return [{filename:'Assets/A.cs',status:'modified',patch:'hello'},{filename:'Assets/B.cs',status:'added'}];
 if(path.startsWith('/actions/'))return {total_count:1,workflow_runs:[{name:'CI',status:'completed',conclusion:'success'}]};
 throw Error('unexpected route');
 });
 assert.equal(e.target.merged,true);assert.equal(e.files.items.length,2);assert.match(evidenceHeader(e),/PR #183 — влит/);assert.match(evidenceHeader(e),/Assets\/A.cs/);assert(seen.includes('/actions/runs?head_sha='+h+'&per_page=30'));assert(!seen.some(p=>p.includes('/check-runs')));assert.deepEqual(e.errors,[]);
});
test('failed PR lookup is explicitly unknown',async()=>{
 const e=await collectEvidence({kind:'github',event:'issue_comment',isPR:true,number:183},async()=>{throw Error('GitHub HTTP 403')});
 assert.equal(e.target,null);assert.match(evidenceHeader(e),/статус merge неизвестен/);assert.equal(e.trace[0].ok,false);
});
test('overlap reports shared renamed path and coverage',async()=>{
 const e=await collectEvidence({kind:'telegram',text:'Есть ли конфликты?'},async path=>{
 if(path.startsWith('/pulls?'))return [pr(1),pr(2)];
 if(path.startsWith('/pulls/1/files'))return [{filename:'Assets/A.cs'}];
 if(path.startsWith('/pulls/2/files'))return [{filename:'Assets/B.cs',previous_filename:'Assets/A.cs'}];
 throw Error('unexpected');
 });
 assert.equal(e.overlaps.pairs[0].count,1);assert.equal(e.overlaps.complete,true);
});
test('casual talk makes no GitHub calls',async()=>{
 const e=await collectEvidence({kind:'telegram',text:'Привет'},async()=>{throw Error('unexpected')});assert.equal(e.trace.length,0);
});
test('Telegram bold and code escape untrusted HTML',()=>{
 assert.equal(telegramHtml('**жирный & <b>** '+String.fromCharCode(96)+'a<b>'+String.fromCharCode(96)+' <script>'),' <b>жирный &amp; &lt;b&gt;</b> <code>a&lt;b&gt;</code> &lt;script&gt;'.trimStart());
 assert.equal(telegramHtml('**незакрытый <x>'),'**незакрытый &lt;x&gt;');
});

test('Actions failure reports actual failed jobs without Checks API',async()=>{
 const seen:string[]=[];
 const e=await collectEvidence({kind:'telegram',text:'PR #183'},async path=>{
 seen.push(path);if(path==='/pulls/183')return pr(183,true);
 if(path.includes('/files?'))return [];
 if(path.startsWith('/actions/runs?'))return {total_count:1,workflow_runs:[{id:42,name:'CI',status:'completed',conclusion:'failure'}]};
 if(path==='/actions/runs/42/jobs?per_page=30')return {total_count:2,jobs:[{name:'Tests',status:'completed',conclusion:'failure'},{name:'Lint',status:'completed',conclusion:'success'}]};
 throw Error('unexpected route');
 });
 assert.match(evidenceHeader(e),/CI: failure/);assert.match(evidenceHeader(e),/Tests: failure/);assert(!seen.some(p=>p.includes('/check-runs')));assert.deepEqual(e.errors,[]);
});
test('Actions 403 means unknown CI status, not failed tests',async()=>{
 const e=await collectEvidence({kind:'telegram',text:'PR #183'},async path=>{
 if(path==='/pulls/183')return pr(183,true);if(path.includes('/files?'))return [];
 throw Error('GitHub HTTP 403');
 });
 assert.match(evidenceHeader(e),/статус неизвестен/);assert.doesNotMatch(evidenceHeader(e),/failure|403/);assert.equal(e.ci.actions,null);
});
test('job detail 403 does not replace confirmed Actions result',async()=>{
 const e=await collectEvidence({kind:'telegram',text:'PR #183'},async path=>{
 if(path==='/pulls/183')return pr(183,true);if(path.includes('/files?'))return [];
 if(path.startsWith('/actions/runs?'))return {total_count:1,workflow_runs:[{id:42,name:'CI',status:'completed',conclusion:'failure'}]};
 throw Error('GitHub HTTP 403');
 });
 assert.match(evidenceHeader(e),/CI: failure/);assert.equal(e.ci.actions.runs[0].jobs,null);
});
