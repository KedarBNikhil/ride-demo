import http from 'k6/http';
import {check,sleep} from 'k6';
import exec from 'k6/execution';
import {Counter,Trend} from 'k6/metrics';
const f=JSON.parse(open('/private/tmp/sawaari-booking-burst-fixture.json'));
const base='https://wgvzmgyyoboyxdusoent.supabase.co';
const started=new Counter('bookings_started'),success=new Counter('bookings_succeeded'),errors=new Counter('burst_errors'),offset=new Trend('booking_start_offset_ms');
export const options={scenarios:{burst:{executor:'per-vu-iterations',vus:50,iterations:1,maxDuration:'2m'}},thresholds:{burst_errors:[{threshold:'count<3',abortOnFail:true}],bookings_started:['count==50'],bookings_succeeded:['count==50'],booking_start_offset_ms:['max<1500']}};
const headers=a=>({apikey:__ENV.SUPABASE_ANON_KEY,Authorization:`Bearer ${a.token}`,'Content-Type':'application/json'});
const broker=(path,method='GET')=>{const p={headers:{Authorization:`Bearer ${__ENV.SAWAARI_BROKER_SECRET}`},timeout:'10s',tags:{operation:'local_barrier'}};return method==='POST'?http.post(`${__ENV.SAWAARI_BROKER}${path}`,null,p):http.get(`${__ENV.SAWAARI_BROKER}${path}`,p)};
export function setup(){if(f.project!=='wgvzmgyyoboyxdusoent'||f.customers.length!==50||f.captains.length!==50||__ENV.SAWAARI_PRODUCTION_TEST!=='approved')throw Error('Invalid production fixture');}
export default function(){
 const i=exec.vu.idInTest-1,c=f.customers[i],captain=f.captains[i];
 let r=http.post(`${base}/rest/v1/rpc/captain_set_availability`,JSON.stringify({p_is_online:true,p_latitude:f.pickup.latitude,p_longitude:f.pickup.longitude}),{headers:headers(captain),timeout:'20s',tags:{operation:'captain_online'}});
 if(!check(r,{'captain online':x=>x.status===200||x.status===204})){errors.add(1);return;}
 r=broker(`/ready/${captain.id}`,'POST');if(r.status!==200){errors.add(1);return;}
 let target=0;const end=Date.now()+45000;
 while(Date.now()<end){r=broker('/barrier');if(r.status!==200){errors.add(1);return;}const b=r.json();if(b.abort){errors.add(1);return;}if(b.releaseAt){target=b.releaseAt;break;}sleep(0.2);}
 if(!target){errors.add(1);return;}sleep(Math.max(0,(target-Date.now())/1000));offset.add(Math.abs(Date.now()-target));started.add(1);
 r=http.post(`${base}/functions/v1/ride-maps`,JSON.stringify({action:'create_routed_ride',deviceId:`sawaari-load-${f.run}-${i}`,draft:{kind:'bike',pickup:`K6 TEST ${f.run} pickup ${i}`,drop:`K6 TEST ${f.run} destination`,passengerCount:1,pickupCoordinate:f.pickup,dropCoordinate:f.drop,routeQuote:{id:c.quote}}}),{headers:headers(c),tags:{operation:'booking'},timeout:'30s'});
 if(check(r,{'booking created':x=>x.status===200&&!!x.json('data.rideId')}))success.add(1);else {errors.add(1);console.error(`Booking ${i}: HTTP ${r.status}`);}
}
