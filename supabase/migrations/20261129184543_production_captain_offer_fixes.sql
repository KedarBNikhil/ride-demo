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
  v_final_fare := private.round_fare_half_down(v_ride.estimated_fare);
  update public.rides set captain_id = p_captain_id, status = 'accepted', accepted_at = now(), pickup_distance_meters = p_pickup_distance_meters,
    pickup_surcharge = 0, final_fare = v_final_fare,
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

CREATE OR REPLACE FUNCTION public.respond_to_ride_offer(p_offer_id uuid, p_accept boolean)
 RETURNS rides
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_offer public.ride_offers; v_ride public.rides;
begin
  perform public.require_production_user();
  if p_accept then raise exception 'Captain acceptance must use the pickup-route service'; end if;
  select * into v_offer from public.ride_offers where id = p_offer_id;
  if not found or v_offer.captain_id <> auth.uid() or v_offer.status <> 'offered' or v_offer.expires_at <= now() then raise exception 'Offer is no longer available'; end if;
  select * into v_ride from public.rides where id = v_offer.ride_id and status = 'searching' and captain_id is null for update;
  if not found then raise exception 'Ride was already accepted or cancelled'; end if;
  select * into v_offer from public.ride_offers where id = p_offer_id and ride_id = v_ride.id for update;
  if not found or v_offer.captain_id <> auth.uid() or v_offer.status <> 'offered' or v_offer.expires_at <= now() then raise exception 'Offer is no longer available'; end if;
  update public.ride_offers set status = 'rejected', responded_at = now() where id = v_offer.id;
  perform public.dispatch_ride_round(v_offer.ride_id);
  select * into v_ride from public.rides where id = v_offer.ride_id;
  return v_ride;
end;
$function$;

revoke all on function public.accept_ride_offer_with_pickup_route(uuid, uuid, integer, integer, text) from public, anon, authenticated;
grant execute on function public.accept_ride_offer_with_pickup_route(uuid, uuid, integer, integer, text) to service_role;
revoke all on function public.respond_to_ride_offer(uuid, boolean) from public, anon;
grant execute on function public.respond_to_ride_offer(uuid, boolean) to authenticated;


-- Return only the outcome of an offer owned by the signed-in Captain.
create or replace function public.captain_offer_resolution(p_offer_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_result text;
begin
  perform public.require_production_user();
  select case
    when r.captain_id is not null and r.captain_id <> auth.uid()
      and r.status in ('accepted', 'arrived', 'in_progress', 'completed')
      then 'accepted_by_other'
    when r.captain_id = auth.uid()
      and r.status in ('accepted', 'arrived', 'in_progress', 'completed')
      then 'accepted_by_you'
    when o.status = 'offered' and o.expires_at > now() and r.status = 'searching'
      then 'pending'
    else 'unavailable'
  end into v_result
  from public.ride_offers o
  join public.rides r on r.id = o.ride_id
  where o.id = p_offer_id and o.captain_id = auth.uid();
  if not found then raise exception 'Offer not found'; end if;
  return v_result;
end;
$$;

revoke all on function public.captain_offer_resolution(uuid) from public, anon;
grant execute on function public.captain_offer_resolution(uuid) to authenticated;
