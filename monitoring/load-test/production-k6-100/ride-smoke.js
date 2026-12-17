import http from 'k6/http';
import {check,sleep} from 'k6';
import {Counter} from 'k6/metrics';
const base='https://wgvzmgyyoboyxdusoent.supabase.co';
const f=JSON.parse(open('/private/tmp/sawaari-prod-ride-smoke-fixture.json'));
const errors=new Counter('journey_errors');
export const options={vus:1,iterations:1,thresholds:{journey_errors:['count==0'],http_req_failed:[{threshold:'rate==0',abortOnFail:true}]}};
const headers=a=>({apikey:__ENV.SUPABASE_ANON_KEY,Authorization:`Bearer ${a.token}`,'Content-Type':'application/json'});
const rpc=(a,name,payload)=>http.post(`${base}/rest/v1/rpc/${name}`,JSON.stringify(payload),{headers:headers(a),tags:{operation:name},timeout:'15s'});
function expect(r,codes,name){if(!check(r,{[name]:x=>codes.includes(x.status)})){errors.add(1);throw Error(`${name}: HTTP ${r.status}; ${String(r.body).slice(0,180)}`)}return r;}
export function setup(){if(f.project!=='wgvzmgyyoboyxdusoent'||__ENV.SAWAARI_PRODUCTION_TEST!=='approved'||!__ENV.SUPABASE_ANON_KEY)throw Error('Production test not initialized');}
export default function(){
 const customer=f.customer,captain=f.captain;let rideId;
 try{
  expect(rpc(captain,'captain_set_availability',{p_is_online:true,p_latitude:f.pickup.latitude,p_longitude:f.pickup.longitude}),[200,204],'captain online');
  const booking=expect(http.post(`${base}/functions/v1/ride-maps`,JSON.stringify({action:'create_routed_ride',deviceId:`sawaari-load-${f.run}`,draft:{kind:'bike',pickup:`K6 TEST ${f.run} pickup`,drop:`K6 TEST ${f.run} destination`,passengerCount:1,pickupCoordinate:f.pickup,dropCoordinate:f.drop,routeQuote:{id:f.quote}}}),{headers:headers(customer),tags:{operation:'booking'},timeout:'20s'}),[200],'create ride');
  rideId=booking.json('data.rideId');if(!rideId){errors.add(1);throw Error('Ride identifier missing');}
  let offer;for(let i=0;i<12&&!offer;i++){const r=expect(rpc(captain,'captain_open_offer',{}),[200],'read offer');offer=r.json().find(o=>o.ride_id===rideId);if(!offer)sleep(1);}
  if(!offer){errors.add(1);throw Error('Synthetic offer not delivered');}
  expect(http.post(`${base}/functions/v1/ride-maps`,JSON.stringify({action:'accept_offer',offerId:offer.offer_id}),{headers:headers(captain),tags:{operation:'accept'},timeout:'20s'}),[200],'accept ride');
  let r=expect(rpc(captain,'captain_transition_ride',{p_ride_id:rideId,p_next_status:'arrived'}),[200],'arrive');
  if(r.json('status')!=='arrived'){errors.add(1);throw Error('Arrival state incorrect');}
  const pin=expect(rpc(customer,'customer_pickup_pin',{p_ride_id:rideId}),[200],'issue pickup OTP').json();if(!/^\d{6}$/.test(pin)){errors.add(1);throw Error('Pickup OTP missing');}
  r=expect(rpc(captain,'captain_start_ride',{p_ride_id:rideId,p_pickup_otp:pin}),[200],'start ride');if(r.json('status')!=='in_progress'){errors.add(1);throw Error('Ride did not start');}
  expect(rpc(captain,'captain_update_ride_location',{p_ride_id:rideId,p_latitude:f.drop.latitude,p_longitude:f.drop.longitude}),[200,204],'update live location');
  r=expect(rpc(captain,'captain_transition_ride',{p_ride_id:rideId,p_next_status:'completed'}),[200],'complete ride');if(r.json('status')!=='completed'){errors.add(1);throw Error('Ride did not complete');}
  if(r.json('customer_charge_type')==='standard')expect(rpc(captain,'captain_confirm_payment_received',{p_ride_id:rideId}),[200],'confirm payment state');
  console.log(`Synthetic production ride completed: ${rideId}`);
 }finally{
  const off=rpc(captain,'captain_set_availability',{p_is_online:false,p_latitude:null,p_longitude:null});if(![200,204].includes(off.status)){errors.add(1);console.error(`Test Captain offline failed: ${off.status}`);}
 }
}
