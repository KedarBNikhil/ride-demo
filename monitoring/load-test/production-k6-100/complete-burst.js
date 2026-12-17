import http from 'k6/http';
import {check,sleep} from 'k6';
import exec from 'k6/execution';
import {Counter,Trend} from 'k6/metrics';
const f=JSON.parse(open('/private/tmp/sawaari-booking-burst-fixture.json'));
const base='https://wgvzmgyyoboyxdusoent.supabase.co',errors=new Counter('journey_errors'),bookings=new Counter('bookings_created'),matched=new Counter('rides_matched'),started=new Counter('rides_started'),completed=new Counter('rides_completed'),payments=new Counter('payment_states_confirmed'),bookingOffset=new Trend('booking_start_offset_ms'),completionOffset=new Trend('completion_start_offset_ms'),bookingTime=new Trend('booking_response_ms',true),completionTime=new Trend('completion_response_ms',true);
export const options={scenarios:{rides:{executor:'per-vu-iterations',vus:50,iterations:1,maxDuration:'8m'}},thresholds:{journey_errors:[{threshold:'count<3',abortOnFail:true}],bookings_created:['count==50'],rides_matched:['count==50'],rides_started:['count==50'],rides_completed:['count==50'],booking_start_offset_ms:['max<1500'],completion_start_offset_ms:['max<1500']}};
const conflict=http.expectedStatuses(200,409),cache={};
function broker(path,method='GET') {const p={headers:{Authorization:`Bearer ${__ENV.SAWAARI_BROKER_SECRET}`},tags:{operation:'local_barrier'},timeout:'180s'};const r=method==='POST'?http.post(`${__ENV.SAWAARI_BROKER}${path}`,null,p):http.get(`${__ENV.SAWAARI_BROKER}${path}`,p);if(r.status!==200)throw Error(`Coordination HTTP ${r.status}`);return r.json();}
function token(a){const c=cache[a.id];if(c&&c.expires-Date.now()/1000>30)return c.token;const v=broker(`/token/${a.id}`);if(!v.token)throw Error('Missing session');cache[a.id]=v;return v.token;}
const headers=a=>({apikey:__ENV.SUPABASE_ANON_KEY,Authorization:`Bearer ${token(a)}`,'Content-Type':'application/json'});
const rpc=(a,name,payload)=>http.post(`${base}/rest/v1/rpc/${name}`,JSON.stringify(payload),{headers:headers(a),tags:{operation:name},timeout:'20s'});
function requireStatus(r,codes,label){if(!check(r,{[label]:x=>codes.includes(x.status)}))throw Error(`${label}: HTTP ${r.status}`);return r;}
function waitBarrier(path,key,timeout){const end=Date.now()+timeout;while(Date.now()<end){const b=broker(path);if(b.abort)throw Error('Production guard stopped test');if(b[key])return b[key];sleep(.5);}throw Error(`Timed out at ${key}`);}
export function setup(){if(f.project!=='wgvzmgyyoboyxdusoent'||f.customers.length!==50||f.captains.length!==50||__ENV.SAWAARI_PRODUCTION_TEST!=='approved')throw Error('Invalid fixture');}
export default function(){
 const i=exec.vu.idInTest-1,customer=f.customers[i],captain=f.captains[i];
 try{
  requireStatus(rpc(captain,'captain_set_availability',{p_is_online:true,p_latitude:f.pickup.latitude,p_longitude:f.pickup.longitude}),[200,204],'captain online');
  broker(`/ready/${captain.id}`,'POST');const bookingAt=waitBarrier('/barrier','releaseAt',45000);const bookingHeaders=headers(customer);sleep(Math.max(0,(bookingAt-Date.now())/1000));bookingOffset.add(Math.abs(Date.now()-bookingAt));
  let r=http.post(`${base}/functions/v1/ride-maps`,JSON.stringify({action:'create_routed_ride',deviceId:`sawaari-load-${f.run}-${i}`,draft:{kind:'bike',pickup:`K6 TEST ${f.run} pickup ${i}`,drop:`K6 TEST ${f.run} destination`,passengerCount:1,pickupCoordinate:f.pickup,dropCoordinate:f.drop,routeQuote:{id:customer.quote}}}),{headers:bookingHeaders,tags:{operation:'booking'},timeout:'30s'});bookingTime.add(r.timings.duration);requireStatus(r,[200],'create ride');if(!r.json('data.rideId'))throw Error('Booking missing ride ID');bookings.add(1);
  let ride=null;const deadline=Date.now()+210000;
  while(Date.now()<deadline){
   const offers=requireStatus(rpc(captain,'captain_open_offer',{}),[200],'read offers').json();if(!offers.length){sleep(1.5);continue;}
   const claim=http.post(`${base}/functions/v1/ride-maps`,JSON.stringify({action:'accept_offer',offerId:offers[0].offer_id}),{headers:headers(captain),tags:{operation:'accept'},timeout:'25s',responseCallback:conflict});
   if(claim.status===409){sleep(.5);continue;}requireStatus(claim,[200],'accept ride');ride=claim.json('data.ride');if(!ride?.id||!ride?.customer_id)throw Error('Missing accepted ride identity');break;
  }
  if(!ride)throw Error('Matching timed out');const rider=f.customers.find(x=>x.id===ride.customer_id);if(!rider)throw Error('Non-test customer matched');matched.add(1);
  r=requireStatus(rpc(captain,'captain_transition_ride',{p_ride_id:ride.id,p_next_status:'arrived'}),[200],'arrive');if(r.json('status')!=='arrived')throw Error('Arrival state');
  const pin=requireStatus(rpc(rider,'customer_pickup_pin',{p_ride_id:ride.id}),[200],'pickup OTP').json();if(!/^\d{6}$/.test(pin))throw Error('Invalid pickup OTP');
  r=requireStatus(rpc(captain,'captain_start_ride',{p_ride_id:ride.id,p_pickup_otp:pin}),[200],'start ride');if(r.json('status')!=='in_progress')throw Error('Ride did not start');started.add(1);
  requireStatus(rpc(captain,'captain_update_ride_location',{p_ride_id:ride.id,p_latitude:f.drop.latitude,p_longitude:f.drop.longitude}),[200,204],'update location');
  broker(`/finishready/${captain.id}`,'POST');const finishAt=waitBarrier('/finishbarrier','finishAt',300000);delete cache[captain.id];const finishHeaders=headers(captain);sleep(Math.max(0,(finishAt-Date.now())/1000));completionOffset.add(Math.abs(Date.now()-finishAt));
  r=http.post(`${base}/rest/v1/rpc/captain_transition_ride`,JSON.stringify({p_ride_id:ride.id,p_next_status:'completed'}),{headers:finishHeaders,tags:{operation:'complete'},timeout:'30s'});completionTime.add(r.timings.duration);requireStatus(r,[200],'complete ride');if(r.json('status')!=='completed')throw Error('Ride did not complete');completed.add(1);
  if(r.json('customer_charge_type')==='standard'){requireStatus(rpc(captain,'captain_confirm_payment_received',{p_ride_id:ride.id}),[200],'confirm payment state');payments.add(1);}
 }catch(e){errors.add(1);console.error(`Synthetic journey ${i}: ${e.message}`);}
}
