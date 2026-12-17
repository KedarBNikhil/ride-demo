import {readFileSync,writeFileSync} from 'node:fs';
const r=JSON.parse(readFileSync('/private/tmp/sawaari-prod-ride-smoke-result.json','utf8'));
if(!/^[a-f0-9]{16}$/.test(r.run)||r.rides.length!==1||!['customer','captain','quote'].every(k=>/^[a-f0-9-]{36}$/.test(r[k]))||!/^[a-f0-9-]{36}$/.test(r.rides[0].id))throw Error('Unexpected smoke manifest');
let sql=readFileSync('monitoring/load-test/production-k6-100/cleanup-template.sql','utf8');
sql=sql.replace('-- RIDE_IDS',`insert into load_test_cleanup_ids(id) values ('${r.rides[0].id}');`).replaceAll('RUN_TAG',`K6 TEST ${r.run}`);
sql=sql.replace('alter table public.captain_compensations enable trigger',`delete from public.google_route_quotes where id='${r.quote}' and customer_id='${r.customer}';\nalter table public.captain_compensations enable trigger`);
writeFileSync('/private/tmp/sawaari-prod-ride-smoke-cleanup.sql',sql,{mode:0o600});
console.log('Prepared cleanup for one manifest-identified synthetic ride');
