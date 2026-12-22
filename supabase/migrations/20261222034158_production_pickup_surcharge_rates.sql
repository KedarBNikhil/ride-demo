-- Change only the authoritative pickup surcharge calculation. Preserve all
-- other production fare, promotion, and ride-acceptance behavior.
do $migration$
declare
  fn regprocedure;
  definition text;
  old_rule constant text := $old$v_pickup_surcharge := case when v_ride.ride_type = 'bike' and v_ride.pricing_rule_version in ('prod-bike-20-2026-12-20', 'prod-bike-tiered-2026-12-20', 'prod-bike-launch-offer-v1') then ceil(greatest(0, p_pickup_distance_meters - 500)::numeric / 100) else 0 end;$old$;
  new_rule constant text := $new$v_pickup_surcharge := case when v_ride.ride_type = 'bike' then ceil(greatest(0, p_pickup_distance_meters - 500)::numeric / 250) when v_ride.ride_type = 'auto' then ceil(greatest(0, p_pickup_distance_meters - 500)::numeric / 200) else 0 end;$new$;
begin
  foreach fn in array array[
    'public.accept_ride_offer_with_pickup_route(uuid,uuid,integer,integer,text)'::regprocedure,
    'public.apply_captain_road_distance(uuid,integer,integer,text)'::regprocedure
  ] loop
    definition := pg_get_functiondef(fn);
    if position(old_rule in definition) = 0 or position(old_rule in replace(definition, old_rule, '')) <> 0 then
      raise exception 'Unexpected pickup pricing in %, migration aborted', fn;
    end if;
    execute replace(definition, old_rule, new_rule);
  end loop;
end
$migration$;
