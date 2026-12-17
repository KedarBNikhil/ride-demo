// Delete only this run's verified synthetic auth users after a successful safety inventory.
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
import {createClient} from '@supabase/supabase-js';
const ref='wgvzmgyyoboyxdusoent',file='/private/tmp/sawaari-k6-100-identities-20261216.json';
const s=JSON.parse(readFileSync(file,'utf8'));
if(s.project!==ref||!/^[a-f0-9]{16}$/.test(s.run)||s.accounts.length!==100||new Set(s.accounts.map(a=>a.id)).size!==100)throw Error('Invalid manifest');
const keys=JSON.parse(execFileSync('supabase',['projects','api-keys','--project-ref',ref,'--reveal','-o','json'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
const service=keys.find(k=>k.name==='service_role')?.api_key;if(!service)throw Error('Service key missing');
const admin=createClient(`https://${ref}.supabase.co`,service,{auth:{persistSession:false,autoRefreshToken:false}});
const check=(r,label)=>{if(r.error)throw Error(`${label}: ${r.error.message}`);return r.data;};
for(const a of s.accounts){
 if(a.phone==='919030279703'||!a.email.endsWith('@example.invalid')||!a.phone.startsWith('910000'))throw Error('Unexpected identity');
 if(a.deleted)continue;
 const u=check(await admin.auth.admin.getUserById(a.id),'verify user').user;
 if(u.id!==a.id||u.email!==a.email||u.phone!==a.phone||u.user_metadata?.run!==s.run||u.user_metadata?.purpose!=='sawaari_k6_readonly_20261216')throw Error('Account does not match this test');
}
const ids=s.accounts.map(a=>a.id);
for(const [table,column] of [['rides','customer_id'],['rides','captain_id'],['ride_offers','captain_id'],['captain_availability','captain_id'],['push_device_tokens','user_id'],['captain_fcm_device_tokens','user_id']]){
 const r=await admin.from(table).select(column,{count:'exact',head:true}).in(column,ids);
 if(r.error||r.count!==0)throw Error(`${table}.${column} safety inventory failed or is nonempty`);
}
console.log('All 100 users passed label, identity and linked-activity checks');
for(let i=0;i<s.accounts.length;i++){
 const a=s.accounts[i]; if(a.deleted)continue; check(await admin.auth.admin.deleteUser(a.id),'delete synthetic user');a.deleted=true;
 writeFileSync(file,JSON.stringify(s),{mode:0o600});
 if((i+1)%10===0)console.log(`Removed ${i+1}/100 synthetic users`);
}
console.log('Synthetic account deletion complete; verify database separately');
