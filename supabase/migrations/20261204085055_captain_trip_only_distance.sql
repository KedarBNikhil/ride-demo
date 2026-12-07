-- The route to pickup remains available for dispatch; it is not driven trip distance.
create or replace function private.captain_trip_distance_km(p_ride_id uuid, p_travelled numeric, p_trip_meters numeric)
returns numeric language sql stable set search_path='' as $$
  select case when p_travelled > 0 then p_travelled
    when p_travelled = 0 and (select count(*) from (select 1 from public.ride_location_samples s where s.ride_id=p_ride_id limit 2) samples)=2 then 0
    else coalesce(p_trip_meters / 1000.0, 0) end;
$$;
revoke all on function private.captain_trip_distance_km(uuid,numeric,numeric) from public,anon,authenticated;

create or replace function public.captain_daily_analytics(p_month_start date)
returns table(day date, completed_rides integer, total_earnings numeric, ride_km numeric, pickup_km numeric, last_ride_earnings numeric, last_ride_km numeric)
language sql security definer set search_path='' as $$
  with bounds as (select date_trunc('month',p_month_start::timestamp) at time zone 'Asia/Kolkata' starts_at,
    (date_trunc('month',p_month_start::timestamp)+interval '1 month') at time zone 'Asia/Kolkata' ends_at),
  trips as (select r.*,coalesce(c.captain_earning_amount,r.final_fare,r.estimated_fare,0) earning,
    (coalesce(r.completed_at,r.requested_at) at time zone 'Asia/Kolkata')::date ride_day,
    private.captain_trip_distance_km(r.id,r.travelled_distance_km,r.trip_distance_meters) trip_km
    from public.rides r left join public.captain_compensations c on c.ride_id=r.id cross join bounds b
    where r.captain_id=auth.uid() and r.status='completed'
      and coalesce(r.completed_at,r.requested_at)>=b.starts_at and coalesce(r.completed_at,r.requested_at)<b.ends_at),
  ranked as (select *,row_number() over(partition by ride_day order by coalesce(completed_at,requested_at) desc,id desc) rn from trips)
  select ride_day,count(*)::integer,sum(earning),sum(trip_km),0::numeric,
    max(earning) filter(where rn=1),max(trip_km) filter(where rn=1) from ranked group by ride_day order by ride_day;
$$;

create or replace function public.captain_ride_detail(p_ride_id uuid)
returns table(ride_id uuid,status text,pickup_address text,drop_address text,pickup_latitude numeric,pickup_longitude numeric,drop_latitude numeric,drop_longitude numeric,estimated_fare numeric,final_fare numeric,base_fare numeric,distance_surcharge numeric,pickup_surcharge numeric,trip_distance_meters numeric,travelled_distance_km numeric,pickup_distance_meters numeric,pickup_duration_seconds integer,trip_duration_seconds integer,started_at timestamptz,completed_at timestamptz,customer_name text,customer_phone text)
language sql security definer set search_path='' as $$
  select ride.id,ride.status,ride.pickup_address,ride.drop_address,ride.pickup_latitude,ride.pickup_longitude,ride.drop_latitude,ride.drop_longitude,
    ride.estimated_fare,ride.final_fare,ride.base_fare,ride.distance_surcharge,ride.pickup_surcharge,ride.trip_distance_meters,
    case when ride.status='completed' then private.captain_trip_distance_km(ride.id,ride.travelled_distance_km,ride.trip_distance_meters) else ride.travelled_distance_km end,
    ride.pickup_distance_meters,pickup_route.duration_seconds,trip_route.duration_seconds,ride.started_at,ride.completed_at,
    nullif(trim(customer.full_name),''),nullif(trim(customer.phone),'')
  from public.rides ride join public.profiles customer on customer.id=ride.customer_id
    left join public.ride_route_results pickup_route on pickup_route.ride_id=ride.id and pickup_route.route_kind='captain_to_pickup'
    left join public.ride_route_results trip_route on trip_route.ride_id=ride.id and trip_route.route_kind='initial_trip'
  where ride.id=p_ride_id and ride.captain_id=auth.uid();
$$;

-- Keep group bonus eligibility consistent with the captain's daily totals.
do $$
declare definition text; changed text;
begin
  select pg_get_functiondef('private.captain_bonus_candidates(jsonb)'::regprocedure) into definition;
  changed := replace(definition,'coalesce(rd.travelled_distance_km,rd.trip_distance_meters/1000.0,0)','private.captain_trip_distance_km(rd.id,rd.travelled_distance_km,rd.trip_distance_meters)');
  if definition=changed then raise exception 'Captain bonus distance expression not found'; end if;
  execute changed;
end $$;
