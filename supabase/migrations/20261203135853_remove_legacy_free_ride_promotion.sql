-- Retire the global five-ride offer. Historical entitlements and settlements remain intact.
update public.ride_pricing_settings set promotion_enabled = false, free_customer_rides_enabled = false where singleton;

create or replace function public.create_routed_ride(
  p_customer_id uuid, p_ride_type text, p_pickup_address text, p_drop_address text,
  p_pickup_latitude numeric, p_pickup_longitude numeric, p_drop_latitude numeric, p_drop_longitude numeric,
  p_passenger_count smallint, p_trip_distance_meters integer, p_trip_duration_seconds integer, p_encoded_polyline text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ride_id uuid;
  v_base_fare numeric(10,2);
  v_distance_surcharge numeric(10,2);
  v_normal_fare numeric(10,0);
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

  if exists (select 1 from public.rides where customer_id = p_customer_id and status in ('requested','searching','accepted','arrived','in_progress')) then raise exception 'An active ride already exists'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_customer_id::text, 0));
  if exists (select 1 from public.rides where customer_id = p_customer_id and status in ('requested','searching','accepted','arrived','in_progress')) then raise exception 'An active ride already exists'; end if;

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
    v_base_fare, v_distance_surcharge, 0, v_normal_fare, 'estimated',
    null, null, p_trip_distance_meters, v_normal_fare,
    'standard', 'pending', 'pending', null
  ) returning id into v_ride_id;

  insert into public.ride_route_results (ride_id, route_kind, distance_meters, duration_seconds, encoded_polyline)
  values (v_ride_id, 'initial_trip', p_trip_distance_meters, p_trip_duration_seconds, p_encoded_polyline);
  perform public.dispatch_ride_round(v_ride_id);
  return v_ride_id;
end;
$$;

revoke all on function public.create_routed_ride(uuid,text,text,text,numeric,numeric,numeric,numeric,smallint,integer,integer,text) from public, anon, authenticated;
grant execute on function public.create_routed_ride(uuid,text,text,text,numeric,numeric,numeric,numeric,smallint,integer,integer,text) to service_role;

-- Keep the existing RPC contract for already installed Customer apps.
create or replace function public.customer_promotion_status()
returns table (promotion_enabled boolean, policy_code text, maximum_free_rides smallint, maximum_free_distance_meters integer, completed_free_rides integer, reserved_free_rides integer, remaining_free_rides integer)
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_pilot_user('customer');
  return query select false, null::text, 0::smallint, 0, 0, 0, 0;
end;
$$;
