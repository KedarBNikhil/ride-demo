-- Approved six-landmark operating area. Polygon coordinates are longitude, latitude.
create or replace function public.is_nandyal_service_location(p_latitude numeric, p_longitude numeric)
returns boolean language sql immutable set search_path = '' as $$
 select coalesce(p_latitude between -90 and 90 and p_longitude between -180 and 180 and
 extensions.st_covers(extensions.st_geomfromtext('POLYGON((78.4676543 15.4412707,78.5146156 15.4429616,78.522434 15.475548,78.5097227 15.5044926,78.459594 15.508910,78.4189913 15.4922086,78.4676543 15.4412707))',4326), extensions.st_setsrid(extensions.st_makepoint(p_longitude::double precision,p_latitude::double precision),4326)), false)
$$;
grant execute on function public.is_nandyal_service_location(numeric,numeric) to authenticated, service_role;

-- Check every new request, including clients with older app versions.
create or replace function private.enforce_nandyal_booking_area() returns trigger language plpgsql set search_path = '' as $$
begin
 if not public.is_nandyal_service_location(new.pickup_latitude,new.pickup_longitude) then raise exception 'PICKUP_OUTSIDE_SERVICE_AREA'; end if;
 if not public.is_nandyal_service_location(new.drop_latitude,new.drop_longitude) then raise exception 'DROP_OUTSIDE_SERVICE_AREA'; end if;
 return new;
end $$;
drop trigger if exists enforce_nandyal_booking_area on public.rides;
create trigger enforce_nandyal_booking_area before insert on public.rides for each row execute function private.enforce_nandyal_booking_area();

-- An out-of-area availability update leaves the Captain offline; active rides are untouched.
create or replace function private.enforce_nandyal_availability() returns trigger language plpgsql set search_path = '' as $$
begin
 if new.is_online and not public.is_nandyal_service_location(new.latitude,new.longitude) then new.is_online := false; end if;
 return new;
end $$;
drop trigger if exists enforce_nandyal_availability on public.captain_availability;
create trigger enforce_nandyal_availability before insert or update of is_online,latitude,longitude on public.captain_availability for each row execute function private.enforce_nandyal_availability();

-- Start at 1.5 km; expand to 2.25 km after 30 seconds and 3 km after 60 seconds.
-- All searches require a fresh, in-area Captain location. No unbounded fallback.
create or replace function public.dispatch_ride_round(p_ride_id uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_ride public.rides; v_round integer; v_pickup extensions.geography; v_radius integer;
begin
 select * into v_ride from public.rides where id=p_ride_id and status='searching' and captain_id is null for update;
 if not found or v_ride.pickup_latitude is null or v_ride.pickup_longitude is null then return 0; end if;
 if exists(select 1 from public.ride_offers where ride_id=p_ride_id and status='offered' and expires_at>now()) then return 0; end if;
 v_round := coalesce((select max(offer_round) from public.ride_offers where ride_id=p_ride_id),0)+1;
 v_radius := case when now()-v_ride.requested_at >= interval '60 seconds' then 3000 when now()-v_ride.requested_at >= interval '30 seconds' then 2250 else 1500 end;
 v_pickup := extensions.st_setsrid(extensions.st_makepoint(v_ride.pickup_longitude,v_ride.pickup_latitude),4326)::extensions.geography;
 with candidates as (
  select a.captain_id, extensions.st_distance(a.location,v_pickup) as meters
  from public.captain_availability a join public.captain_profiles c on c.user_id=a.captain_id
  where a.is_online and c.vehicle_type=v_ride.ride_type and a.location is not null and a.updated_at>now()-interval '90 seconds'
   and public.is_nandyal_service_location(a.latitude,a.longitude)
   and extensions.st_dwithin(a.location,v_pickup,v_radius)
   and not exists(select 1 from public.rides active where active.captain_id=a.captain_id and active.status in ('accepted','arrived','in_progress'))
   and not exists(select 1 from public.ride_offers o where o.captain_id=a.captain_id and o.status='offered' and o.expires_at>now())
   and not exists(select 1 from public.ride_offers o where o.ride_id=p_ride_id and o.captain_id=a.captain_id)
  order by a.location operator(extensions.<->) v_pickup limit 3
 ) insert into public.ride_offers(ride_id,captain_id,expires_at,offer_round,pickup_distance_meters,estimated_pickup_eta_seconds)
 select p_ride_id,captain_id,now()+interval '30 seconds',v_round,meters,greatest(60,ceil(meters/6.1)::integer) from candidates
 on conflict(ride_id,captain_id) do nothing;
 return (select count(*) from public.ride_offers where ride_id=p_ride_id and offer_round=v_round and status='offered');
end $$;
revoke all on function public.dispatch_ride_round(uuid) from public, anon, authenticated;

-- Apply the same service area and gradual radius to queued next-ride offers.
create or replace function public.offer_near_completion_ride(
  p_captain_id uuid,
  p_remaining_distance_meters integer
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_active public.rides;
  v_offer_ride public.rides;
  v_offer_id uuid;
  v_captain_location extensions.geography;
begin
  if p_captain_id is null or p_remaining_distance_meters not between 1 and 500 then
    raise exception 'Captain is not near the destination';
  end if;

  select * into v_active
  from public.rides
  where captain_id = p_captain_id and status = 'in_progress'
  order by started_at desc
  limit 1
  for update;
  if not found or not public.is_nandyal_service_location(v_active.captain_latitude, v_active.captain_longitude) then return null; end if;
  if exists (
    select 1 from public.rides
    where captain_id = p_captain_id and queued_after_ride_id is not null
      and status in ('accepted', 'arrived', 'in_progress')
  ) then return null; end if;
  if exists (
    select 1 from public.ride_offers
    where captain_id = p_captain_id and status = 'offered' and expires_at > now()
  ) then return null; end if;

  v_captain_location := extensions.st_setsrid(
    extensions.st_makepoint(v_active.captain_longitude, v_active.captain_latitude), 4326
  )::extensions.geography;

  select ride.* into v_offer_ride
  from public.rides ride
  join public.captain_profiles captain on captain.user_id = p_captain_id
  where ride.status = 'searching' and ride.captain_id is null
    and ride.ride_type = captain.vehicle_type
    and ride.pickup_latitude is not null and ride.pickup_longitude is not null
    and extensions.st_dwithin(
      extensions.st_setsrid(extensions.st_makepoint(ride.pickup_longitude, ride.pickup_latitude), 4326)::extensions.geography,
      v_captain_location,
      case when now() - ride.requested_at >= interval '60 seconds' then 3000 when now() - ride.requested_at >= interval '30 seconds' then 2250 else 1500 end
    )
    and not exists (
      select 1 from public.ride_offers prior
      where prior.ride_id = ride.id and prior.captain_id = p_captain_id
    )
  order by extensions.st_distance(
    extensions.st_setsrid(extensions.st_makepoint(ride.pickup_longitude, ride.pickup_latitude), 4326)::extensions.geography,
    v_captain_location
  ), ride.requested_at
  limit 1
  for update skip locked;
  if not found then return null; end if;

  insert into public.ride_offers (
    ride_id, captain_id, expires_at, offer_round,
    active_ride_remaining_meters
  ) values (
    v_offer_ride.id, p_captain_id, now() + interval '30 seconds',
    coalesce((select max(offer_round) from public.ride_offers where ride_id = v_offer_ride.id), 0) + 1,
    p_remaining_distance_meters
  ) returning id into v_offer_id;
  return v_offer_id;
end;
$$;

-- Withdraw pending offers when a Captain leaves the service area.
create or replace function private.close_outside_captain_offers() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if not public.is_nandyal_service_location(new.latitude,new.longitude) then
   update public.ride_offers set status='cancelled', responded_at=null
   where captain_id=new.captain_id and status='offered';
 end if;
 return new;
end $$;
drop trigger if exists close_outside_captain_offers on public.captain_availability;
create trigger close_outside_captain_offers after insert or update of latitude,longitude on public.captain_availability for each row execute function private.close_outside_captain_offers();
revoke all on function private.close_outside_captain_offers() from public,anon,authenticated;
