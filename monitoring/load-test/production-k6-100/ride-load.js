import http from 'k6/http';
import {check,sleep} from 'k6';
import exec from 'k6/execution';
import {Counter} from 'k6/metrics';
const base='https://wgvzmgyyoboyxdusoent.supabase.co';
const f=JSON.parse(open('/private/tmp/sawaari-prod-ride-load-fixture.json'));
const errors=new Counter('journey_errors'),created=new Counter('rides_created'),completed=new Counter('rides_completed');
const conflicts=http.expectedStatuses(200,409);
const pairs=Number(__ENV.SAWAARI_PAIRS||50);
export const options={scenarios:{rides:{executor:'per-vu-iterations',vus:pairs,iterations:1,maxDuration:'6m'}},thresholds:{journey_errors:[{threshold:'count<3',abortOnFail:true}],http_req_failed:[{threshold:'rate<0.05',abortOnFail:true,delayAbortEval:'10s'}],rides_created:[`count==${pairs}`],rides_completed:[`count==${pairs}`]}};
const cache={};
function broker(path,method='GET'){
 const params={headers:{Authorization:`Bearer ${__ENV.SAWAARI_BROKER_SECRET}`},tags:{operation:'local_session_broker'},timeout:'180s'};
 const r=method==='POST'?http.post(`${__ENV.SAWAARI_BROKER}${path}`,null,params):http.get(`${__ENV.SAWAARI_BROKER}${path}`,params);
 if(r.status!==200){errors.add(1);throw Error(`Session broker HTTP ${r.status}`)}return r.json();
}
function token(a){
 const c=cache[a.id];if(c&&c.expires-Date.now()/1000>30)return c.token;
 const body=broker(`/token/${a.id}`);if(!body.token||!body.expires){errors.add(1);throw Error('Session unavailable')};cache[a.id]=body;return body.token;
}
const headers=a=>({apikey:__ENV.SUPABASE_ANON_KEY,Authorization:`Bearer ${token(a)}`,'Content-Type':'application/json'});
const rpc=(a,name,payload)=>http.post(`${base}/rest/v1/rpc/${name}`,JSON.stringify(payload),{headers:headers(a),tags:{operation:name},timeout:'15s'});
function requireStatus(r,codes,label){if(!check(r,{[label]:x=>codes.includes(x.status)})){errors.add(1);throw Error(`${label}: HTTP ${r.status}`)}return r;}
export function setup(){if(f.project!=='wgvzmgyyoboyxdusoent'||__ENV.SAWAARI_PRODUCTION_TEST!=='approved'||!__ENV.SUPABASE_ANON_KEY||!__ENV.SAWAARI_BROKER_SECRET||!Number.isInteger(pairs)||pairs<1||pairs>50||f.customers.length!==pairs||f.captains.length!==pairs)throw Error('Invalid production test fixture');}
export default function(){
 const index=exec.vu.idInTest-1,customer=f.customers[index],captain=f.captains[index];let rideId,done=false;
 try{
  requireStatus(rpc(captain,'captain_set_availability',{p_is_online:true,p_latitude:f.pickup.latitude,p_longitude:f.pickup.longitude}),[200,204],'captain online');
  const booking=requireStatus(http.post(`${base}/functions/v1/ride-maps`,JSON.stringify({action:'create_routed_ride',deviceId:`sawaari-load-${f.run}-${index}`,draft:{kind:'bike',pickup:`K6 TEST ${f.run} pickup ${index}`,drop:`K6 TEST ${f.run} destination`,passengerCount:1,pickupCoordinate:f.pickup,dropCoordinate:f.drop,routeQuote:{id:customer.quote}}}),{headers:headers(customer),tags:{operation:'booking'},timeout:'20s'}),[200],'create ride');
  rideId=booking.json('data.rideId');if(!rideId){errors.add(1);throw Error('Ride identifier missing');}created.add(1);
  const deadline=f.deadline;
  while(Date.now()<deadline){
   const own=requireStatus(http.get(`${base}/rest/v1/rides?id=eq.${rideId}&select=id,status`,{headers:headers(customer),tags:{operation:'check_own_ride'},timeout:'15s'}),[200],'read own ride').json();
   if(own.length===1&&own[0].status==='completed')done=true;
   if(own.length===1&&own[0].status==='cancelled'){errors.add(1);throw Error('Own ride was cancelled before matching');}
   if(done&&broker('/progress').completed===pairs)break;
   const list=requireStatus(rpc(captain,'captain_open_offer',{}),[200],'read captain offer').json();
   if(!list.length){sleep(1.5);continue;}
   const claim=http.post(`${base}/functions/v1/ride-maps`,JSON.stringify({action:'accept_offer',offerId:list[0].offer_id}),{headers:headers(captain),tags:{operation:'accept'},timeout:'20s',responseCallback:conflicts});
   if(claim.status===409){sleep(0.5);continue;}
   requireStatus(claim,[200],'accept offered ride');
   const ride=claim.json('data.ride');if(!ride?.id||!ride?.customer_id){errors.add(1);throw Error('Accepted ride metadata missing');}
   const rider=f.customers.find(x=>x.id===ride.customer_id);if(!rider){errors.add(1);throw Error('Offer belongs to non-test customer');}
   let r=requireStatus(rpc(captain,'captain_transition_ride',{p_ride_id:ride.id,p_next_status:'arrived'}),[200],'arrive');
   if(r.json('status')!=='arrived'){errors.add(1);throw Error('Arrival state incorrect');}
   const pin=requireStatus(rpc(rider,'customer_pickup_pin',{p_ride_id:ride.id}),[200],'issue pickup OTP').json();if(!/^\d{6}$/.test(pin)){errors.add(1);throw Error('Pickup OTP missing');}
   r=requireStatus(rpc(captain,'captain_start_ride',{p_ride_id:ride.id,p_pickup_otp:pin}),[200],'start ride');if(r.json('status')!=='in_progress'){errors.add(1);throw Error('Ride did not start');}
   requireStatus(rpc(captain,'captain_update_ride_location',{p_ride_id:ride.id,p_latitude:f.drop.latitude,p_longitude:f.drop.longitude}),[200,204],'update location');
   r=requireStatus(rpc(captain,'captain_transition_ride',{p_ride_id:ride.id,p_next_status:'completed'}),[200],'complete ride');if(r.json('status')!=='completed'){errors.add(1);throw Error('Ride did not complete');}
   if(r.json('customer_charge_type')==='standard')requireStatus(rpc(captain,'captain_confirm_payment_received',{p_ride_id:ride.id}),[200],'confirm payment state');
   completed.add(1);broker(`/completed/${ride.id}`,'POST');
  }
  if(!done||broker('/progress').completed!==pairs){errors.add(1);throw Error('All rides did not complete before deadline');}
 }finally{
  const r=rpc(captain,'captain_set_availability',{p_is_online:false,p_latitude:null,p_longitude:null});if(![200,204].includes(r.status)){errors.add(1);console.error(`Test Captain offline failed: ${r.status}`);}
 }
}
