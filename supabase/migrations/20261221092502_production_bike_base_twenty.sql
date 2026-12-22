-- Update only the original bike base fare for newly created rides.
do $migration$
declare
  definition text;
  old_text constant text := 'when p_ride_type = ''bike'' then 18 when p_passenger_count = 3 then 49 else 39 end';
  new_text constant text := 'when p_ride_type = ''bike'' then 20 when p_passenger_count = 3 then 49 else 39 end';
begin
  select pg_get_functiondef('public.create_routed_ride(uuid,text,text,text,numeric,numeric,numeric,numeric,smallint,integer,integer,text)'::regprocedure) into definition;
  if (length(definition) - length(replace(definition, old_text, ''))) / length(old_text) <> 1 then
    raise exception 'Unexpected create_routed_ride definition; bike base fare not changed';
  end if;
  execute replace(definition, old_text, new_text);
end
$migration$;

-- Apply the bike reduction across the trip fare, including the base. Older
-- rides retain their original calculation when their stored base is below 20.
create or replace function private.launch_offer_customer_fare(p_ride public.rides)
returns numeric language sql stable set search_path = '' as $function$
  with x as (
    select private.round_fare_half_down(
      case when p_ride.ride_type = 'bike' and p_ride.base_fare >= 20
        then greatest(0, p_ride.base_fare + p_ride.distance_surcharge - 2)
        else p_ride.base_fare + greatest(0, p_ride.distance_surcharge - case when p_ride.ride_type = 'bike' then 2 else 5 end)
      end
    ) reduced
  )
  select (case when coalesce(p_ride.night_surcharge, 0) > 0 then private.round_fare_half_down(reduced * 1.25) else reduced end) + coalesce(p_ride.pickup_surcharge, 0) from x
$function$;
