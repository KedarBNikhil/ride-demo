import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';
import exec from 'k6/execution';

const base = 'https://jhfjcujaspnkxznwytmb.supabase.co';
const f = JSON.parse(open('/private/tmp/sawaari-staging-run-fixture.json'));
const key = __ENV.SUPABASE_ANON_KEY;
if (!key || __ENV.SAWAARI_STAGING_TEST !== 'isolated') throw new Error('Staging test not explicitly initialized');
const failed = new Counter('scenario_errors');
const accepted = new Counter('rides_accepted');
const unavailable = new Counter('offers_unavailable');
const headers = a => ({ apikey:key, Authorization:`Bearer ${a.token}`, 'Content-Type':'application/json' });
const rpc = (name, body, a) => http.post(`${base}/rest/v1/rpc/${name}`, JSON.stringify(body), {headers:headers(a),tags:{operation:name}});
const good = (ok, name) => { if (!check(ok,{[name]:x=>x})) failed.add(1); return ok; };
export const options = { scenarios: {
  captain_0:{executor:'per-vu-iterations',vus:1,iterations:1,maxDuration:'75s',exec:'captain'},
  captain_1:{executor:'per-vu-iterations',vus:1,iterations:1,maxDuration:'75s',exec:'captain'},
  captain_2:{executor:'per-vu-iterations',vus:1,iterations:1,maxDuration:'75s',exec:'captain'},
  customer_0:{executor:'per-vu-iterations',vus:1,iterations:1,startTime:'8s',maxDuration:'60s',exec:'customer'},
  customer_1:{executor:'per-vu-iterations',vus:1,iterations:1,startTime:'22s',maxDuration:'50s',exec:'customer'},
}, thresholds:{scenario_errors:['count==0'],rides_accepted:['count==2']} };

export function customer() {
  const a=f.accounts.filter(x=>x.role==='customer')[Number(exec.scenario.name.split('_')[1])];
  const req={action:'create_routed_ride',draft:{kind:'bike',pickup:'STAGING LOAD TEST pickup',drop:'STAGING LOAD TEST destination',passengerCount:1,pickupCoordinate:{latitude:0,longitude:0},dropCoordinate:{latitude:0.01,longitude:0.01},routeQuote:{id:a.quote}}};
  const res=http.post(`${base}/functions/v1/ride-maps`,JSON.stringify(req),{headers:headers(a),tags:{operation:'create_routed_ride'}});
  if(!good(res.status===200,'customer requests ride')){console.error(`create ride status ${res.status}: ${res.body}`);return;}
  const id=res.json('data.rideId');
  if(!good(typeof id==='string','ride id returned'))return;
  for(let i=0;i<16;i++){
    const ride=http.get(`${base}/rest/v1/rides?id=eq.${id}&select=id,status,captain_id`,{headers:headers(a),tags:{operation:'read_ride'}});
    if(!good(ride.status===200,'customer reads ride'))return;
    const rows=ride.json();
    if(rows.length===1 && rows[0].status==='accepted' && rows[0].captain_id){accepted.add(1);sleep(20);return;}
    sleep(2);
  }
  good(false,'ride accepted before timeout');
}
export function captain(){
  const a=f.accounts.filter(x=>x.role==='captain')[Number(exec.scenario.name.split('_')[1])];
  for(let i=0;i<29;i++){
    if(i%4===0){let on=rpc('captain_set_availability',{p_is_online:true,p_latitude:0,p_longitude:0},a);if(!good(on.status===204,'captain online')){console.error(`availability ${on.status}: ${on.body}`);return;}}
    const offers=rpc('captain_open_offer',{},a);
    if(!good(offers.status===200,'captain checks offers')){console.error(`offer check ${offers.status}: ${offers.body}`);return;}
    const list=offers.json();
    if(list.length){
      sleep(1);
      const result=http.post(`${base}/functions/v1/ride-maps`,JSON.stringify({action:'accept_offer',offerId:list[0].offer_id}),{headers:headers(a),tags:{operation:'accept_offer'},responseCallback:http.expectedStatuses(200,409)});
      if(result.status===200){sleep(28);return;}
      if(result.status===409 && /RIDE_ALREADY_ACCEPTED_BY_ANOTHER_CAPTAIN|Offer is no longer available|Ride was already accepted or cancelled/i.test(result.body)){unavailable.add(1);}
      else {good(false,'offer response is accepted or unavailable');console.error(`claim ${result.status}: ${result.body}`);return;}
    }
    sleep(2);
  }
}
