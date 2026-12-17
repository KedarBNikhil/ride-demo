import {readFileSync,writeFileSync} from 'node:fs';
const r=JSON.parse(readFileSync('/private/tmp/sawaari-prod-ride-load-result.json','utf8'));
const valid=x=>typeof x==='string'&&/^[a-f0-9-]{36}$/.test(x);
if(!/^[a-f0-9]{16}$/.test(r.run)||!Array.isArray(r.rides)||r.rides.length>50||!r.rides.every(x=>valid(x.id))||!Array.isArray(r.quotes)||r.quotes.length<1||r.quotes.length>50||!r.quotes.every(q=>valid(q.id)&&valid(q.customer_id)))throw Error('Invalid load-test manifest');
const quotePredicate=r.quotes.map(q=>`(id='${q.id}' and customer_id='${q.customer_id}')`).join(' or ');
let sql;
if(r.rides.length){
 sql=readFileSync('monitoring/load-test/production-k6-100/cleanup-template.sql','utf8');
 sql=sql.replace('-- RIDE_IDS',`insert into load_test_cleanup_ids(id) values ${r.rides.map(x=>`('${x.id}')`).join(',')};`).replaceAll('RUN_TAG',`K6 TEST ${r.run}`);
 sql=sql.replace('alter table public.captain_compensations enable trigger',`delete from public.google_route_quotes where ${quotePredicate};\nalter table public.captain_compensations enable trigger`);
 if(process.argv.includes('--no-earnings')){
  const guard=`do $no_earnings$ begin if exists(select 1 from public.captain_compensations where ride_id in(select id from load_test_cleanup_ids)) or exists(select 1 from public.captain_earnings_ledger where ride_id in(select id from load_test_cleanup_ids)) then raise exception 'Earnings exist; use reviewed full cleanup'; end if; end $no_earnings$;`;
  sql=sql.replace('alter table public.captain_compensations disable trigger captain_compensations_immutable;',guard)
   .replace('alter table public.captain_earnings_ledger disable trigger captain_earnings_ledger_immutable;','')
   .replace('alter table public.captain_compensations enable trigger captain_compensations_immutable;','')
   .replace('alter table public.captain_earnings_ledger enable trigger captain_earnings_ledger_immutable;','');
 }
}else{
 sql=`begin; set local lock_timeout='2s'; set local statement_timeout='15s'; delete from public.google_route_quotes where ${quotePredicate}; commit;`;
}
writeFileSync('/private/tmp/sawaari-prod-ride-load-cleanup.sql',sql,{mode:0o600});
console.log(`Prepared cleanup for ${r.rides.length} manifest-identified test rides and ${r.quotes.length} test quotes`);
