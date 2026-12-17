-- Concurrent bookings can select the same Captain before either offer commits.
-- Keep both unique indexes, but let the losing insert skip a conflicting offer
-- instead of rolling back the Customer's entire booking. The existing dispatch
-- refresh and timeout jobs retry searching rides as Captains become available.
do $migration$
declare
  original text := pg_get_functiondef('public.dispatch_ride_round(uuid)'::regprocedure);
  expected constant text := 'on conflict(ride_id,captain_id) do nothing;';
  replacement constant text := 'on conflict do nothing;';
  revised text;
begin
  if position(expected in original) = 0
     or (length(original) - length(replace(original, expected, ''))) / length(expected) <> 1 then
    raise exception 'dispatch_ride_round has an unexpected definition; refusing to change it';
  end if;
  revised := replace(original, expected, replacement);
  execute revised;
end;
$migration$;
