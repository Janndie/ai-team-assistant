// Checks known credential formats without printing matching values.
// Run from a full git clone. Not a substitute for independent secret scanning.
import {execFileSync} from 'node:child_process';
const git=(...args)=>execFileSync('git',args,{maxBuffer:64*1024*1024});
const patterns=[
 ['github-token',/\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/],
 ['google-api-key',/AIza[A-Za-z0-9_-]{30,}/],
 ['gemini-api-key',/AQ\.Ab[A-Za-z0-9_-]{20,}/],
 ['generic-api-key',/sk[-_][A-Za-z0-9_-]{20,}/],
 ['aws-access-key',/AKIA[A-Z0-9]{16}/],
 ['supabase-secret',/\bsb_secret_[A-Za-z0-9_-]{20,}\b/],
 ['telegram-token',/\b\d{6,}:[A-Za-z0-9_-]{25,}\b/],
 ['jwt',/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/],
 ['private-key',/-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/],
 ['url-credentials',/https?:\/\/[A-Za-z0-9_.-]+:[A-Za-z0-9_%.-]{12,}@[^/\s]+/]
];
const commits=git('rev-list','--all','HEAD').toString().trim().split(/\r?\n/).filter(Boolean);
const seen=new Set(),findings=[];
let count=0;
for(const commit of commits){
 for(const entry of git('ls-tree','-r','-z',commit).toString().split('\0').filter(Boolean)){
  const tab=entry.indexOf('\t');
  const [mode,type,sha]=entry.slice(0,tab).split(' ');
  const path=entry.slice(tab+1);
  if(type!=='blob')continue;
  const forbidden=/(?:^|\/)\.env(?:$|\.)/i.test(path)&&!/(?:^|\/)\.env\.example$/.test(path)
   ||/\.(?:pem|p12|pfx|key|dump|backup)$/i.test(path);
  if(forbidden)findings.push({commit:commit.slice(0,7),path,rule:'forbidden-tracked-file'});
  if(seen.has(sha))continue;
  seen.add(sha);count++;
  const content=git('cat-file','blob',sha);
  if(content.includes(0)){findings.push({commit:commit.slice(0,7),path,rule:'binary-review-required'});continue;}
  const text=content.toString('utf8');
  for(const [rule,re] of patterns)if(re.test(text))findings.push({commit:commit.slice(0,7),path,rule});
 }
}
console.log('Scanned '+count+' unique blobs in '+commits.length+' reachable commits.');
if(findings.length){
 for(const f of findings)console.error(f.commit+' '+JSON.stringify(f.path)+' '+f.rule);
 console.error('Potential credential or unreviewed file detected; values intentionally omitted.');
 process.exitCode=1;
}else console.log('No matches for configured credential patterns. Manual review remains required.');
