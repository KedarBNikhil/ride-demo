import http from 'k6/http';
import {check,sleep} from 'k6';
import exec from 'k6/execution';
import {Counter,Trend} from 'k6/metrics';
const f=JSON.parse(open('/private/tmp/sawaari-finish-matched-fixture.json')),base='https://wgvzmgyyoboyxdusoent.supabase.co';
const started=new Counter('completion_requests_started'),finished=new Counter('rides_completed'),paid=new Counter('payments_confirmed'),errors=new Counter('finish_errors'),offset=new Trend('completion_start_offset_ms'),latency=new Trend('completion_response_ms',true);
export const options={scenarios:{finish:{executor:'per-vu-iterations',vus:46,iterations:1,maxDuration:'2m'}},thresholds:{finish_errors:[{threshold:'count<3',abortOnFail:true}],completion_requests_started:['count==46'],rides_completed:['count==46'],completion_start_offset_ms:['max<1500']}};
function broker(path,method='GET'){const p={headers:{Authorization:`Bearer ${__ENV.SAWAARI_BROKER_SECRET}`},timeout:'10s',tags:{operation:'local_barrier'}};const r=method==='POST'?http.post(`${__ENV.SAWAARI_BROKER}${path}`,null,p):http.get(`${__ENV.SAWAARI_BROKER}${path}`,p);if(r.status!==200)throw Error('Barrier unavailable');return r.json();}
export function setup(){if(f.project!=='wgvzmgyyoboyxdusoent'||f.rides.length!==46||__ENV.SAWAARI_PRODUCTION_TEST!=='approved')throw Error('Invalid fixture');}
export default function(){const a=f.rides[exec.vu.idInTest-1],headers={apikey:__ENV.SUPABASE_ANON_KEY,Authorization:`Bearer ${a.token}`,'Content-Type':'application/json'};try{
 broker(`/ready/${a.captain}`,'POST');let releaseAt=0,end=Date.now()+45000;while(Date.now()<end){const b=broker('/barrier');if(b.abort)throw Error('Guard stopped test');if(b.releaseAt){releaseAt=b.releaseAt;break;}sleep(.2);}if(!releaseAt)throw Error('Barrier timeout');sleep(Math.max(0,(releaseAt-Date.now())/1000));offset.add(Math.abs(Date.now()-releaseAt));started.add(1);
 let r=http.post(`${base}/rest/v1/rpc/captain_transition_ride`,JSON.stringify({p_ride_id:a.id,p_next_status:'completed'}),{headers,tags:{operation:'complete'},timeout:'30s'});latency.add(r.timings.duration);if(!check(r,{'ride completed':x=>x.status===200&&x.json('status')==='completed'}))throw Error(`Complete HTTP ${r.status}`);finished.add(1);
 if(r.json('customer_charge_type')==='standard'){r=http.post(`${base}/rest/v1/rpc/captain_confirm_payment_received`,JSON.stringify({p_ride_id:a.id}),{headers,tags:{operation:'confirm_payment'},timeout:'20s'});if(!check(r,{'payment state confirmed':x=>x.status===200}))throw Error(`Payment state HTTP ${r.status}`);paid.add(1);}
 }catch(e){errors.add(1);console.error(`Finish ${exec.vu.idInTest}: ${e.message}`);}finally{const r=http.post(`${base}/rest/v1/rpc/captain_set_availability`,JSON.stringify({p_is_online:false,p_latitude:null,p_longitude:null}),{headers,tags:{operation:'offline'},timeout:'20s'});if(![200,204].includes(r.status)){errors.add(1);console.error(`Offline failed HTTP ${r.status}`);}}
}
