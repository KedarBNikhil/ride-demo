-- Execute within a transaction that is rolled back on staging.
do $$
<<test>>
declare admin_id uuid; captain_id uuid; other_id uuid; offer_id uuid; assignment_id uuid;
  ride_id uuid; quote_id uuid; coords record; ride public.rides; otp text;
begin
  select p.id into admin_id from public.profiles p where private.verified_indian_phone_for_user(p.id)='+919030279703' limit 1;
  select cp.user_id into captain_id from public.captain_profiles cp where private.verified_indian_phone_for_user(cp.user_id)='+919030279703' limit 1;
  select p.id into other_id from public.profiles p where private.verified_indian_phone_for_user(p.id) is distinct from '+919030279703' limit 1;
  select pickup_latitude,pickup_longitude,drop_latitude,drop_longitude into coords from public.rides where pickup_latitude is not null and drop_latitude is not null limit 1;
  if admin_id is null or captain_id is null or other_id is null then raise exception 'Missing admin test fixture'; end if;
  if not private.is_targeted_admin_exception(admin_id,null) or private.is_targeted_admin_exception(other_id,null)
    or private.is_targeted_admin_exception(admin_id,gen_random_uuid()) then raise exception 'Admin exception scope invalid'; end if;
  -- Clear any prior unsettled staging test ride only inside this transaction.
  update public.rides set payment_status='confirmed',customer_charge_status='confirmed',payment_method='external'
    where customer_id=admin_id and status='completed' and customer_charge_type='standard' and payment_status in ('pending','declared');
  insert into private.targeted_offers(name,discount_type,active) values('admin exception test','free_ride',true) returning id into offer_id;
  insert into private.targeted_offer_assignments(offer_id,customer_id,usage_limit) values(offer_id,admin_id,1) returning id into assignment_id;
  insert into public.google_route_quotes(customer_id,pickup_latitude,pickup_longitude,drop_latitude,drop_longitude,distance_meters,duration_seconds,encoded_polyline)
    values(admin_id,coords.pickup_latitude,coords.pickup_longitude,coords.drop_latitude,coords.drop_longitude,1000,300,'test') returning id into quote_id;
  ride_id := public.consume_google_route_quote_with_offer(quote_id,admin_id,'bike','Test pickup','Test drop',1::smallint,assignment_id);
  select * into ride from public.rides where id=ride_id;
  if ride.customer_charge_type <> 'free' or not private.is_targeted_admin_exception(admin_id,ride_id) then raise exception 'Assigned admin ride is not exempt'; end if;
  if private.reprice_active_captain_promo_ride(ride,ride.estimated_fare) then raise exception 'Admin assigned offer repriced'; end if;
  update public.rides set captain_id=test.captain_id,status='arrived',arrived_at=now(),fare_approval_status='approved' where id=ride_id;
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  otp := public.issue_customer_pickup_otp(ride_id);
  if otp is null then raise exception 'Admin pickup OTP withheld'; end if;
  perform set_config('request.jwt.claim.sub',captain_id::text,true);
  select * into ride from public.captain_start_ride(ride_id,otp);
  if ride.status <> 'in_progress' or ride.customer_charge_amount <> 0 then raise exception 'Admin offer failed at pickup'; end if;
end;
$$;
