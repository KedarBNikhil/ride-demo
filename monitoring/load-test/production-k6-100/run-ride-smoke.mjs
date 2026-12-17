import {execFileSync,spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {createClient} from '@supabase/supabase-js';
const ref='wgvzmgyyoboyxdusoent',base=`https://${ref}.supabase.co`;
const f=JSON.parse(readFileSync('monitoring/load-test/production-k6-100/credentials.json','utf8'));
if(f.project!==ref||f.accounts.length!==100)throw Error('Invalid test manifest');
const customer=f.accounts.find(x=>x.role==='customer'),captain=f.accounts.find(x=>x.role==='captain');
const ids=new Set([customer.id,captain.id]),run=randomBytes(8).toString('hex');
const keys=JSON.parse(execFileSync('supabase',['projects','api-keys','--project-ref',ref,'--reveal','-o','json'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
const service=keys.find(x=>x.name==='service_role')?.api_key,anon=keys.find(x=>x.name==='anon')?.api_key;if(!service||!anon)throw Error('Credentials unavailable');
const admin=createClient(base,service,{auth:{persistSession:false,autoRefreshToken:false}});
const check=(r,label)=>{if(r.error)throw Error(`${label}: ${r.error.message}`);return r.data;};
let child=null,stopReason=null,busy=false,timer=null,metricsTimer=null,samples=[];
async function guard(){
 if(busy)return;busy=true;
 try{
  const [online,rides,push,fcm]=await Promise.all([
   admin.from('captain_availability').select('captain_id').eq('is_online',true),
   admin.from('rides').select('id,customer_id,captain_id').in('status',['requested','searching','accepted','arrived','in_progress']),
   admin.from('push_device_tokens').select('user_id').in('user_id',[...ids]),
   admin.from('captain_fcm_device_tokens').select('user_id').in('user_id',[...ids])]);
  const o=check(online,'online guard'),r=check(rides,'ride guard');
  if(o.some(x=>!ids.has(x.captain_id))||r.some(x=>!ids.has(x.customer_id)||(x.captain_id&&!ids.has(x.captain_id)))||check(push,'push guard').length||check(fcm,'fcm guard').length)throw Error('Real activity or a test device token detected');
 }catch(e){stopReason=e.message;if(child)child.kill('SIGINT');else throw e;}finally{busy=false;}
}
async function metrics(){
 try{const r=await fetch(`${base}/customer/v1/privileged/metrics`,{headers:{Authorization:`Basic ${Buffer.from(`service_role:${service}`).toString('base64')}`},signal:AbortSignal.timeout(9000)});if(!r.ok)throw Error(`Metrics HTTP ${r.status}`);
  const t=await r.text(),m=t.match(/^node_memory_MemAvailable_bytes(?:\{[^\n]*\})?\s+([0-9.eE+-]+)/m);if(!m||!Number.isFinite(Number(m[1])))throw Error('Memory metric unavailable');
  const mib=Math.round(Number(m[1])/1048576);samples.push({time:new Date().toISOString(),availableMiB:mib});if(mib<150)throw Error('Low available memory');
 }catch(e){stopReason=e.message;if(child)child.kill('SIGINT');else throw e;}
}
await guard();await metrics();
for(const x of [customer,captain]){
 const u=check(await admin.auth.admin.getUserById(x.id),'user').user;
 if(u.email!==x.email||u.user_metadata?.purpose!=='sawaari_reusable_production_load_test'||u.user_metadata?.run!==f.run)throw Error('Synthetic identity mismatch');
 const login=createClient(base,anon,{auth:{persistSession:false,autoRefreshToken:false}});
 const session=check(await login.auth.signInWithPassword({email:x.email,password:x.password}),'sign in');if(session.user.id!==x.id)throw Error('Session mismatch');x.token=session.session.access_token;
}
await guard();
const pickup={latitude:15.477,longitude:78.483},drop={latitude:15.478,longitude:78.484};
const quote=check(await admin.from('google_route_quotes').insert({customer_id:customer.id,pickup_latitude:pickup.latitude,pickup_longitude:pickup.longitude,drop_latitude:drop.latitude,drop_longitude:drop.longitude,distance_meters:1200,duration_seconds:300,encoded_polyline:'??'}).select('id').single(),'synthetic quote');
const file='/private/tmp/sawaari-prod-ride-smoke-fixture.json';
writeFileSync(file,JSON.stringify({project:ref,run,customer:{id:customer.id,token:customer.token},captain:{id:captain.id,token:captain.token},pickup,drop,quote:quote.id}),{mode:0o600});
await guard();
try{
 child=spawn('k6',['run','--quiet','--summary-export','/private/tmp/sawaari-prod-ride-smoke-summary.json','monitoring/load-test/production-k6-100/ride-smoke.js'],{stdio:'inherit',env:{...process.env,SUPABASE_ANON_KEY:anon,SAWAARI_PRODUCTION_TEST:'approved'}});
 timer=setInterval(()=>void guard(),2000);metricsTimer=setInterval(()=>void metrics(),10000);
 const result=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',(code,signal)=>resolve({code,signal}));});
 clearInterval(timer);clearInterval(metricsTimer);child=null;
 const offline=await admin.from('captain_availability').update({is_online:false}).eq('captain_id',captain.id);if(offline.error)throw Error(`Take synthetic Captain offline: ${offline.error.message}`);
 const rides=check(await admin.from('rides').select('id,status,customer_id,captain_id,pickup_address').eq('customer_id',customer.id).like('pickup_address',`K6 TEST ${run}%`),'test rides');
 writeFileSync('/private/tmp/sawaari-prod-ride-smoke-result.json',JSON.stringify({run,customer:customer.id,captain:captain.id,quote:quote.id,rides,result,stopReason,samples},null,2),{mode:0o600});
 console.log(JSON.stringify({result,stopReason,rides:rides.map(r=>({id:r.id,status:r.status})),memorySamples:samples.length}));
 if(stopReason||result.code!==0)process.exitCode=1;
}catch(e){clearInterval(timer);clearInterval(metricsTimer);if(child)child.kill('SIGINT');await admin.from('captain_availability').update({is_online:false}).eq('captain_id',captain.id);throw e;}
