-- Production pilot: preserve the established verified-phone and re-registration safeguards.
create or replace function private.pilot_first_ride_eligible(p_customer_id uuid, p_returning boolean)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.verified_indian_phone_for_user(p_customer_id) is not null
    and exists (select 1 from public.profiles p where p.id=p_customer_id and p.deleted_at is null)
    and (private.is_targeted_admin_exception(p_customer_id,null)
      or (not coalesce(p_returning,true) and exists (
        select 1 from public.user_app_roles ar where ar.user_id=p_customer_id
          and ar.app_variant='customer' and ar.registered_at >= '2026-12-14 00:00:00 Asia/Kolkata'::timestamptz)));
$$;
create or replace function private.pilot_radius_meters(a_lat numeric,a_lon numeric,b_lat numeric,b_lon numeric)
returns double precision language sql immutable strict set search_path = '' as $$
  select 12742000.0 * asin(sqrt(least(1.0, greatest(0.0,
    power(sin(radians((b_lat-a_lat)::double precision)/2),2) +
    cos(radians(a_lat::double precision))*cos(radians(b_lat::double precision))*
    power(sin(radians((b_lon-a_lon)::double precision)/2),2)))));
$$;
revoke all on function private.pilot_first_ride_eligible(uuid,boolean), private.pilot_radius_meters(numeric,numeric,numeric,numeric) from public, anon, authenticated;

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
  if v_ride.estimated_fare < v_offer.minimum_fare or
    (v_offer.maximum_distance_meters is not null and v_ride.trip_distance_meters > v_offer.maximum_distance_meters) then
    raise exception 'Ride does not meet offer conditions';
  end if;
  update public.customer_promotion_entitlements set state='released', released_at=now() where ride_id=v_ride_id and policy_code='staging-pilot-first-radius-20261214' and state='reserved';
  select customer_charge, company_payable into v_charge, v_discount
    from private.targeted_offer_amounts(v_ride.estimated_fare,v_offer.discount_type,v_offer.percentage,v_offer.maximum_discount);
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


CREATE OR REPLACE FUNCTION public.create_routed_ride(p_customer_id uuid, p_ride_type text, p_pickup_address text, p_drop_address text, p_pickup_latitude numeric, p_pickup_longitude numeric, p_drop_latitude numeric, p_drop_longitude numeric, p_passenger_count smallint, p_trip_distance_meters integer, p_trip_duration_seconds integer, p_encoded_polyline text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ride_id uuid;
  v_base_fare numeric(10,2);
  v_distance_surcharge numeric(10,2);
  v_normal_fare numeric(10,0);
  v_settings public.ride_pricing_settings;
  v_sequence smallint;
  v_free boolean := false;
  v_phone text;
  v_returning_customer boolean := false;
  v_active_captain_phone boolean := false;
begin
  if p_customer_id is null then raise exception 'Customer is required'; end if;
  if p_ride_type not in ('bike','auto') then raise exception 'Invalid ride type'; end if;
  if (p_ride_type = 'bike' and p_passenger_count <> 1) or (p_ride_type = 'auto' and p_passenger_count not between 1 and 3) then raise exception 'Invalid passenger count'; end if;
  if p_pickup_latitude not between -90 and 90 or p_pickup_longitude not between -180 and 180 or p_drop_latitude not between -90 and 90 or p_drop_longitude not between -180 and 180 then raise exception 'Valid pickup and drop locations are required'; end if;
  if char_length(trim(p_pickup_address)) not between 1 and 280 or char_length(trim(p_drop_address)) not between 1 and 280 then raise exception 'Pickup and destination are required'; end if;
  if p_trip_distance_meters not between 1 and 250000 or p_trip_duration_seconds not between 1 and 86400 or char_length(p_encoded_polyline) not between 1 and 200000 then raise exception 'Invalid Google route'; end if;

  if not exists (select 1 from public.profiles profile where profile.id = p_customer_id and profile.deleted_at is null) then
    raise exception 'An active customer account is required';
  end if;

  v_phone := private.lock_verified_phone_identity(p_customer_id);
  v_active_captain_phone := private.has_active_captain_for_verified_phone(p_customer_id);
  if v_phone is not null then
    select exists (
      select 1 from public.phone_registration_history history
      where history.normalized_phone_hash = extensions.digest(convert_to(v_phone, 'utf8'), 'sha256')
        and history.customer_registered
    ) into v_returning_customer;
  end if;

  if exists (select 1 from public.rides where customer_id = p_customer_id and status in ('requested','searching','accepted','arrived','in_progress')) then raise exception 'An active ride already exists'; end if;
  select * into v_settings from public.ride_pricing_settings where singleton for share;
  perform pg_advisory_xact_lock(hashtextextended(p_customer_id::text, 0));
  if exists (select 1 from public.rides where customer_id = p_customer_id and status in ('requested','searching','accepted','arrived','in_progress')) then raise exception 'An active ride already exists'; end if;

  if v_settings.promotion_enabled and ((v_settings.promotion_policy_code = 'staging-pilot-first-radius-20261214' and private.pilot_first_ride_eligible(p_customer_id, v_returning_customer) and private.pilot_radius_meters(p_pickup_latitude,p_pickup_longitude,p_drop_latitude,p_drop_longitude) <= v_settings.maximum_free_distance_meters) or (v_settings.promotion_policy_code <> 'staging-pilot-first-radius-20261214' and not v_returning_customer and not v_active_captain_phone and p_trip_distance_meters <= v_settings.maximum_free_distance_meters)) then
    select candidate.sequence into v_sequence
    from generate_series(1, v_settings.maximum_free_rides) as candidate(sequence)
    where not exists (
      select 1 from public.customer_promotion_entitlements entitlement
      where entitlement.customer_id = p_customer_id
        and entitlement.policy_code = v_settings.promotion_policy_code
        and entitlement.sequence = candidate.sequence
        and entitlement.state in ('reserved', 'completed')
    )
    order by candidate.sequence
    limit 1;
    v_free := v_sequence is not null;
  end if;

  v_base_fare := case when p_ride_type = 'bike' then 16 else round((25 * power(1.5::numeric, p_passenger_count - 1))::numeric, 2) end;
  v_distance_surcharge := ceil(greatest(0, p_trip_distance_meters - 2000)::numeric / 100) * 1;
  v_normal_fare := private.round_fare_half_down(v_base_fare + v_distance_surcharge);

  insert into public.rides (
    customer_id, ride_type, status, pickup_address, drop_address, pickup_latitude, pickup_longitude, drop_latitude, drop_longitude,
    passenger_count, pricing_rule_version, trip_distance_meters, base_fare, distance_surcharge, pickup_surcharge, estimated_fare,
    fare_approval_status, pricing_policy_code, free_ride_sequence, pricing_distance_meters, customer_charge_amount,
    customer_charge_type, customer_charge_status, payment_status, payment_method
  ) values (
    p_customer_id, p_ride_type, 'searching', trim(p_pickup_address), trim(p_drop_address), p_pickup_latitude, p_pickup_longitude,
    p_drop_latitude, p_drop_longitude, p_passenger_count, 'google-routes-fare-v3-2026-12-01', p_trip_distance_meters,
    v_base_fare, v_distance_surcharge, 0, v_normal_fare, case when v_free then 'approved' else 'estimated' end,
    v_settings.promotion_policy_code, v_sequence, p_trip_distance_meters, case when v_free then 0 else v_normal_fare end,
    case when v_free then 'free' else 'standard' end, case when v_free then 'not_required' else 'pending' end,
    case when v_free then 'not_required' else 'pending' end, null
  ) returning id into v_ride_id;

  if v_free then
    insert into public.customer_promotion_entitlements(customer_id, ride_id, policy_code, sequence)
    values (p_customer_id, v_ride_id, v_settings.promotion_policy_code, v_sequence);
  end if;

  insert into public.ride_route_results (ride_id, route_kind, distance_meters, duration_seconds, encoded_polyline)
  values (v_ride_id, 'initial_trip', p_trip_distance_meters, p_trip_duration_seconds, p_encoded_polyline);
  perform public.dispatch_ride_round(v_ride_id);
  return v_ride_id;
end;
$function$;


CREATE OR REPLACE FUNCTION public.customer_promotion_status()
 RETURNS TABLE(promotion_enabled boolean, policy_code text, maximum_free_rides smallint, maximum_free_distance_meters integer, completed_free_rides integer, reserved_free_rides integer, remaining_free_rides integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_settings public.ride_pricing_settings;
  v_phone text;
  v_returning_customer boolean := false;
  v_active_captain_phone boolean := false;
begin
  perform public.require_pilot_user('customer');
  select * into v_settings from public.ride_pricing_settings where singleton;
  v_phone := private.lock_verified_phone_identity(auth.uid());
  v_active_captain_phone := private.has_active_captain_for_verified_phone(auth.uid());
  if v_phone is not null then
    select exists (
      select 1 from public.phone_registration_history history
      where history.normalized_phone_hash = extensions.digest(convert_to(v_phone, 'utf8'), 'sha256')
        and history.customer_registered
    ) into v_returning_customer;
  end if;

  return query
  select v_settings.promotion_enabled and (case when v_settings.promotion_policy_code = 'staging-pilot-first-radius-20261214' then private.pilot_first_ride_eligible(auth.uid(), v_returning_customer) else not v_returning_customer and not v_active_captain_phone end),
    v_settings.promotion_policy_code, v_settings.maximum_free_rides, v_settings.maximum_free_distance_meters,
    count(*) filter (where entitlement.state = 'completed')::integer,
    count(*) filter (where entitlement.state = 'reserved')::integer,
    case when (case when v_settings.promotion_policy_code = 'staging-pilot-first-radius-20261214' then not private.pilot_first_ride_eligible(auth.uid(), v_returning_customer) else v_returning_customer or v_active_captain_phone end) then 0
      else greatest(0, v_settings.maximum_free_rides - count(*) filter (where entitlement.state in ('completed','reserved')))
    end::integer
  from public.customer_promotion_entitlements entitlement
  where entitlement.customer_id = auth.uid()
    and entitlement.policy_code = v_settings.promotion_policy_code;
end;
$function$;


CREATE OR REPLACE FUNCTION private.reprice_active_captain_promo_ride(p_ride rides, p_final_fare numeric)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_ride.customer_charge_type <> 'free' or private.is_targeted_admin_exception(p_ride.customer_id,p_ride.id) or (p_ride.pricing_policy_code = 'staging-pilot-first-radius-20261214' and exists (select 1 from public.customer_promotion_entitlements e where e.ride_id=p_ride.id and e.customer_id=p_ride.customer_id and e.policy_code='staging-pilot-first-radius-20261214' and e.state='reserved')) then
    return false;
  end if;

  perform private.lock_verified_phone_identity(p_ride.customer_id);
  if not private.has_active_captain_for_verified_phone(p_ride.customer_id) then
    return false;
  end if;

  update public.customer_promotion_entitlements
  set state = 'released', released_at = now()
  where ride_id = p_ride.id and state = 'reserved';

  update public.rides
  set customer_charge_amount = p_final_fare,
      customer_charge_type = 'standard',
      customer_charge_status = 'pending',
      payment_status = 'pending',
      payment_method = null,
      fare_approval_status = case when coalesce(p_ride.pickup_surcharge, 0) > 0 then 'pending' else 'approved' end,
      updated_at = now()
  where id = p_ride.id;

  return true;
end;
$function$;

update public.ride_pricing_settings set promotion_enabled=true, maximum_free_rides=1, maximum_free_distance_meters=3000, promotion_environment='demo', promotion_policy_code='staging-pilot-first-radius-20261214', updated_at=now() where singleton;

