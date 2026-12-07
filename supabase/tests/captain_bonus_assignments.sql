-- Execute against staging only; all data changes are rolled back.
begin;
do $$
declare op uuid; ids uuid[]; captain uuid; credit uuid; cashout uuid; request_id uuid:=gen_random_uuid(); n integer; f jsonb:='{"min_rides":0}'::jsonb;
begin
  select user_id into op from public.settlement_operators where enabled limit 1;
  if op is null then raise exception 'Missing staging operator'; end if;
  perform set_config('request.jwt.claim.sub',op::text,true);
  select array_agg(captain_id order by captain_id) into ids from public.operator_preview_captain_bonus(f);
  if coalesce(cardinality(ids),0)<2 or cardinality(ids)>500 then raise exception 'Need 2-500 eligible staging captains'; end if;
  captain:=ids[1];
  update public.profiles set phone='9999999999' where id=captain;
  if not exists(select 1 from public.operator_preview_captain_bonus('{"phones":["9999999999"]}') where captain_id=captain) then raise exception 'Phone filter failed'; end if;
  if exists(select 1 from public.operator_preview_captain_bonus('{"max_rides":0}') where completed_rides<>0) then raise exception 'Ride filter failed'; end if;
  if exists(select 1 from public.operator_preview_captain_bonus('{"min_daily_km":1}') where today_km<1) then raise exception 'Daily km filter failed'; end if;
  if exists(select 1 from public.operator_preview_captain_bonus('{"min_monthly_km":1}') where month_km<1) then raise exception 'Monthly km filter failed'; end if;
  begin perform public.operator_assign_captain_bonus(request_id,f,ids[1:1],'Test bonus',1000); raise exception 'Partial preview accepted'; exception when others then if sqlerrm <> 'Eligibility changed. Preview again before assigning.' then raise; end if; end;
  n:=public.operator_assign_captain_bonus(request_id,f,ids,'Test bonus',1000);
  if n<>cardinality(ids) or n<>public.operator_assign_captain_bonus(request_id,f,ids,'Test bonus',1000) then raise exception 'Assignment or idempotency failed'; end if;
  if (select count(*) from public.captain_wallet_credits where bonus_batch_id=request_id)<>n then raise exception 'Duplicate or missing credits'; end if;
  select id into credit from public.captain_wallet_credits where bonus_batch_id=request_id and captain_id=captain;
  if not exists(select 1 from public.operator_wallet_earnings_queue() where credit_id=credit and reason='Bonus: Test bonus' and ride_id is null) then raise exception 'Operator queue missing bonus'; end if;
  perform set_config('request.jwt.claim.sub',captain::text,true);
  if not exists(select 1 from public.captain_wallet_snapshot() where id=credit and status='pending') then raise exception 'Captain wallet missing bonus'; end if;
  begin perform public.operator_preview_captain_bonus(f); raise exception 'Non-operator access allowed'; exception when others then if sqlerrm <> 'Operator authorization required' then raise; end if; end;
  perform set_config('request.jwt.claim.sub',op::text,true);
  perform public.operator_wallet_review(credit,'approved','Verified in staging');
  update public.captain_onboarding_applications set payout_method='upi',payout_details='{"upi_id":"test@example"}'::jsonb where user_id=captain and status='approved';
  perform set_config('request.jwt.claim.sub',captain::text,true);
  cashout:=public.captain_wallet_request_cashout(credit);
  perform set_config('request.jwt.claim.sub',op::text,true);
  perform public.operator_wallet_resolve_cashout(cashout,'paid','TEST-REFERENCE',null);
  if not exists(select 1 from public.captain_wallet_credits where id=credit and status='paid') then raise exception 'Cashout lifecycle failed'; end if;
end $$;
rollback;
