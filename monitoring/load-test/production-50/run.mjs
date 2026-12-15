// Production load runner. Only synthetic accounts in the private fixture are used.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { createClient } from '@supabase/supabase-js';

const ref='wgvzmgyyoboyxdusoent', base=`https://${ref}.supabase.co`;
const fixture=JSON.parse(readFileSync('/private/tmp/sawaari-production-load-test-fixture.json','utf8'));
const stage=Number(process.argv[2]);
if(fixture.ref!==ref || ![5,10,25,50].includes(stage) || fixture.accounts.length<stage || fixture.accounts.some(a=>!a.configured)) throw Error('Invalid fixture or stage');
const keys=JSON.parse(execFileSync('supabase',['projects','api-keys','--project-ref',ref,'--reveal','-o','json'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
const service=keys.find(x=>x.name==='service_role')?.api_key, anon=keys.find(x=>x.name==='anon')?.api_key;
if(!service||!anon) throw Error('API credentials unavailable');
const admin=createClient(base,service,{auth:{persistSession:false,autoRefreshToken:false}});
const accounts=fixture.accounts.slice(0,stage), accountIds=new Set(fixture.accounts.map(a=>a.id));
const customers=accounts.filter(a=>a.role==='customer'), captains=accounts.filter(a=>a.role==='captain');
const results={stage,started_at:new Date().toISOString(),run:fixture.run,requests:[],events:[],errors:[],rides:[],guards:[],metrics:[]};
const output=`/private/tmp/sawaari-production-load-${fixture.run}-${stage}.json`;
const save=()=>writeFileSync(output,JSON.stringify(results,null,2),{mode:0o600});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const all=async promises=>{const settled=await Promise.allSettled(promises);const failed=settled.find(x=>x.status==='rejected');if(failed)throw failed.reason;return settled.map(x=>x.value);};
const check=(r,name)=>{if(r.error)throw Error(`${name}: ${r.error.message}`);return r.data};
let stopped=false, guardRunning=false, timer;
async function metrics(){
 const response=await fetch(`${base}/customer/v1/privileged/metrics`,{headers:{Authorization:`Basic ${Buffer.from(`service_role:${service}`).toString('base64')}`},signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw Error(`Metrics unavailable: HTTP ${response.status}`);
 const lines=(await response.text()).split('\n').filter(x=>/^(node_cpu_seconds_total|node_memory_MemAvailable_bytes|node_memory_MemTotal_bytes|node_disk_io_time_seconds_total|pg_stat_activity_count|pgbouncer_pools_client_waiting_connections)(\{| )/.test(x));
 if(!lines.length)throw Error('Expected resource metrics unavailable');
 results.metrics.push({time:new Date().toISOString(),lines});
}
async function guard(){
 if(guardRunning)return; guardRunning=true;
 try{
  const [online,rides,tokens]=await Promise.all([
   admin.from('captain_availability').select('captain_id').eq('is_online',true),
   admin.from('rides').select('id,customer_id').in('status',['requested','searching','accepted','arrived','in_progress']),
   admin.from('push_device_tokens').select('user_id')]);
  check(online,'guard online');check(rides,'guard rides');check(tokens,'guard tokens');
  if(online.data.some(x=>!accountIds.has(x.captain_id))||rides.data.some(x=>!accountIds.has(x.customer_id))||tokens.data.some(x=>accountIds.has(x.user_id)))throw Error('Non-test dispatch activity or test device token detected');
  results.guards.push({time:new Date().toISOString(),online:online.data.length,active:rides.data.length});
 }catch(e){stopped=true;results.errors.push(`SAFETY STOP: ${e.message}`);}
 finally{guardRunning=false;}
}
async function measure(name,fn){
 if(stopped)throw Error('Test stopped'); const start=performance.now();
 try{const result=await fn();results.requests.push({name,ms:performance.now()-start,ok:true});return result;}
 catch(e){results.requests.push({name,ms:performance.now()-start,ok:false});throw e;}
}
async function rpc(a,name,body){return measure(name,async()=>check(await a.client.rpc(name,body),name));}
async function edge(a,body){return measure(body.action,async()=>{const r=await fetch(`${base}/functions/v1/ride-maps`,{method:'POST',headers:{apikey:anon,Authorization:`Bearer ${a.token}`,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});return {status:r.status,data:await r.json().catch(()=>({}))};});}
async function connect(a){
 const login=createClient(base,anon,{auth:{persistSession:false,autoRefreshToken:false}});
 const session=check(await login.auth.signInWithPassword({email:a.email,password:a.password}),'sign in');
 if(session.user.id!==a.id)throw Error('Identity mismatch');a.token=session.session.access_token;
 a.client=createClient(base,anon,{accessToken:async()=>a.token,auth:{persistSession:false,autoRefreshToken:false}});
 await a.client.realtime.setAuth(a.token);
 const table=a.role==='captain'?'ride_offers':'rides', field=a.role==='captain'?'captain_id':'customer_id';
 const channel=a.client.channel(`load-${fixture.run}-${a.id}`).on('postgres_changes',{event:'*',schema:'public',table,filter:`${field}=eq.${a.id}`},payload=>results.events.push({account:a.id,table,event:payload.eventType,id:payload.new?.id,ride_id:payload.new?.ride_id,status:payload.new?.status,time:Date.now()}));
 await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('Realtime subscribe timeout')),20000);channel.subscribe(s=>{if(s==='SUBSCRIBED'){clearTimeout(timeout);resolve();}else if(['CHANNEL_ERROR','TIMED_OUT','CLOSED'].includes(s)){clearTimeout(timeout);stopped=true;reject(Error(`Realtime ${s}`));}})});
}
async function main(){
 await guard();if(stopped)throw Error('Initial safety check failed');
 await metrics();
 for(const a of accounts)await connect(a);
 timer=setInterval(()=>void guard(),2000);
 const pos={latitude:15.477,longitude:78.483},drop={latitude:15.478,longitude:78.484};
 for(const a of captains)await rpc(a,'captain_set_availability',{p_is_online:true,p_latitude:pos.latitude,p_longitude:pos.longitude});
 await guard();if(stopped)throw Error('Safety check failed');
 const batch=await all(customers.slice(0,Math.floor(captains.length/3)).map(async a=>{
  const q=check(await admin.from('google_route_quotes').insert({customer_id:a.id,pickup_latitude:pos.latitude,pickup_longitude:pos.longitude,drop_latitude:drop.latitude,drop_longitude:drop.longitude,distance_meters:1200,duration_seconds:300,encoded_polyline:'??'}).select('id').single(),'create synthetic quote');
  const r=await edge(a,{action:'create_routed_ride',draft:{kind:'bike',pickup:`LOAD TEST ${fixture.run} DO NOT TRAVEL`,drop:'LOAD TEST DESTINATION',passengerCount:1,pickupCoordinate:pos,dropCoordinate:drop,routeQuote:{id:q.id}}});
  if(r.status!==200||!r.data?.data?.rideId)throw Error(`Booking failed: HTTP ${r.status} ${JSON.stringify(r.data)}`);
  const ride={id:r.data.data.rideId,customer:a.id,created_at:Date.now()};results.rides.push(ride);save();return ride;
 }));
 await sleep(2000);if(stopped)throw Error('Safety stop before acceptance');
 const offers=check(await admin.from('ride_offers').select('id,ride_id,captain_id,status').in('ride_id',batch.map(x=>x.id)).eq('status','offered'),'fetch test offers');
 await all(batch.map(async (ride,index)=>{
  const matching=offers.filter(o=>o.ride_id===ride.id);ride.offers=matching.length;
  if(!matching.length)throw Error(`No offer for synthetic ride ${ride.id}`);
  if(matching.some(o=>!accountIds.has(o.captain_id)))throw Error('Offer crossed test boundary');
  const attempts=matching.map(o=>{const captain=captains.find(a=>a.id===o.captain_id);if(!captain)throw Error('Offer assigned outside active test captains');return edge(captain,{action:'accept_offer',offerId:o.id});});
  const customer=customers.find(a=>a.id===ride.customer);
  const race=index%3===2;
  const cancellation=race?rpc(customer,'customer_cancel_ride',{p_ride_id:ride.id,p_reason_code:'change_plans',p_reason_detail:null}):null;
  const responses=await all(attempts);ride.accept_responses=responses.map(x=>({status:x.status,error:x.data?.error}));ride.cancellation_race=race;
  if(responses.filter(x=>x.status===200).length>(race?1:1)||(!race&&responses.filter(x=>x.status===200).length!==1)||responses.some(x=>![200,409].includes(x.status)))throw Error('Acceptance correctness check failed');
  if(cancellation)await cancellation;else await rpc(customer,'customer_cancel_ride',{p_ride_id:ride.id,p_reason_code:'change_plans',p_reason_detail:null});
 }));
 await sleep(5000);
 const states=check(await admin.from('rides').select('id,status,captain_id').in('id',batch.map(x=>x.id)),'verify rides');
 if(states.length!==batch.length||states.some(x=>x.status!=='cancelled'))throw Error('Final cancellation invariant failed');
 for(const ride of batch){ride.realtime_customer=results.events.some(e=>e.table==='rides'&&e.id===ride.id);ride.realtime_offer=results.events.some(e=>e.table==='ride_offers'&&e.ride_id===ride.id);if(!ride.realtime_customer||!ride.realtime_offer)throw Error('Realtime event missing');}
 await metrics();
}
try{await main();}catch(e){stopped=true;results.errors.push(e.message);}
finally{
 clearInterval(timer);
 for(const ride of results.rides){try{const customer=customers.find(a=>a.id===ride.customer);if(!customer?.client)continue;const state=check(await admin.from('rides').select('status').eq('id',ride.id).single(),'cleanup state');if(['requested','searching','accepted','arrived'].includes(state.status))check(await customer.client.rpc('customer_cancel_ride',{p_ride_id:ride.id,p_reason_code:'change_plans',p_reason_detail:null}),'cleanup cancellation');}catch(e){results.errors.push(`cleanup ride: ${e.message}`);}}
 for(const a of captains){try{if(a.client)check(await a.client.rpc('captain_set_availability',{p_is_online:false,p_latitude:null,p_longitude:null}),'offline captain');}catch(e){results.errors.push(`cleanup captain: ${e.message}`);}}
 for(const a of accounts){try{await a.client?.removeAllChannels();}catch(e){results.errors.push(`close channel: ${e.message}`);}}
 results.finished_at=new Date().toISOString();save();console.log(JSON.stringify({stage,rides:results.rides.length,events:results.events.length,errors:results.errors,output}));
 if(results.errors.length)process.exitCode=1;
}
