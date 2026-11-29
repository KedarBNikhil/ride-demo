import { createClient } from '@supabase/supabase-js';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const ref='jhfjcujaspnkxznwytmb',base=`https://${ref}.supabase.co`;
const allowed=new Set(['4acedc74-236f-41c0-ab45-f2e1b1c35085','bbefd616-dcaa-4131-8d9a-1bd0f0cb5aa9','f69127b9-16d6-45b6-8c88-8e98d24094c1','133a269e-a357-4c6f-b6b5-bcb09889b223','3aa206a1-a070-471e-919c-189593573688']);
const sessions=JSON.parse(readFileSync('/private/tmp/sawaari-load-test-tokens.json','utf8'));
const quotes=JSON.parse(readFileSync('/private/tmp/sawaari-staging-race-quotes.json','utf8'));
const keys=JSON.parse(execFileSync('supabase',['projects','api-keys','--project-ref',ref,'-o','json'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
const key=keys.find(k=>k.name==='anon')?.api_key;
if(!key||sessions.length!==5||quotes.length!==30)throw Error('Test fixture incomplete');
const accounts=sessions.map(a=>{
 const p=JSON.parse(Buffer.from(a.token.split('.')[1],'base64url').toString());
 if(p.iss!==`${base}/auth/v1`||!allowed.has(p.sub)||p.exp*1000<=Date.now())throw Error('Invalid staging test identity');
 return {...a,id:p.sub,client:createClient(base,key,{accessToken:async()=>a.token,auth:{persistSession:false,autoRefreshToken:false}})};
});
const customers=accounts.filter(a=>a.role==='customer'),captains=accounts.filter(a=>a.role==='captain');
if(customers.length!==2||captains.length!==3||new Set(accounts.map(a=>a.id)).size!==5)throw Error('Invalid account mix');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function rpc(a,name,args){const r=await a.client.rpc(name,args);if(r.error)throw Error(`${name}: ${r.error.message}`);return r.data}
async function edge(a,body){
 const res=await fetch(`${base}/functions/v1/ride-maps`,{method:'POST',headers:{apikey:key,Authorization:`Bearer ${a.token}`,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
 const data=await res.json().catch(()=>({}));return {status:res.status,data};
}
const expectedUnavailable=m=>/Offer is no longer available|Ride was already accepted or cancelled|RIDE_ALREADY_ACCEPTED_BY_ANOTHER_CAPTAIN/i.test(m||'');
async function offline(){for(const a of captains)await rpc(a,'captain_set_availability',{p_is_online:false,p_latitude:null,p_longitude:null})}
async function readRide(customer,id){const r=await customer.client.from('rides').select('id,status,captain_id').eq('id',id).single();if(r.error)throw Error(`Read ride: ${r.error.message}`);return r.data}
async function round(mode,index){
 const customer=customers[index%2],quoteIndex=quotes.findIndex(q=>q.customer_id===customer.id);
 if(quoteIndex<0)throw Error('Missing test quote');
 const quote=quotes.splice(quoteIndex,1)[0];let rideId=null;
 try{
  await Promise.all(captains.map(a=>rpc(a,'captain_set_availability',{p_is_online:true,p_latitude:0,p_longitude:0})));
  const created=await edge(customer,{action:'create_routed_ride',draft:{kind:'bike',pickup:'STAGING LOAD TEST pickup',drop:'STAGING LOAD TEST destination',passengerCount:1,pickupCoordinate:{latitude:0,longitude:0},dropCoordinate:{latitude:0.01,longitude:0.01},routeQuote:{id:quote.id}}});
  if(created.status!==200||!created.data?.data?.rideId)throw Error(`Create test ride failed: HTTP ${created.status} ${created.data?.error||''}`);
  rideId=created.data.data.rideId;
  let offers;
  for(let i=0;i<5;i++){
   offers=await Promise.all(captains.map(a=>rpc(a,'captain_open_offer',{})));
   if(offers.every(o=>o.length===1&&o[0].ride_id===rideId))break;
   await sleep(500);
  }
  if(!offers.every(o=>o.length===1&&o[0].ride_id===rideId))throw Error('Did not receive three isolated offers');
  if(mode==='wrong_captain'){
   const wrong=await edge(captains[1],{action:'accept_offer',offerId:offers[0][0].offer_id});
   if(wrong.status!==409||!expectedUnavailable(wrong.data?.error))throw Error(`Wrong-Captain request was not rejected correctly: HTTP ${wrong.status}`);
   const check=await readRide(customer,rideId);if(check.status!=='searching'||check.captain_id)throw Error('Wrong-Captain request changed the ride');
  }
  const attempts=captains.map((a,i)=>mode==='decline_accept'&&i===0
   ? a.client.rpc('respond_to_ride_offer',{p_offer_id:offers[i][0].offer_id,p_accept:false}).then(r=>({kind:'decline',ok:!r.error,message:r.error?.message}))
   : edge(a,{action:'accept_offer',offerId:offers[i][0].offer_id}).then(r=>({kind:'accept',ok:r.status===200,status:r.status,message:r.data?.error})));
  if(mode==='cancel_accept')attempts.push(customer.client.rpc('customer_cancel_ride',{p_ride_id:rideId,p_reason_code:'change_plans',p_reason_detail:null}).then(r=>({kind:'cancel',ok:!r.error,message:r.error?.message})));
  const result=await Promise.all(attempts);
  const accepted=result.filter(x=>x.kind==='accept'&&x.ok).length;
  for(const x of result.filter(x=>!x.ok)){
   if(x.kind==='cancel'||!expectedUnavailable(x.message)||(x.kind==='accept'&&x.status!==409))throw Error(`Unexpected ${x.kind} response: ${x.status||''} ${x.message||''}`);
  }
  const state=await readRide(customer,rideId);
  const allOffers=await Promise.all(captains.map(a=>a.client.from('ride_offers').select('status,captain_id').eq('ride_id',rideId)));
  if(allOffers.some(x=>x.error))throw Error('Unable to verify offer states');
  const acceptedOffers=allOffers.flatMap(x=>x.data).filter(x=>x.status==='accepted').length;
  if(mode==='cancel_accept'){
   if(!result.find(x=>x.kind==='cancel')?.ok||state.status!=='cancelled'||accepted>1||acceptedOffers!==0)throw Error('Cancellation invariant failed');
  }else if(accepted!==1||state.status!=='accepted'||!captains.some(c=>c.id===state.captain_id)||acceptedOffers!==1)throw Error(`Single-winner invariant failed for ${mode}`);
 } finally {
  if(rideId){const state=await readRide(customer,rideId);if(['requested','searching','accepted','arrived'].includes(state.status))await rpc(customer,'customer_cancel_ride',{p_ride_id:rideId,p_reason_code:'change_plans',p_reason_detail:null});}
  await offline();
 }
}
try{
 for(const mode of ['decline_accept','cancel_accept','wrong_captain']){
  for(let i=0;i<10;i++){await round(mode,i);console.log(`${mode}: round ${i+1}/10 passed`)}
 }
}finally{await offline()}
