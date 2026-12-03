-- Run in a staging transaction that is rolled back.
do $$
declare customer_id uuid; captain_id uuid; ride_id uuid; coords record; amount numeric;
begin
  select p.id into customer_id from public.profiles p where p.deleted_at is null
    and not exists(select 1 from public.rides r where r.customer_id=p.id and (r.status in ('requested','searching','accepted','arrived','in_progress') or (r.status='completed' and r.payment_status in ('pending','declared')))) limit 1;
  select user_id into captain_id from public.captain_profiles limit 1;
  select pickup_latitude,pickup_longitude,drop_latitude,drop_longitude into coords from public.rides where pickup_latitude is not null and drop_latitude is not null limit 1;
  if customer_id is null or captain_id is null then raise exception 'Missing staging fixtures'; end if;
  ride_id := public.create_routed_ride(customer_id,'bike','Test pickup','Test drop',coords.pickup_latitude,coords.pickup_longitude,coords.drop_latitude,coords.drop_longitude,1::smallint,1000,300,'test');
  update public.rides set customer_charge_type='free',customer_charge_amount=0,customer_charge_status='not_required',payment_status='not_required',payment_method=null,status='completed',completed_at=now() where id=ride_id;
  insert into public.captain_compensations(ride_id,captain_id,customer_charge_amount,captain_earning_amount,earning_status,verified_at,normal_ride_fare,total_company_payable)
    values(ride_id,captain_id,0,17,'earned',now(),17,17) returning total_company_payable into amount;
  if amount <> 17 then raise exception 'Non-targeted company payable changed: %',amount; end if;
end $$;
