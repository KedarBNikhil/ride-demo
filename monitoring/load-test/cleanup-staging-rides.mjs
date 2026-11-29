import { createClient } from '@supabase/supabase-js';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const ref='jhfjcujaspnkxznwytmb',base=`https://${ref}.supabase.co`;
const sessions=JSON.parse(readFileSync('/private/tmp/sawaari-load-test-tokens.json','utf8'));
const keys=JSON.parse(execFileSync('supabase',['projects','api-keys','--project-ref',ref,'-o','json'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
const key=keys.find(x=>x.name==='anon').api_key;
for(const a of sessions.filter(x=>x.role==='customer')){
 const payload=JSON.parse(Buffer.from(a.token.split('.')[1],'base64url').toString());
 if(payload.iss!==`${base}/auth/v1`)throw Error('Unexpected token');
 const c=createClient(base,key,{accessToken:async()=>a.token,auth:{persistSession:false,autoRefreshToken:false}});
 const {data,error}=await c.from('rides').select('id,status').eq('customer_id',payload.sub).eq('pickup_address','STAGING LOAD TEST pickup').in('status',['requested','searching','accepted','arrived']);
 if(error)throw Error(error.message);
 for(const ride of data){const result=await c.rpc('customer_cancel_ride',{p_ride_id:ride.id,p_reason_code:'change_plans',p_reason_detail:null});if(result.error)throw Error(`Cancel synthetic ride: ${result.error.message}`);}
 console.log(`Customer: cancelled ${data.length} staging test rides`);
}
for(const a of sessions.filter(x=>x.role==='captain')){
 const p=JSON.parse(Buffer.from(a.token.split('.')[1],'base64url').toString());if(p.iss!==`${base}/auth/v1`)throw Error('Unexpected token');
 const c=createClient(base,key,{accessToken:async()=>a.token,auth:{persistSession:false,autoRefreshToken:false}});
 const {error}=await c.rpc('captain_set_availability',{p_is_online:false,p_latitude:null,p_longitude:null});if(error)throw Error(`Set test captain offline: ${error.message}`);
}
console.log('All staging test Captains are offline.');
