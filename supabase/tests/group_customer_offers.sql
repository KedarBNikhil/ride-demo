-- Run on staging only, in a transaction that rolls back.
begin;
do $$
declare op uuid; ids uuid[]; n integer; chosen uuid; assignments integer; selected_phone text; f jsonb := '{"min_rides":0}'::jsonb;
begin
  select user_id into op from public.settlement_operators where enabled limit 1;
  if op is null then raise exception 'Missing staging operator'; end if;
  perform set_config('request.jwt.claim.sub',op::text,true);
  select array_agg(customer_id order by customer_id) into ids from public.operator_preview_group_offer(f);
  if coalesce(cardinality(ids),0) < 2 or cardinality(ids)>500 then raise exception 'Need 2-500 staging customers'; end if;
  selected_phone := '9999999999';
  update public.profiles set phone=selected_phone where id=ids[1];
  if not exists(select 1 from public.operator_preview_group_offer(jsonb_build_object('phones',jsonb_build_array(selected_phone))) where customer_id=ids[1]) then raise exception 'Phone filtering failed'; end if;
  if exists(select 1 from public.operator_preview_group_offer('{"max_rides":0}') where completed_rides <> 0) then raise exception 'Ride count filtering failed'; end if;
  if exists(select 1 from public.operator_preview_group_offer('{"inactive_days":30}') where last_ride_at is null or last_ride_at > now()-interval '30 days') then raise exception 'Inactivity filtering failed'; end if;
  if exists(select 1 from public.operator_preview_group_offer('{"signup_from":"2020-01-01","signup_to":"2030-12-31"}') where signed_up_at < ('2020-01-01'::timestamp at time zone 'Asia/Kolkata') or signed_up_at >= ('2031-01-01'::timestamp at time zone 'Asia/Kolkata')) then raise exception 'Signup date filtering failed'; end if;
  begin perform public.operator_preview_group_offer('{}'); raise exception 'Empty filters accepted'; exception when others then if sqlerrm <> 'Choose at least one eligibility filter' then raise; end if; end;
  begin
    perform public.operator_assign_group_offer(f,ids[1:1],'Stale test','free_ride',null,null,0,null,1,null);
    raise exception 'Changed eligibility was accepted';
  exception when others then if sqlerrm <> 'Eligibility changed. Preview again before assigning.' then raise; end if; end;
  n := public.operator_assign_group_offer(f,ids,'Group offer rollback test','percentage',25,20,0,null,2,null);
  select count(*) into assignments from private.targeted_offer_assignments a join private.targeted_offers o on o.id=a.offer_id where o.name='Group offer rollback test' and a.customer_id=any(ids);
  if n<>cardinality(ids) or assignments<>n then raise exception 'Assignment count mismatch'; end if;
  chosen := ids[1];
  perform set_config('request.jwt.claim.sub',chosen::text,true);
  if not exists(select 1 from public.customer_targeted_offers() where name='Group offer rollback test' and remaining_uses=2) then raise exception 'Assigned customer cannot see offer'; end if;
  begin
    perform public.operator_preview_group_offer(f);
    raise exception 'Non-operator access accepted';
  exception when others then if sqlerrm <> 'Operator authorization required' then raise; end if; end;
end $$;
rollback;
