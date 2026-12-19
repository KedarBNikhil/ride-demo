-- Avoid the PostgreSQL KNN GiST reorder-queue row-locking bug. Adding zero
-- preserves the exact distance ordering while forcing a regular sort.
CREATE OR REPLACE FUNCTION public.dispatch_ride_round(p_ride_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_ride public.rides; v_round integer; v_pickup extensions.geography; v_radius integer;
begin
 select * into v_ride from public.rides where id=p_ride_id and status='searching' and captain_id is null for update;
 if not found or v_ride.pickup_latitude is null or v_ride.pickup_longitude is null then return 0; end if;
 if exists(select 1 from public.ride_offers where ride_id=p_ride_id and status='offered' and expires_at>now()) then return 0; end if;
 v_round := coalesce((select max(offer_round) from public.ride_offers where ride_id=p_ride_id),0)+1;
 v_radius := case when now()-coalesce(v_ride.search_started_at, v_ride.requested_at) >= interval '60 seconds' then 3000 when now()-coalesce(v_ride.search_started_at, v_ride.requested_at) >= interval '30 seconds' then 2250 else 1500 end;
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
  order by (a.location operator(extensions.<->) v_pickup) + 0.0, a.captain_id limit 3 for update of a skip locked
 ) insert into public.ride_offers(ride_id,captain_id,expires_at,offer_round,pickup_distance_meters,estimated_pickup_eta_seconds)
 select p_ride_id,captain_id,now()+interval '30 seconds',v_round,meters,greatest(60,ceil(meters/6.1)::integer) from candidates order by captain_id
 on conflict do nothing;
 return (select count(*) from public.ride_offers where ride_id=p_ride_id and offer_round=v_round and status='offered');
end $function$;
