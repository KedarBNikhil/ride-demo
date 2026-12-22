-- Bike fare change; existing rides and auto fares retain their original rules.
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
  v_night_surcharge numeric(10,0) := 0;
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

  v_base_fare := case when p_ride_type = 'bike' then 20 else round((25 * power(1.5::numeric, p_passenger_count - 1))::numeric, 2) end;
  v_distance_surcharge := ceil(greatest(0, p_trip_distance_meters - 2000)::numeric / 100) * case when p_ride_type = 'bike' then 0.80 else 1 end;
  v_normal_fare := private.round_fare_half_down(v_base_fare + v_distance_surcharge);
  if (now() at time zone 'Asia/Kolkata')::time >= time '22:00' or (now() at time zone 'Asia/Kolkata')::time < time '06:00' then
    v_night_surcharge := private.round_fare_half_down(v_normal_fare * 1.25) - v_normal_fare;
    v_normal_fare := v_normal_fare + v_night_surcharge;
  end if;

  insert into public.rides (
    customer_id, ride_type, status, pickup_address, drop_address, pickup_latitude, pickup_longitude, drop_latitude, drop_longitude,
    passenger_count, pricing_rule_version, trip_distance_meters, base_fare, distance_surcharge, pickup_surcharge, night_surcharge, estimated_fare,
    fare_approval_status, pricing_policy_code, free_ride_sequence, pricing_distance_meters, customer_charge_amount,
    customer_charge_type, customer_charge_status, payment_status, payment_method
  ) values (
    p_customer_id, p_ride_type, 'searching', trim(p_pickup_address), trim(p_drop_address), p_pickup_latitude, p_pickup_longitude,
    p_drop_latitude, p_drop_longitude, p_passenger_count, case when p_ride_type = 'bike' then 'prod-bike-20-2026-12-20' else 'google-routes-fare-v3-2026-12-01' end, p_trip_distance_meters,
    v_base_fare, v_distance_surcharge, 0, v_night_surcharge, v_normal_fare, case when v_free then 'approved' else 'estimated' end,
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
  v_pickup_surcharge := case when v_ride.ride_type = 'bike' and v_ride.pricing_rule_version = 'prod-bike-20-2026-12-20' then ceil(greatest(0, p_pickup_distance_meters - 500)::numeric / 100) else 0 end;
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

  v_pickup_surcharge := case when v_ride.ride_type = 'bike' and v_ride.pricing_rule_version = 'prod-bike-20-2026-12-20' then ceil(greatest(0, p_pickup_distance_meters - 500)::numeric / 100) else 0 end;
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
