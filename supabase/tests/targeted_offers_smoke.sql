-- Run only inside an explicit transaction followed by ROLLBACK on staging.
do $$
<<test>>
declare
  customer_id uuid; captain_id uuid; offer_id uuid; assignment_id uuid;
  quote_id uuid; ride_id uuid; coords record; ride public.rides; payable numeric; compensation_id uuid; operator_id uuid; other_customer uuid;
begin
  select p.id into customer_id from public.profiles p where p.deleted_at is null
    and not private.has_active_captain_for_verified_phone(p.id)
    and not exists (select 1 from public.rides r where r.customer_id=p.id and r.status in ('requested','searching','accepted','arrived','in_progress'))
    limit 1;
  select user_id into captain_id from public.captain_profiles limit 1;
  select pickup_latitude,pickup_longitude,drop_latitude,drop_longitude into coords from public.rides
    where pickup_latitude is not null and drop_latitude is not null limit 1;
  if customer_id is null or captain_id is null or coords.pickup_latitude is null then raise exception 'Missing staging fixtures'; end if;
  insert into private.targeted_offers(name,discount_type,percentage,active)
    values('offer smoke test','percentage',20,true) returning id into offer_id;
  insert into private.targeted_offer_assignments(offer_id,customer_id,usage_limit)
    values(offer_id,customer_id,1) returning id into assignment_id;
  select id into other_customer from public.profiles p where p.id<>test.customer_id and p.deleted_at is null limit 1;
  if other_customer is null then raise exception 'Missing ownership fixture'; end if;
  begin
    perform public.consume_google_route_quote_with_offer(gen_random_uuid(),other_customer,'bike','Test pickup','Test drop',1::smallint,assignment_id);
    raise exception 'Another customer could use the offer';
  exception when others then
    if sqlerrm <> 'Offer is not available' then raise; end if;
  end;
  insert into public.google_route_quotes(customer_id,pickup_latitude,pickup_longitude,drop_latitude,drop_longitude,distance_meters,duration_seconds,encoded_polyline)
    values(customer_id,coords.pickup_latitude,coords.pickup_longitude,coords.drop_latitude,coords.drop_longitude,1000,300,'test') returning id into quote_id;
  ride_id := public.consume_google_route_quote_with_offer(quote_id,customer_id,'bike','Test pickup','Test drop',1::smallint,assignment_id);
  begin
    perform public.consume_google_route_quote_with_offer(quote_id,customer_id,'bike','Test pickup','Test drop',1::smallint,assignment_id);
    raise exception 'Usage limit was not enforced';
  exception when others then
    if sqlerrm <> 'Offer is no longer available' then raise; end if;
  end;
  update public.rides set final_fare=100,customer_charge_amount=100 where id=ride_id returning * into ride;
  if ride.customer_charge_amount <> 80 then raise exception 'Discount lost at fare update: %',ride.customer_charge_amount; end if;
  update public.rides set status='completed',completed_at=now() where id=ride_id;
  insert into public.captain_compensations(ride_id,captain_id,customer_charge_amount,captain_earning_amount,earning_status,verified_at,normal_ride_fare,total_company_payable)
    values(ride_id,captain_id,80,100,'earned','2000-01-01 01:00:00+00',100,0) returning id,total_company_payable into compensation_id,payable;
  if payable <> 20 then raise exception 'Incorrect company payable: %',payable; end if;
  if not exists(select 1 from private.targeted_offer_redemptions where targeted_offer_redemptions.ride_id=test.ride_id and state='completed') then
    raise exception 'Redemption did not complete';
  end if;
  select user_id into operator_id from public.settlement_operators where enabled limit 1;
  if operator_id is null then raise exception 'Missing operator fixture'; end if;
  insert into public.captain_ride_verifications(compensation_id,status,verified_by,verified_at) values(compensation_id,'APPROVED',operator_id,now());
  perform set_config('request.jwt.claim.sub',operator_id::text,true);
  if not exists(select 1 from public.operator_captain_ride_verification_queue(null) q where q.compensation_id=test.compensation_id) then
    raise exception 'Discounted ride missing from operator verification queue';
  end if;
  perform public.operator_generate_captain_settlement('2000-01-02'::date);
  if not exists(select 1 from public.captain_settlement_earnings e where e.compensation_id=test.compensation_id and e.amount=20) then
    raise exception 'Discounted ride missing from company settlement';
  end if;
end;
$$;

do $$
<<test>>
declare customer_id uuid; offer_id uuid; assignment_id uuid; quote_id uuid; ride_id uuid;
  coords record; ride public.rides;
begin
  select p.id into customer_id from public.profiles p where p.deleted_at is null
    and not private.has_active_captain_for_verified_phone(p.id)
    and not exists (select 1 from public.rides r where r.customer_id=p.id and (r.status in ('requested','searching','accepted','arrived','in_progress') or (r.status='completed' and r.payment_status in ('pending','declared')))) limit 1;
  select pickup_latitude,pickup_longitude,drop_latitude,drop_longitude into coords from public.rides where pickup_latitude is not null and drop_latitude is not null limit 1;
  if customer_id is null then raise exception 'Missing cancellation fixture'; end if;
  insert into private.targeted_offers(name,discount_type,active) values('free ride test','free_ride',true) returning id into offer_id;
  insert into private.targeted_offer_assignments(offer_id,customer_id,usage_limit) values(offer_id,customer_id,1) returning id into assignment_id;
  insert into public.google_route_quotes(customer_id,pickup_latitude,pickup_longitude,drop_latitude,drop_longitude,distance_meters,duration_seconds,encoded_polyline)
    values(customer_id,coords.pickup_latitude,coords.pickup_longitude,coords.drop_latitude,coords.drop_longitude,1000,300,'test') returning id into quote_id;
  ride_id := public.consume_google_route_quote_with_offer(quote_id,customer_id,'bike','Test pickup','Test drop',1::smallint,assignment_id);
  select * into ride from public.rides where id=ride_id;
  if ride.customer_charge_type <> 'free' or ride.customer_charge_amount <> 0 then raise exception 'Free offer charge failed'; end if;
  update public.rides set status='cancelled',cancellation_reason_code='change_plans',cancelled_at=now() where id=ride_id;
  if not exists(select 1 from private.targeted_offer_redemptions r where r.ride_id=test.ride_id and r.state='released') then raise exception 'Cancellation did not release offer'; end if;
end;
$$;
