// Optional operator-side helper for legacy HS256 projects only.
// Prefer Supabase ES256 signing keys and `supabase gen bearer-jwt` for new projects.
// Run on a trusted local machine; never deploy the signing secret to the bot.
import {createHmac} from 'node:crypto';
const secret=process.env.JWT_SIGNING_SECRET;
if(!secret||secret.length<32)throw Error('Set JWT_SIGNING_SECRET on the trusted local machine');
const now=Math.floor(Date.now()/1000),hours=Number(process.env.JWT_HOURS??24);
if(!Number.isSafeInteger(hours)||hours<1||hours>168)throw Error('JWT_HOURS must be 1..168');
const encode=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
const message=encode({alg:'HS256',typ:'JWT'})+'.'+encode({role:'team_assistant_runtime',iat:now,exp:now+hours*3600});
process.stdout.write(message+'.'+createHmac('sha256',secret).update(message).digest('base64url')+'\n');
