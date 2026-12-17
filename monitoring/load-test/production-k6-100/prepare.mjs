// Generates only uniquely labelled synthetic production accounts for the read-only test.
import { execFileSync } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const ref='wgvzmgyyoboyxdusoent', base=`https://${ref}.supabase.co`;
const file='/private/tmp/sawaari-k6-100-identities-20261216.json';
const count=Number(process.argv[2]);
const refresh=['refresh','refresh-two'].includes(process.argv[3]);
const refreshTwo=process.argv[3]==='refresh-two';
if(!Number.isInteger(count)||count<1||count>100) throw Error('Count must be 1–100');
const keys=JSON.parse(execFileSync('supabase',['projects','api-keys','--project-ref',ref,'--reveal','-o','json'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
const service=keys.find(x=>x.name==='service_role')?.api_key, anon=keys.find(x=>x.name==='anon')?.api_key;
if(!service||!anon)throw Error('Required credentials unavailable');
const admin=createClient(base,service,{auth:{persistSession:false,autoRefreshToken:false}});
let state=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):{project:ref,run:randomBytes(8).toString('hex'),accounts:[]};
if(state.project!==ref || !/^[a-f0-9]{16}$/.test(state.run) || state.accounts.length>100)throw Error('Invalid manifest');
const save=()=>writeFileSync(file,JSON.stringify(state),{mode:0o600});
const check=(r,label)=>{if(r.error)throw Error(`${label}: ${r.error.message}`);return r.data;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
for(let i=state.accounts.length;i<count;i++){
  const role=i%2?'captain':'customer', email=`sawaari-k6-${state.run}-${i}@example.invalid`;
  // A non-dialable synthetic 91 + 0000 prefix; no SMS is sent.
  const phone=`910000${String(randomInt(0,1000000)).padStart(6,'0')}`;
  const password=randomBytes(24).toString('base64url');
  const user=check(await admin.auth.admin.createUser({phone,email,password,phone_confirm:true,email_confirm:true,user_metadata:{full_name:`K6 READONLY TEST ${state.run} ${i}`,purpose:'sawaari_k6_readonly_20261216',run:state.run}}),'create user').user;
  state.accounts.push({id:user.id,role,email,phone,password,configured:false}); save();
  check(await admin.from('user_app_roles').insert({user_id:user.id,app_variant:role}),'register role');
  state.accounts[i].configured=true; save();
  if((i+1)%10===0 || i+1===count)console.log(`Created ${i+1}/${count} synthetic accounts`);
}
if(state.accounts.some(a=>!a.configured))throw Error('Partially configured identity; stop and review manifest');
const indexes=Array.from({length:refreshTwo?2:state.accounts.length},(_,i)=>i);
if(refresh&&!refreshTwo)indexes.reverse();
for(const [position,i] of indexes.entries()){
  const a=state.accounts[i]; if(a.token&&!refresh)continue;
  if(!refresh){
    const user=check(await admin.auth.admin.getUserById(a.id),'verify account').user;
    if(user.email!==a.email||user.phone!==a.phone||user.user_metadata?.purpose!=='sawaari_k6_readonly_20261216'||user.user_metadata?.run!==state.run)throw Error('Synthetic identity verification failed');
    const roles=check(await admin.from('user_app_roles').select('app_variant').eq('user_id',a.id),'verify roles');
    if(roles.length!==1||roles[0].app_variant!==a.role)throw Error('Role mismatch');
  }
  const login=createClient(base,anon,{auth:{persistSession:false,autoRefreshToken:false}});
  const session=check(await login.auth.signInWithPassword({email:a.email,password:a.password}),'sign in');
  if(session.user.id!==a.id||JSON.parse(Buffer.from(session.session.access_token.split('.')[1],'base64url').toString()).sub!==a.id)throw Error('Session subject mismatch');
  a.token=session.session.access_token; a.refresh_token=session.session.refresh_token; a.expires_at=session.session.expires_at; save();
  const client=createClient(base,anon,{accessToken:async()=>a.token,auth:{persistSession:false,autoRefreshToken:false}});
  if(a.role==='customer')check(await client.from('rides').select('id,status').limit(10),'verify customer read');
  else {const offers=check(await client.rpc('captain_open_offer'),'verify captain read');if(offers.length)throw Error('Synthetic captain has unexpected offers');}
  if((position+1)%10===0 || position+1===state.accounts.length)console.log(`Verified ${position+1}/${state.accounts.length} synthetic sessions`);
  if(position+1<state.accounts.length)await sleep(3000);
}
if(state.accounts.length===100 && state.accounts.every(a=>a.token&&a.refresh_token&&a.expires_at)){
 const accounts=state.accounts.map(a=>({id:a.id,role:a.role,token:a.token,refresh_token:a.refresh_token,expires_at:a.expires_at,synthetic:true}));
 writeFileSync('/private/tmp/sawaari-k6-100-session-fixture-20261216.json',JSON.stringify({project:ref,accounts}),{mode:0o600});
 console.log('Private k6 session fixture ready');
}
