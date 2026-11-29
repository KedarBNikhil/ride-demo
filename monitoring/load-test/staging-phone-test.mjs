import { createClient } from '@supabase/supabase-js';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const ref='jhfjcujaspnkxznwytmb',base=`https://${ref}.supabase.co`;
const quote=JSON.parse(readFileSync('/private/tmp/sawaari-phone-test-quote.json','utf8'));
const tokens=JSON.parse(readFileSync('/private/tmp/sawaari-load-test-tokens.json','utf8'));
const keys=JSON.parse(execFileSync('supabase',['projects','api-keys','--project-ref',ref,'-o','json'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
const key=keys.find(k=>k.name==='anon')?.api_key;
if(!key || !/^[0-9a-f-]{36}$/i.test(quote.id))throw Error('Invalid staging test fixture');
const ids=new Set(['4acedc74-236f-41c0-ab45-f2e1b1c35085','bbefd616-dcaa-4131-8d9a-1bd0f0cb5aa9','f69127b9-16d6-45b6-8c88-8e98d24094c1','133a269e-a357-4c6f-b6b5-bcb09889b223','3aa206a1-a070-471e-919c-189593573688']);
const accounts=tokens.map(a=>{const p=JSON.parse(Buffer.from(a.token.split('.')[1],'base64url').toString());if(p.iss!==`${base}/auth/v1`||!ids.has(p.sub)||p.exp*1000<=Date.now())throw Error('Invalid staging account');return {...a,id:p.sub,client:createClient(base,key,{accessToken:async()=>a.token,auth:{persistSession:false,autoRefreshToken:false}})}});
const captains=accounts.filter(a=>a.role==='captain').slice(0,2),customer=accounts.find(a=>a.id==='4acedc74-236f-41c0-ab45-f2e1b1c35085');
if(captains.length!==2||!customer)throw Error('Missing test identities');
const location={latitude:Number(quote.pickup_latitude),longitude:Number(quote.pickup_longitude)};
if(!Number.isFinite(location.latitude)||!Number.isFinite(location.longitude))throw Error('Invalid test pickup');
const action=process.argv[2];
if(action==='prepare'){
 for(const a of captains){const {error}=await a.client.rpc('captain_set_availability',{p_is_online:true,p_latitude:location.latitude,p_longitude:location.longitude});if(error)throw Error(error.message)}
 console.log('Two simulated staging Captains are online for the phone test.');
}else if(action==='request' || action==='request-and-compete'){
 const body={action:'create_routed_ride',draft:{kind:'bike',pickup:'TEST RIDE - DO NOT TRAVEL',drop:'TEST DESTINATION - DO NOT TRAVEL',passengerCount:1,pickupCoordinate:location,dropCoordinate:{latitude:Number(quote.drop_latitude),longitude:Number(quote.drop_longitude)},routeQuote:{id:quote.id}}};
 const response=await fetch(`${base}/functions/v1/ride-maps`,{method:'POST',headers:{apikey:key,Authorization:`Bearer ${customer.token}`,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
 const data=await response.json().catch(()=>({}));if(!response.ok||!data?.data?.rideId)throw Error(`Test ride failed: HTTP ${response.status} ${data.error||''}`);
 console.log(`Phone test ride created: ${data.data.rideId}`);
 if(action==='request-and-compete'){
  const waitMs=process.argv[3]===undefined?8000:Number(process.argv[3]);
  if(!Number.isInteger(waitMs)||waitMs<0||waitMs>15000)throw Error('Invalid compete delay');
  await new Promise(resolve=>setTimeout(resolve,waitMs));
  let offer=null, captain=null;
  for(const c of captains){const {data:offers,error}=await c.client.rpc('captain_open_offer');if(error)throw Error(error.message);const found=(offers||[]).find(o=>o.ride_id===data.data.rideId);if(found){offer=found;captain=c;break}}
  if(!offer)throw Error('No simulated Captain received this test ride');
  const take=await fetch(`${base}/functions/v1/ride-maps`,{method:'POST',headers:{apikey:key,Authorization:`Bearer ${captain.token}`,'Content-Type':'application/json'},body:JSON.stringify({action:'accept_offer',offerId:offer.offer_id}),signal:AbortSignal.timeout(30000)});
  const result=await take.json().catch(()=>({}));if(!take.ok||result?.data?.ride?.id!==data.data.rideId)throw Error(`Simulated acceptance failed: HTTP ${take.status} ${result.error||''}`);
  console.log('A simulated Captain accepted the identified test ride.');
 }
}else if(action==='cancel'){
 const id=process.argv[3];if(!/^[0-9a-f-]{36}$/i.test(id||''))throw Error('Invalid ride ID');
 const result=await customer.client.from('rides').select('id,status,pickup_address').eq('id',id).eq('customer_id',customer.id).maybeSingle();
 if(result.error||!result.data||result.data.pickup_address!=='TEST RIDE - DO NOT TRAVEL')throw Error('Not an identified phone test ride');
 if(['requested','searching','accepted','arrived'].includes(result.data.status)){
  const {error}=await customer.client.rpc('customer_cancel_ride',{p_ride_id:id,p_reason_code:'change_plans',p_reason_detail:null});if(error)throw Error(error.message);
 }
 console.log('The identified synthetic phone test ride is closed.');
}else throw Error('Choose prepare, request or cancel');
