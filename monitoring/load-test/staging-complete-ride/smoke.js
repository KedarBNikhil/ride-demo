import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';
const base='https://jhfjcujaspnkxznwytmb.supabase.co';
const f=JSON.parse(open('/private/tmp/sawaari-staging-complete-fixture.json'));
const failed=new Counter('journey_errors');
export const options={vus:1,iterations:1,thresholds:{journey_errors:['count==0'],http_req_failed:['rate==0']}};
const headers=a=>({apikey:__ENV.SUPABASE_ANON_KEY,Authorization:`Bearer ${a.token}`,'Content-Type':'application/json'});
function call(a,name,data){return http.post(`${base}/rest/v1/rpc/${name}`,JSON.stringify(data),{headers:headers(a),tags:{operation:name}})}
function requireStatus(r,expected,label){if(!check(r,{[label]:x=>expected.includes(x.status)})){failed.add(1);throw Error(`${label}: HTTP ${r.status}; ${String(r.body).slice(0,300)}`)}return r;}
export function setup(){if(f.project!=='jhfjcujaspnkxznwytmb'||__ENV.SAWAARI_STAGING_ONLY!=='yes'||!__ENV.SUPABASE_ANON_KEY)throw Error('Staging acknowledgement required');}
export default function(){
 const customer=f.accounts.find(a=>a.role==='customer'),captain=f.accounts.find(a=>a.role==='captain');let rideId;
 try{
  requireStatus(call(captain,'captain_set_availability',{p_is_online:true,p_latitude:f.pickup.latitude,p_longitude:f.pickup.longitude}),[200,204],'test captain online');
  const booking=requireStatus(http.post(`${base}/functions/v1/ride-maps`,JSON.stringify({action:'create_routed_ride',draft:{kind:'bike',pickup:'STAGING TEST ONLY pickup',drop:'STAGING TEST ONLY destination',passengerCount:1,pickupCoordinate:f.pickup,dropCoordinate:f.drop,routeQuote:{id:f.quote}}}),{headers:headers(customer),tags:{operation:'create_routed_ride'}}),[200],'create ride');
  rideId=booking.json('data.rideId');if(!rideId){failed.add(1);throw Error('Missing ride id');}
  let offer;for(let i=0;i<8&&!offer;i++){const r=requireStatus(call(captain,'captain_open_offer',{}),[200],'read test offer');offer=r.json().find(o=>o.ride_id===rideId);if(!offer)sleep(1);}
  if(!offer){failed.add(1);throw Error('No matching synthetic offer');}
  requireStatus(http.post(`${base}/functions/v1/ride-maps`,JSON.stringify({action:'accept_offer',offerId:offer.offer_id}),{headers:headers(captain),tags:{operation:'accept_offer'}}),[200],'accept ride');
  const arrived=requireStatus(call(captain,'captain_transition_ride',{p_ride_id:rideId,p_next_status:'arrived'}),[200],'arrive');
  if(arrived.json('status')!=='arrived'){failed.add(1);throw Error('Ride not arrived');}
  const pin=requireStatus(call(customer,'customer_pickup_pin',{p_ride_id:rideId}),[200],'issue pickup OTP').json();
  if(!/^\d{6}$/.test(pin)){failed.add(1);throw Error('Pickup OTP missing');}
  const started=requireStatus(call(captain,'captain_start_ride',{p_ride_id:rideId,p_pickup_otp:pin}),[200],'start ride');
  if(started.json('status')!=='in_progress'){failed.add(1);throw Error('Ride not started');}
  requireStatus(call(captain,'captain_update_ride_location',{p_ride_id:rideId,p_latitude:f.drop.latitude,p_longitude:f.drop.longitude}),[200,204],'update location');
  const done=requireStatus(call(captain,'captain_transition_ride',{p_ride_id:rideId,p_next_status:'completed'}),[200],'complete ride');
  if(done.json('status')!=='completed'){failed.add(1);throw Error('Ride not completed');}
  if(done.json('customer_charge_type')==='standard')requireStatus(call(captain,'captain_confirm_payment_received',{p_ride_id:rideId}),[200],'confirm payment state');
  console.log(`Staging synthetic journey completed: ${rideId}`);
 } finally {
  const r=call(captain,'captain_set_availability',{p_is_online:false,p_latitude:null,p_longitude:null});
  if(![200,204].includes(r.status)){failed.add(1);console.error(`Could not take test captain offline: HTTP ${r.status}`);}
 }
}
