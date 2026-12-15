-- Background location refreshes an existing online state, but never creates it.
-- In particular, a late location cannot undo an offline action or ride acceptance.
create or replace function public.captain_refresh_online_location(
  p_latitude numeric, p_longitude numeric, p_recorded_at timestamptz
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_online boolean;
begin
  perform public.require_pilot_user('captain');
  if p_latitude is null or p_longitude is null or p_latitude not between -90 and 90 or p_longitude not between -180 and 180
     or p_recorded_at is null or p_recorded_at < now() - interval '90 seconds' or p_recorded_at > now() + interval '2 minutes' then
    raise exception 'INVALID_PRESENCE_LOCATION';
  end if;
  update public.captain_availability a
     set latitude = p_latitude, longitude = p_longitude, updated_at = now()
   where a.captain_id = auth.uid() and a.is_online
     and not exists (select 1 from public.rides r where r.captain_id = auth.uid() and r.status in ('accepted', 'arrived', 'in_progress'))
  returning a.is_online into v_online;
  return coalesce(v_online, false);
end;
$$;
revoke all on function public.captain_refresh_online_location(numeric, numeric, timestamptz) from public, anon;
grant execute on function public.captain_refresh_online_location(numeric, numeric, timestamptz) to authenticated;
