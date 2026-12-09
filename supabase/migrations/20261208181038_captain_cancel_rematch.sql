-- A fresh search deadline is separate from the original booking timestamp.
alter table public.rides add column if not exists cancellation_actor text;
alter table public.rides add column if not exists search_started_at timestamptz;

-- Apply only to the staging definitions we inspected; abort on unexpected drift.
do $$
declare original text; revised text;
begin
  original := pg_get_functiondef('public.dispatch_ride_round(uuid)'::regprocedure);
  revised := replace(original, 'v_ride.requested_at', 'coalesce(v_ride.search_started_at, v_ride.requested_at)');
  if revised = original then raise exception 'dispatch_ride_round definition changed'; end if;
  execute revised;
  original := pg_get_functiondef('public.process_dispatch_timeouts()'::regprocedure);
  revised := replace(original, 'requested_at <= now()', 'coalesce(search_started_at, requested_at) <= now()');
  if revised = original then raise exception 'process_dispatch_timeouts definition changed'; end if;
  execute revised;
end $$;

create or replace function public.captain_cancel_before_pickup(p_ride_id uuid)
returns public.rides language plpgsql security definer set search_path = '' as $$
declare v_ride public.rides; v_captain uuid := auth.uid();
begin
  perform public.require_pilot_user('captain');
  select * into v_ride from public.rides where id = p_ride_id and captain_id = v_captain for update;
  if not found or v_ride.status <> 'accepted' then raise exception 'Ride can no longer be cancelled'; end if;
  update public.ride_offers set status = 'cancelled', responded_at = null
    where ride_id = v_ride.id and status in ('offered', 'accepted');
  update public.rides set status = 'searching', captain_id = null, accepted_at = null,
    captain_latitude = null, captain_longitude = null, pickup_distance_meters = null,
    pickup_surcharge = 0, queued_after_ride_id = null, final_fare = null,
    cancellation_actor = 'captain', cancellation_reason_code = null, cancellation_reason_detail = null,
    cancelled_at = null, cancellation_charge = 0, search_started_at = now(), updated_at = now()
    where id = v_ride.id returning * into v_ride;
  delete from public.ride_route_results where ride_id = v_ride.id and route_kind = 'captain_to_pickup';
  update public.captain_availability set is_online = not exists (
    select 1 from public.rides where captain_id = v_captain and status in ('accepted','arrived','in_progress')
  ), updated_at = now() where captain_id = v_captain;
  insert into public.ride_status_history (ride_id, status, actor_type) values (v_ride.id, 'searching', 'captain');
  perform public.dispatch_ride_round(v_ride.id);
  return v_ride;
end $$;
revoke all on function public.captain_cancel_before_pickup(uuid) from public, anon;
grant execute on function public.captain_cancel_before_pickup(uuid) to authenticated;

-- Clear the rematch marker when the next captain accepts.
create or replace function private.clear_captain_rematch_marker()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.status = 'searching' and new.status = 'accepted' then new.cancellation_actor := null; end if;
  return new;
end $$;
drop trigger if exists rides_clear_captain_rematch_marker on public.rides;
create trigger rides_clear_captain_rematch_marker before update of status on public.rides
for each row execute function private.clear_captain_rematch_marker();
