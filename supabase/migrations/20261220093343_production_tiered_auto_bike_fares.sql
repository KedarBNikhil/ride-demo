-- Change only new trip fares; retain pickup/night policies and existing rides.
do $migration$
declare
  fn regprocedure;
  definition text;
  updated text;
  old_fares constant text := $old$  v_base_fare := case when p_ride_type = 'bike' then 20 else round((25 * power(1.5::numeric, p_passenger_count - 1))::numeric, 2) end;
  v_distance_surcharge := ceil(greatest(0, p_trip_distance_meters - 2000)::numeric / 100) * case when p_ride_type = 'bike' then 0.80 else 1 end;$old$;
  new_fares constant text := $new$  v_base_fare := case when p_ride_type = 'bike' then 18 when p_passenger_count = 3 then 49 else 39 end;
  v_distance_surcharge := case when p_ride_type = 'bike' then
    least(20, ceil(greatest(0, p_trip_distance_meters - 2000)::numeric / 100)) * 0.80
    + greatest(0, ceil(greatest(0, p_trip_distance_meters - 2000)::numeric / 100) - 20) * 0.40
  else
    least(20, ceil(greatest(0, p_trip_distance_meters - 2000)::numeric / 100)) * 0.70
    + greatest(0, ceil(greatest(0, p_trip_distance_meters - 2000)::numeric / 100) - 20)
  end;$new$;
  old_version constant text := $old$p_passenger_count, case when p_ride_type = 'bike' then 'prod-bike-20-2026-12-20' else 'google-routes-fare-v3-2026-12-01' end, p_trip_distance_meters,$old$;
  new_version constant text := $new$case when p_ride_type = 'auto' then greatest(2, p_passenger_count) else 1 end, case when p_ride_type = 'bike' then 'prod-bike-tiered-2026-12-20' else 'prod-auto-tiered-2026-12-20' end, p_trip_distance_meters,$new$;
begin
  fn := 'public.create_routed_ride(uuid,text,text,text,numeric,numeric,numeric,numeric,smallint,integer,integer,text)'::regprocedure;
  definition := pg_get_functiondef(fn);
  if position(old_fares in definition) = 0 or position(old_version in definition) = 0 then
    raise exception 'Unexpected production booking function; fare migration aborted';
  end if;
  updated := replace(replace(definition, old_fares, new_fares), old_version, new_version);
  execute updated;

  foreach fn in array array[
    'public.accept_ride_offer_with_pickup_route(uuid,uuid,integer,integer,text)'::regprocedure,
    'public.apply_captain_road_distance(uuid,integer,integer,text)'::regprocedure
  ] loop
    definition := pg_get_functiondef(fn);
    if position('v_ride.pricing_rule_version = ''prod-bike-20-2026-12-20''' in definition) = 0 then
      raise exception 'Unexpected production pickup function %; fare migration aborted', fn;
    end if;
    updated := replace(definition,
      'v_ride.pricing_rule_version = ''prod-bike-20-2026-12-20''',
      'v_ride.pricing_rule_version in (''prod-bike-20-2026-12-20'', ''prod-bike-tiered-2026-12-20'')');
    execute updated;
  end loop;
end
$migration$;
