// Dedicated, retained production load-test identities. Does not create rides or sessions.
import {execFileSync} from 'node:child_process';
import {randomBytes,randomInt} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {createClient} from '@supabase/supabase-js';
const ref='wgvzmgyyoboyxdusoent';
const file='monitoring/load-test/production-k6-100/credentials.json';
const keys=JSON.parse(execFileSync('supabase',['projects','api-keys','--project-ref',ref,'--reveal','-o','json'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
const service=keys.find(k=>k.name==='service_role')?.api_key;if(!service)throw Error('Service credential unavailable');
const admin=createClient(`https://${ref}.supabase.co`,service,{auth:{persistSession:false,autoRefreshToken:false}});
const check=(r,label)=>{if(r.error)throw Error(`${label}: ${r.error.message}`);return r.data};
let f=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):{project:ref,run:randomBytes(8).toString('hex'),accounts:[]};
if(f.project!==ref||!/^[a-f0-9]{16}$/.test(f.run)||f.accounts.length>100)throw Error('Unexpected fixture');
const save=()=>writeFileSync(file,JSON.stringify(f),{mode:0o600});
for(let i=f.accounts.length;i<100;i++){
 const role=i%2?'captain':'customer',email=`sawaari-reusable-${f.run}-${i}@example.invalid`,phone=`910000${String(randomInt(0,1000000)).padStart(6,'0')}`,password=randomBytes(24).toString('base64url');
 const u=check(await admin.auth.admin.createUser({phone,email,password,phone_confirm:true,email_confirm:true,user_metadata:{full_name:`SYNTHETIC LOAD TEST ${f.run} ${role} ${i}`,purpose:'sawaari_reusable_production_load_test',run:f.run}}),'create synthetic user').user;
 f.accounts.push({id:u.id,role,email,phone,password,configured:false});save();
 // Pre-promotion registration prevents test Captains consuming genuine campaign slots.
 check(await admin.from('user_app_roles').insert({user_id:u.id,app_variant:role,...(role==='captain'?{registered_at:'2026-12-01T00:00:00Z'}:{})}),'register synthetic app role');
 if(role==='captain'){
  check(await admin.from('captain_profiles').insert({user_id:u.id,vehicle_type:'bike'}),'create test captain profile');
  check(await admin.from('captain_training_completion').insert(['onboarding','go_online','ride_earnings'].map(video_id=>({captain_id:u.id,video_id}))),'create test training records');
 }
 f.accounts[i].configured=true;save();
 if((i+1)%10===0)console.log(`Created ${i+1}/100 labeled synthetic users`);
}
if(f.accounts.some(a=>!a.configured))throw Error('Partial fixture: inspect before use');
console.log('Reusable users retained; captain onboarding and ride test have not been prepared');
