-- Reserve candidate availability rows without waiting for another concurrent
-- dispatch. Insert selected Captains in a stable order to avoid lock inversions.
-- Searching rides without an immediately available candidate remain searchable
-- and are retried by the existing dispatch refresh and timeout jobs.
do $migration$
declare
  original text := pg_get_functiondef('public.dispatch_ride_round(uuid)'::regprocedure);
  candidate_old constant text := 'order by a.location operator(extensions.<->) v_pickup limit 3';
  candidate_new constant text := 'order by a.location operator(extensions.<->) v_pickup, a.captain_id limit 3 for update of a skip locked';
  insert_old constant text := E'from candidates\n on conflict do nothing;';
  insert_new constant text := E'from candidates order by captain_id\n on conflict do nothing;';
  revised text;
begin
  if position(candidate_old in original) = 0 or position(insert_old in original) = 0
     or (length(original)-length(replace(original,candidate_old,'')))/length(candidate_old) <> 1
     or (length(original)-length(replace(original,insert_old,'')))/length(insert_old) <> 1 then
    raise exception 'dispatch_ride_round has an unexpected definition; refusing to change it';
  end if;
  revised := replace(replace(original,candidate_old,candidate_new),insert_old,insert_new);
  execute revised;
end;
$migration$;
