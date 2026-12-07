-- Run only on staging; all fixture changes roll back.
begin;
do $$
declare rid uuid; cid uuid; trip numeric; pickup numeric; last_trip numeric; detail numeric; session_id uuid:=gen_random_uuid();
begin
  select r.id,r.captain_id into rid,cid from public.rides r where r.status='completed' and r.captain_id is not null limit 1;
  if rid is null then raise exception 'Need a completed staging ride'; end if;
  delete from public.ride_location_samples where ride_id=rid;
  update public.rides set travelled_distance_km=0,trip_distance_meters=3750,pickup_distance_meters=8000,completed_at=now() where id=rid;
  if private.captain_trip_distance_km(rid,0,3750)<>3.75 then raise exception 'Missing GPS did not fall back to quoted route'; end if;
  if private.captain_trip_distance_km(rid,2.2,3750)<>2.2 then raise exception 'Measured trip was not used'; end if;
  perform set_config('request.jwt.claim.sub',cid::text,true);
  select ride_km,pickup_km,last_ride_km into trip,pickup,last_trip from public.captain_daily_analytics((now() at time zone 'Asia/Kolkata')::date) where day=(now() at time zone 'Asia/Kolkata')::date;
  if pickup<>0 or last_trip<>3.75 then raise exception 'Daily analytics included pickup or missed fallback: %, %',pickup,last_trip; end if;
  select travelled_distance_km into detail from public.captain_ride_detail(rid);
  if detail<>3.75 then raise exception 'Ride details missing fallback'; end if;
  insert into public.ride_location_samples(ride_id,captain_id,latitude,longitude,accuracy_meters,device_recorded_at,tracking_session_id,sequence_number)
    values(rid,cid,15,78,5,now(),session_id,1),(rid,cid,15,78,5,now(),session_id,2);
  if private.captain_trip_distance_km(rid,0,3750)<>0 then raise exception 'Valid recorded zero lost'; end if;
end $$;
rollback;
