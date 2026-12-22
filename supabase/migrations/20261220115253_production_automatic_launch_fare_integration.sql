
create or replace function private.launch_offer_customer_fare(p_ride public.rides)
returns numeric language sql stable set search_path = '' as $$
  with x as (select private.round_fare_half_down(p_ride.base_fare + greatest(0,p_ride.distance_surcharge - case when p_ride.ride_type='bike' then 2 else 5 end)) reduced)
  select (case when coalesce(p_ride.night_surcharge,0)>0 then private.round_fare_half_down(reduced*1.25) else reduced end)+coalesce(p_ride.pickup_surcharge,0) from x
$$;
revoke all on function private.launch_offer_customer_fare(public.rides) from public, anon, authenticated;
create or replace function private.launch_offer_ride_insert() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.pricing_rule_version in ('prod-bike-tiered-2026-12-20','prod-auto-tiered-2026-12-20') then
  new.pricing_rule_version := case when new.ride_type='bike' then 'prod-bike-launch-offer-v1' else 'prod-auto-launch-offer-v1' end;
  if new.customer_charge_type <> 'free' then new.customer_charge_amount := private.launch_offer_customer_fare(new); end if;
 end if; return new;
end $$;
revoke all on function private.launch_offer_ride_insert() from public, anon, authenticated;
create trigger z_launch_offer_ride_insert before insert on public.rides for each row execute function private.launch_offer_ride_insert();
create or replace function private.launch_offer_ride_update() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.pricing_rule_version in ('prod-bike-launch-offer-v1','prod-auto-launch-offer-v1') and new.customer_charge_type <> 'free' and new.status <> 'cancelled'
 and not exists(select 1 from private.targeted_offer_redemptions where ride_id=new.id and state in ('reserved','completed')) then
  new.customer_charge_amount := private.launch_offer_customer_fare(new);
 end if; return new;
end $$;
revoke all on function private.launch_offer_ride_update() from public, anon, authenticated;
create trigger z_launch_offer_ride_update before update on public.rides for each row execute function private.launch_offer_ride_update();
create or replace function private.launch_offer_compensation() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.rides where id=new.ride_id and pricing_rule_version in ('prod-bike-launch-offer-v1','prod-auto-launch-offer-v1')) then
  new.total_company_payable := greatest(0,new.captain_earning_amount-new.customer_charge_amount);
 end if; return new;
end $$;
revoke all on function private.launch_offer_compensation() from public, anon, authenticated;
create trigger z_launch_offer_compensation before insert on public.captain_compensations for each row execute function private.launch_offer_compensation();

CREATE OR REPLACE FUNCTION private.targeted_offer_ride_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_redemption private.targeted_offer_redemptions; v_charge numeric; v_discount numeric;
begin
  select * into v_redemption from private.targeted_offer_redemptions where ride_id = new.id and state = 'reserved' for update;
  if not found then return new; end if;
  if new.status = 'cancelled' then
    update private.targeted_offer_redemptions set state='released',updated_at=now() where id=v_redemption.id;
    return new;
  end if;
  -- Preserve any explicit anti-abuse reprice rather than reapplying a free ride.
  if v_redemption.discount_type = 'free_ride' and new.customer_charge_type <> 'free' then
    update private.targeted_offer_redemptions set state='released',updated_at=now() where id=v_redemption.id;
    return new;
  end if;
  select customer_charge, company_payable into v_charge,v_discount from private.targeted_offer_amounts(
    case when new.pricing_rule_version in ('prod-bike-launch-offer-v1','prod-auto-launch-offer-v1') then private.launch_offer_customer_fare(new) else coalesce(new.final_fare,new.estimated_fare) end,v_redemption.discount_type,v_redemption.percentage,v_redemption.maximum_discount);
  new.customer_charge_amount := v_charge;
  update private.targeted_offer_redemptions set discount_amount=v_discount,
    state=case when new.status='completed' then 'completed' else state end,updated_at=now() where id=v_redemption.id;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.consume_google_route_quote_with_offer(p_quote_id uuid, p_customer_id uuid, p_ride_type text, p_pickup_address text, p_drop_address text, p_passenger_count smallint, p_assignment_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ride_id uuid;
  v_ride public.rides;
  v_assignment private.targeted_offer_assignments;
  v_offer private.targeted_offers;
  v_discount numeric;
  v_charge numeric;
begin
  if p_assignment_id is null then raise exception 'Offer required'; end if;
  select * into v_assignment from private.targeted_offer_assignments
    where id = p_assignment_id and customer_id = p_customer_id and active for update;
  if not found then raise exception 'Offer is not available'; end if;
  select * into v_offer from private.targeted_offers where id = v_assignment.offer_id for share;
  if not found or not v_offer.active or v_offer.starts_at > now()
    or (v_offer.ends_at is not null and v_offer.ends_at <= now()) then
    raise exception 'Offer is not available';
  end if;
  if (select count(*) from private.targeted_offer_redemptions
      where assignment_id = v_assignment.id and state in ('reserved','completed')) >= v_assignment.usage_limit then
    raise exception 'Offer is no longer available';
  end if;
  if private.has_active_captain_for_verified_phone(p_customer_id) and not private.is_targeted_admin_exception(p_customer_id,null) then
    raise exception 'Offer is not available for this account';
  end if;
  v_ride_id := public.consume_google_route_quote(p_quote_id,p_customer_id,p_ride_type,p_pickup_address,p_drop_address,p_passenger_count);
  select * into strict v_ride from public.rides where id = v_ride_id for update;
  if (case when v_ride.pricing_rule_version in ('prod-bike-launch-offer-v1','prod-auto-launch-offer-v1') then private.launch_offer_customer_fare(v_ride) else v_ride.estimated_fare end) < v_offer.minimum_fare or
    (v_offer.maximum_distance_meters is not null and v_ride.trip_distance_meters > v_offer.maximum_distance_meters) then
    raise exception 'Ride does not meet offer conditions';
  end if;
  update public.customer_promotion_entitlements set state='released', released_at=now() where ride_id=v_ride_id and policy_code='staging-pilot-first-radius-20261214' and state='reserved';
  select customer_charge, company_payable into v_charge, v_discount
    from private.targeted_offer_amounts(case when v_ride.pricing_rule_version in ('prod-bike-launch-offer-v1','prod-auto-launch-offer-v1') then private.launch_offer_customer_fare(v_ride) else v_ride.estimated_fare end,v_offer.discount_type,v_offer.percentage,v_offer.maximum_discount);
  if v_offer.discount_type = 'percentage' and (v_discount <= 0 or v_charge <= 0) then raise exception 'Offer does not apply to this fare'; end if;
  insert into private.targeted_offer_redemptions(assignment_id,ride_id,state,discount_type,percentage,maximum_discount,discount_amount)
    values(v_assignment.id,v_ride_id,'reserved',v_offer.discount_type,v_offer.percentage,v_offer.maximum_discount,v_discount);
  update public.rides set pricing_policy_code = 'targeted-offer',
    customer_charge_amount = v_charge,
    customer_charge_type = case when v_offer.discount_type = 'free_ride' then 'free' else 'standard' end,
    customer_charge_status = case when v_offer.discount_type = 'free_ride' then 'not_required' else 'pending' end,
    payment_status = case when v_offer.discount_type = 'free_ride' then 'not_required' else 'pending' end,
    fare_approval_status = case when v_offer.discount_type = 'free_ride' then 'approved' else 'estimated' end
    where id = v_ride_id;
  return v_ride_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.accept_ride_offer_with_pickup_route(p_offer_id uuid, p_captain_id uuid, p_pickup_distance_meters integer, p_duration_seconds integer, p_encoded_polyline text)
 RETURNS rides
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_offer public.ride_offers;
  v_ride public.rides;
  v_active public.rides;
  v_final_fare numeric(10,0);
  v_pickup_surcharge numeric(10,2);
  v_at_pickup boolean;
begin
  if p_captain_id is null then raise exception 'Captain is required'; end if;
  v_at_pickup := p_pickup_distance_meters = 0 and p_duration_seconds = 0 and p_encoded_polyline = 'AT_PICKUP';
  if not v_at_pickup and (p_pickup_distance_meters not between 1 and 100000 or p_duration_seconds not between 1 and 43200 or char_length(p_encoded_polyline) not between 1 and 200000) then
    raise exception 'Invalid Google route';
  end if;
  -- Look up the ride without taking an offer lock. Every response locks the
  -- ride first, so a winner can cancel competing offers without a lock cycle.
  select * into v_offer from public.ride_offers where id = p_offer_id;
  if not found or v_offer.captain_id <> p_captain_id or v_offer.status <> 'offered' or v_offer.expires_at <= now() then raise exception 'Offer is no longer available'; end if;
  select * into v_ride from public.rides where id = v_offer.ride_id and status = 'searching' and captain_id is null for update;
  if not found then raise exception 'Ride was already accepted or cancelled'; end if;
  -- The offer can change while we wait for the ride lock: re-read and check.
  select * into v_offer from public.ride_offers where id = p_offer_id and ride_id = v_ride.id for update;
  if not found or v_offer.captain_id <> p_captain_id or v_offer.status <> 'offered' or v_offer.expires_at <= now() then raise exception 'Offer is no longer available'; end if;
  if v_offer.active_ride_remaining_meters is not null then
    select * into v_active from public.rides where captain_id = p_captain_id and status = 'in_progress' order by started_at desc limit 1 for update;
    if not found or v_offer.active_ride_remaining_meters not between 1 and 500 then raise exception 'Captain is no longer eligible for a next ride'; end if;
    if exists (select 1 from public.rides where captain_id = p_captain_id and queued_after_ride_id is not null and status in ('accepted', 'arrived', 'in_progress')) then raise exception 'Captain already has a queued next ride'; end if;
  end if;
  v_pickup_surcharge := case when v_ride.ride_type = 'bike' and v_ride.pricing_rule_version in ('prod-bike-20-2026-12-20', 'prod-bike-tiered-2026-12-20', 'prod-bike-launch-offer-v1') then ceil(greatest(0, p_pickup_distance_meters - 500)::numeric / 100) else 0 end;
  v_final_fare := private.round_fare_half_down(v_ride.estimated_fare + v_pickup_surcharge);
  update public.rides set captain_id = p_captain_id, status = 'accepted', accepted_at = now(), pickup_distance_meters = p_pickup_distance_meters,
    pickup_surcharge = v_pickup_surcharge, final_fare = v_final_fare,
    queued_after_ride_id = case when v_offer.active_ride_remaining_meters is null then null else v_active.id end,
    updated_at = now()
  where id = v_ride.id returning * into v_ride;
  perform private.reprice_active_captain_promo_ride(v_ride, v_final_fare);
  select * into v_ride from public.rides where id = v_ride.id;
  update public.rides set customer_charge_amount = case when customer_charge_type = 'free' then 0 else v_final_fare end,
    fare_approval_status = 'approved', updated_at = now() where id = v_ride.id returning * into v_ride;
  insert into public.ride_route_results (ride_id, route_kind, distance_meters, duration_seconds, encoded_polyline)
  values (v_ride.id, 'captain_to_pickup', p_pickup_distance_meters, p_duration_seconds, p_encoded_polyline)
  on conflict (ride_id, route_kind) do update set distance_meters = excluded.distance_meters, duration_seconds = excluded.duration_seconds, encoded_polyline = excluded.encoded_polyline, created_at = now();
  update public.ride_offers set status = case when id = v_offer.id then 'accepted' else 'cancelled' end, responded_at = case when id = v_offer.id then now() else null end where ride_id = v_ride.id and status = 'offered';
  update public.captain_availability set is_online = false, updated_at = now() where captain_id = p_captain_id;
  insert into public.ride_status_history (ride_id, status, actor_type) values (v_ride.id, 'accepted', 'captain');
  return v_ride;
end;
$function$;

CREATE OR REPLACE FUNCTION public.apply_captain_road_distance(p_ride_id uuid, p_pickup_distance_meters integer, p_duration_seconds integer, p_encoded_polyline text)
 RETURNS rides
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ride public.rides;
  v_final_fare numeric(10,0);
  v_pickup_surcharge numeric(10,2);
begin
  if p_pickup_distance_meters not between 1 and 100000 or p_duration_seconds not between 1 and 43200 or char_length(p_encoded_polyline) not between 1 and 200000 then raise exception 'Invalid Google route'; end if;
  select * into v_ride from public.rides where id = p_ride_id and status = 'accepted' for update;
  if not found then raise exception 'Ride is not awaiting captain route'; end if;

  v_pickup_surcharge := case when v_ride.ride_type = 'bike' and v_ride.pricing_rule_version in ('prod-bike-20-2026-12-20', 'prod-bike-tiered-2026-12-20', 'prod-bike-launch-offer-v1') then ceil(greatest(0, p_pickup_distance_meters - 500)::numeric / 100) else 0 end;
  v_final_fare := private.round_fare_half_down(v_ride.estimated_fare + v_pickup_surcharge);
  update public.rides
  set pickup_distance_meters = p_pickup_distance_meters, pickup_surcharge = v_pickup_surcharge, final_fare = v_final_fare, updated_at = now()
  where id = p_ride_id
  returning * into v_ride;

  perform private.reprice_active_captain_promo_ride(v_ride, v_final_fare);
  select * into v_ride from public.rides where id = v_ride.id;
  update public.rides
  set customer_charge_amount = case when v_ride.customer_charge_type = 'free' then 0 else v_final_fare end,
      fare_approval_status = 'approved',
      updated_at = now()
  where id = v_ride.id
  returning * into v_ride;

  insert into public.ride_route_results (ride_id, route_kind, distance_meters, duration_seconds, encoded_polyline)
  values (p_ride_id, 'captain_to_pickup', p_pickup_distance_meters, p_duration_seconds, p_encoded_polyline)
  on conflict (ride_id, route_kind) do update set distance_meters = excluded.distance_meters, duration_seconds = excluded.duration_seconds, encoded_polyline = excluded.encoded_polyline, created_at = now();
  return v_ride;
end;
$function$;

CREATE OR REPLACE FUNCTION public.captain_free_ride_wallet()
 RETURNS TABLE(id uuid, ride_id uuid, amount_paise integer, status text, created_at timestamp with time zone, review_note text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select c.id, c.ride_id,
    (round(coalesce(e.amount, c.total_company_payable) * 100))::integer,
    case when s.payout_status = 'PAID' then 'paid'
         when v.status = 'REJECTED' then 'rejected'
         when v.status = 'APPROVED' then 'approved'
         else 'pending' end,
    c.verified_at, v.rejection_reason
  from public.captain_compensations c
  join public.rides r on r.id = c.ride_id
  join public.captain_ride_verifications v on v.compensation_id = c.id
  left join public.captain_settlement_earnings e on e.compensation_id = c.id
  left join public.captain_settlements s on s.id = e.settlement_id
  where auth.uid() is not null and c.captain_id = auth.uid()
    and r.status = 'completed' and ((r.customer_charge_type = 'free' or exists (select 1 from private.targeted_offer_redemptions tor where tor.ride_id = r.id and tor.state = 'completed')) or r.pricing_rule_version in ('prod-bike-launch-offer-v1','prod-auto-launch-offer-v1'))
    and c.total_company_payable > 0
  order by c.verified_at desc, c.id;
$function$;

CREATE OR REPLACE FUNCTION public.operator_captain_ride_verification_queue(p_status text DEFAULT 'PENDING'::text)
 RETURNS TABLE(compensation_id uuid, ride_id uuid, captain_id uuid, customer_name text, captain_name text, pickup_address text, drop_address text, normal_ride_fare numeric, customer_charge_amount numeric, customer_charge_type text, total_company_payable numeric, trip_distance_meters numeric, travelled_distance_km numeric, started_at timestamp with time zone, completed_at timestamp with time zone, pickup_otp_verified_at timestamp with time zone, payment_status text, payment_method text, verification_status text, rejection_reason text, gps_tracking_status text, gps_tracking_reasons text[], gps_sample_count integer, gps_expected_samples integer, gps_coverage_percent numeric, gps_largest_gap_seconds integer, gps_tracked_distance_meters numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_settlement_operator() then raise exception 'Settlement operator access is required'; end if;
  if p_status is not null and p_status not in ('PENDING', 'APPROVED', 'REJECTED') then raise exception 'Invalid verification status'; end if;
  return query select c.id, r.id, c.captain_id, customer.full_name, captain.full_name, r.pickup_address, r.drop_address,
    c.normal_ride_fare, r.customer_charge_amount, r.customer_charge_type, c.total_company_payable, r.trip_distance_meters, r.travelled_distance_km, r.started_at, r.completed_at, r.pickup_otp_verified_at, r.payment_status, r.payment_method, v.status, v.rejection_reason,
    m.tracking_status, m.tracking_reasons, m.sample_count, m.expected_samples, m.coverage_percent, m.largest_gap_seconds, m.tracked_distance_meters
  from public.captain_compensations c join public.rides r on r.id = c.ride_id join public.captain_ride_verifications v on v.compensation_id = c.id
    cross join lateral private.ride_gps_evidence_metrics(r.id) m
    left join public.profiles customer on customer.id = r.customer_id left join public.profiles captain on captain.id = c.captain_id
  where ((r.customer_charge_type = 'free' or exists (select 1 from private.targeted_offer_redemptions tor where tor.ride_id = r.id and tor.state = 'completed')) or r.pricing_rule_version in ('prod-bike-launch-offer-v1','prod-auto-launch-offer-v1')) and c.total_company_payable > 0 and (p_status is null or v.status = p_status)
  order by case m.tracking_status when 'suspicious' then 0 when 'incomplete' then 1 else 2 end, r.completed_at asc;
end;
$function$;

CREATE OR REPLACE FUNCTION public.operator_generate_captain_settlement(p_settlement_date date)
 RETURNS settlement_batches
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare b public.settlement_batches; s record;
begin
  if not public.is_settlement_operator() then raise exception 'Settlement operator access is required'; end if;
  if p_settlement_date is null or p_settlement_date > (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'Settlement date must not be in the future';
  end if;
  -- Serialize generation across dates so the same earning cannot be claimed twice.
  perform pg_advisory_xact_lock(hashtextextended('captain-settlement-generation', 0));
  insert into public.settlement_batches(settlement_date) values (p_settlement_date)
    on conflict (settlement_date) do nothing;
  select * into b from public.settlement_batches where settlement_date = p_settlement_date for update;
  if b.status <> 'DRAFT' then
    raise exception 'This batch is already approved. Generate a later draft batch for any newly approved rides';
  end if;
  for s in
    select distinct c.captain_id
    from public.captain_compensations c
    join public.rides r on r.id = c.ride_id
    join public.captain_ride_verifications v on v.compensation_id = c.id
    left join public.captain_settlement_earnings linked on linked.compensation_id = c.id
    where r.status = 'completed' and ((r.customer_charge_type = 'free' or exists (select 1 from private.targeted_offer_redemptions tor where tor.ride_id = r.id and tor.state = 'completed')) or r.pricing_rule_version in ('prod-bike-launch-offer-v1','prod-auto-launch-offer-v1'))
      and c.total_company_payable > 0 and v.status = 'APPROVED'
      and linked.compensation_id is null
      and (c.verified_at at time zone 'Asia/Kolkata')::date <= p_settlement_date
  loop
    insert into public.captain_settlements(batch_id, captain_id, gross_amount, adjustments, net_amount)
      values (b.id, s.captain_id, 0, 0, 0) on conflict (batch_id, captain_id) do nothing;
    insert into public.captain_settlement_earnings(settlement_id, compensation_id, amount)
      select cs.id, c.id, greatest(c.total_company_payable - coalesce(d.deduction, 0), 0)
      from public.captain_compensations c
      join public.rides r on r.id = c.ride_id
      join public.captain_ride_verifications v on v.compensation_id = c.id
      left join public.captain_settlement_earnings linked on linked.compensation_id = c.id
      left join lateral (select sum(app.amount_applied) as deduction
        from public.financial_adjustment_applications app
        join public.financial_adjustments a on a.id = app.adjustment_id
        where app.ride_id = c.ride_id and a.account_type = 'CAPTAIN') d on true
      join public.captain_settlements cs on cs.batch_id = b.id and cs.captain_id = c.captain_id
      where c.captain_id = s.captain_id and r.status = 'completed' and ((r.customer_charge_type = 'free' or exists (select 1 from private.targeted_offer_redemptions tor where tor.ride_id = r.id and tor.state = 'completed')) or r.pricing_rule_version in ('prod-bike-launch-offer-v1','prod-auto-launch-offer-v1'))
        and c.total_company_payable > 0 and v.status = 'APPROVED' and linked.compensation_id is null
        and (c.verified_at at time zone 'Asia/Kolkata')::date <= p_settlement_date
      on conflict (compensation_id) do nothing;
  end loop;
  update public.captain_settlements cs
  set gross_amount = totals.gross, adjustments = totals.net - totals.gross,
      net_amount = totals.net, updated_at = now()
  from (
    select e.settlement_id, sum(c.total_company_payable)::numeric as gross, sum(e.amount)::numeric as net
    from public.captain_settlement_earnings e
    join public.captain_compensations c on c.id = e.compensation_id
    join public.captain_settlements x on x.id = e.settlement_id
    where x.batch_id = b.id group by e.settlement_id
  ) totals
  where cs.id = totals.settlement_id and cs.payout_status = 'PENDING';
  update public.settlement_batches set
    total_captains = (select count(*) from public.captain_settlements where batch_id = b.id),
    total_amount = coalesce((select sum(net_amount) from public.captain_settlements where batch_id = b.id), 0)
    where id = b.id returning * into b;
  return b;
end;
$function$;

CREATE OR REPLACE FUNCTION public.operator_wallet_earnings_queue()
 RETURNS TABLE(credit_id uuid, captain_name text, ride_id uuid, amount_paise integer, credit_status text, created_at timestamp with time zone, review_note text, cashout_id uuid, cashout_status text, payout_method text, payout_details jsonb, reference text, reason text, earning_kind text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if auth.uid() is null or not public.is_settlement_operator() then
    raise exception 'Operator authorization required';
  end if;
  return query
  select q.credit_id, q.captain_name, q.ride_id, q.amount_paise, q.credit_status,
    q.created_at, q.review_note, q.cashout_id, q.cashout_status, q.payout_method,
    q.payout_details, q.reference,
    case c.campaign
      when 'ride_target_5' then 'Bonus for 5 completed rides'
      when 'ride_target_10' then 'Bonus for 10 completed rides'
      when 'ride_target_15' then 'Bonus for 15 completed rides'
      when 'regular_ride_fare' then 'Ride completed'
      when 'free_ride_fare' then 'Customer free ride'
      when 'offer_ride_fare' then 'Customer offer ride'
      else 'Bonus: ' || c.campaign end,
    'wallet_credit'::text
  from public.operator_wallet_queue() q
  join public.captain_wallet_credits c on c.id = q.credit_id
  union all
  select c.id, p.full_name, c.ride_id, round(coalesce(e.amount,c.total_company_payable)*100)::integer,
    case when s.payout_status = 'PAID' then 'paid'
         when v.status = 'REJECTED' then 'rejected'
         when v.status = 'APPROVED' then 'approved_for_settlement'
         else 'pending_verification' end,
    c.verified_at, v.rejection_reason, null::uuid, null::text, null::text,
    null::jsonb, null::text, case when r.customer_charge_type = 'free' then 'Customer free ride' else 'Customer discount' end::text, 'company_ride'::text
  from public.captain_compensations c
  join public.rides r on r.id = c.ride_id
  join public.captain_ride_verifications v on v.compensation_id = c.id
  left join public.profiles p on p.id = c.captain_id
  left join public.captain_settlement_earnings e on e.compensation_id = c.id
  left join public.captain_settlements s on s.id = e.settlement_id
  where r.status = 'completed' and ((r.customer_charge_type = 'free' or exists (select 1 from private.targeted_offer_redemptions tor where tor.ride_id = r.id and tor.state = 'completed')) or r.pricing_rule_version in ('prod-bike-launch-offer-v1','prod-auto-launch-offer-v1')) and c.total_company_payable > 0
  order by 6 desc;
end;
$function$;
