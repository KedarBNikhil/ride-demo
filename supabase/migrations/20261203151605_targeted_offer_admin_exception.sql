-- Only the verified admin phone may bypass the Captain-account promotion
-- restriction. A ride-specific bypass requires an actual reserved targeted offer.
create function private.is_targeted_admin_exception(p_customer_id uuid, p_ride_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.verified_indian_phone_for_user(p_customer_id) = '+919030279703',false)
    and (p_ride_id is null or exists (
      select 1 from private.targeted_offer_redemptions r
      join private.targeted_offer_assignments a on a.id=r.assignment_id
      where r.ride_id=p_ride_id and r.state='reserved' and a.customer_id=p_customer_id
    ));
$$;
revoke all on function private.is_targeted_admin_exception(uuid,uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.captain_start_ride(p_ride_id uuid, p_pickup_otp text)
 RETURNS rides
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ride public.rides;
begin
  perform public.require_pilot_user('captain');
  select * into v_ride from public.rides where id = p_ride_id and captain_id = auth.uid() and status = 'arrived' for update;
  if not found
    or p_pickup_otp !~ '^[0-9]{6}$'
    or v_ride.pickup_otp_digest is null
    or v_ride.pickup_otp_expires_at <= now()
    or v_ride.pickup_otp_attempt_count >= 5 then
    raise exception 'Pickup OTP could not be verified';
  end if;

  if v_ride.customer_charge_type = 'free' then
    perform private.reprice_active_captain_promo_ride(v_ride, coalesce(v_ride.final_fare, v_ride.estimated_fare));
    if private.has_active_captain_for_verified_phone(v_ride.customer_id) and not private.is_targeted_admin_exception(v_ride.customer_id,v_ride.id) then
      -- Persist the reprice but return no ride.  The app treats this exactly
      -- as an unsuccessful OTP, so it cannot navigate to an in-progress trip.
      return null;
    end if;
  end if;

  if v_ride.pickup_otp_digest <> extensions.digest(v_ride.pickup_otp_salt || convert_to(p_pickup_otp, 'utf8'), 'sha256') then
    update public.rides set pickup_otp_attempt_count = pickup_otp_attempt_count + 1 where id = v_ride.id;
    raise exception 'Pickup OTP could not be verified';
  end if;
  update public.rides set status = 'in_progress', started_at = now(), pickup_otp_verified_at = now(), pickup_otp_salt = null, pickup_otp_digest = null,
    pickup_otp_issued_at = null, pickup_otp_expires_at = null where id = v_ride.id returning * into v_ride;
  insert into public.ride_status_history (ride_id, status, actor_type) values (v_ride.id, 'in_progress', 'captain');
  return v_ride;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.consume_google_route_quote_with_offer(p_quote_id uuid, p_customer_id uuid, p_ride_type text, p_pickup_address text, p_drop_address text, p_passenger_count smallint, p_assignment_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ride_id uuid;
  v_ride public.rides;
  v_assignment private.targeted_offer_assignments;
  v_offer private.targeted_offers;
  v_discount numeric;
  v_charge numeric;
begin
  if p_assignment_id is null then raise exception 'Offer required'; end if;
  select * into v_assignment from private.targeted_offer_assignments
    where id = p_assignment_id and customer_id = p_customer_id and active for update;
  if not found then raise exception 'Offer is not available'; end if;
  select * into v_offer from private.targeted_offers where id = v_assignment.offer_id for share;
  if not found or not v_offer.active or v_offer.starts_at > now()
    or (v_offer.ends_at is not null and v_offer.ends_at <= now()) then
    raise exception 'Offer is not available';
  end if;
  if (select count(*) from private.targeted_offer_redemptions
      where assignment_id = v_assignment.id and state in ('reserved','completed')) >= v_assignment.usage_limit then
    raise exception 'Offer is no longer available';
  end if;
  if private.has_active_captain_for_verified_phone(p_customer_id) and not private.is_targeted_admin_exception(p_customer_id,null) then
    raise exception 'Offer is not available for this account';
  end if;
  v_ride_id := public.consume_google_route_quote(p_quote_id,p_customer_id,p_ride_type,p_pickup_address,p_drop_address,p_passenger_count);
  select * into strict v_ride from public.rides where id = v_ride_id for update;
  if v_ride.estimated_fare < v_offer.minimum_fare or
    (v_offer.maximum_distance_meters is not null and v_ride.trip_distance_meters > v_offer.maximum_distance_meters) then
    raise exception 'Ride does not meet offer conditions';
  end if;
  select customer_charge, company_payable into v_charge, v_discount
    from private.targeted_offer_amounts(v_ride.estimated_fare,v_offer.discount_type,v_offer.percentage,v_offer.maximum_discount);
  if v_offer.discount_type = 'percentage' and (v_discount <= 0 or v_charge <= 0) then raise exception 'Offer does not apply to this fare'; end if;
  insert into private.targeted_offer_redemptions(assignment_id,ride_id,state,discount_type,percentage,maximum_discount,discount_amount)
    values(v_assignment.id,v_ride_id,'reserved',v_offer.discount_type,v_offer.percentage,v_offer.maximum_discount,v_discount);
  update public.rides set pricing_policy_code = 'targeted-offer',
    customer_charge_amount = v_charge,
    customer_charge_type = case when v_offer.discount_type = 'free_ride' then 'free' else 'standard' end,
    customer_charge_status = case when v_offer.discount_type = 'free_ride' then 'not_required' else 'pending' end,
    payment_status = case when v_offer.discount_type = 'free_ride' then 'not_required' else 'pending' end,
    fare_approval_status = case when v_offer.discount_type = 'free_ride' then 'approved' else 'estimated' end
    where id = v_ride_id;
  return v_ride_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.customer_targeted_offers()
 RETURNS TABLE(assignment_id uuid, name text, discount_type text, percentage numeric, maximum_discount numeric, minimum_fare numeric, maximum_distance_meters integer, ends_at timestamp with time zone, remaining_uses bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform public.require_pilot_user('customer');
  return query
    select a.id, o.name, o.discount_type, o.percentage, o.maximum_discount,
      o.minimum_fare, o.maximum_distance_meters, o.ends_at,
      a.usage_limit::bigint - count(r.id)
    from private.targeted_offer_assignments a
    join private.targeted_offers o on o.id = a.offer_id
    left join private.targeted_offer_redemptions r on r.assignment_id = a.id
      and r.state in ('reserved','completed')
    where a.customer_id = auth.uid() and a.active and o.active
      and (not private.has_active_captain_for_verified_phone(auth.uid()) or private.is_targeted_admin_exception(auth.uid(),null))
      and o.starts_at <= now() and (o.ends_at is null or o.ends_at > now())
    group by a.id, o.id
    having count(r.id) < a.usage_limit
    order by o.ends_at asc nulls last, o.created_at, a.id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.issue_customer_pickup_otp(p_ride_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ride public.rides;
  v_bytes bytea;
  v_otp text;
  v_salt bytea;
  v_value bigint;
begin
  perform public.require_pilot_user('customer');
  select * into v_ride from public.rides where id = p_ride_id and customer_id = auth.uid()
    and status = 'arrived' and fare_approval_status = 'approved' for update;
  if not found then raise exception 'Pickup OTP is not available for this ride'; end if;

  if v_ride.customer_charge_type = 'free' then
    perform private.reprice_active_captain_promo_ride(v_ride, coalesce(v_ride.final_fare, v_ride.estimated_fare));
    if private.has_active_captain_for_verified_phone(v_ride.customer_id) and not private.is_targeted_admin_exception(v_ride.customer_id,v_ride.id) then
      -- Persist the normal paid-fare update and withhold the OTP.  The caller
      -- receives no OTP, so the Captain cannot start a subsidized ride.
      return null;
    end if;
  end if;

  if v_ride.pickup_otp_issued_at is not null and v_ride.pickup_otp_issued_at > now() - interval '60 seconds' then
    raise exception 'Please wait before generating another pickup OTP';
  end if;
  v_bytes := extensions.gen_random_bytes(4);
  v_value := (((get_byte(v_bytes, 0)::bigint << 24) + (get_byte(v_bytes, 1)::bigint << 16) + (get_byte(v_bytes, 2)::bigint << 8) + get_byte(v_bytes, 3)::bigint) % 1000000);
  v_otp := lpad(v_value::text, 6, '0');
  v_salt := extensions.gen_random_bytes(16);
  update public.rides set pickup_otp_salt = v_salt, pickup_otp_digest = extensions.digest(v_salt || convert_to(v_otp, 'utf8'), 'sha256'),
    pickup_otp_issued_at = now(), pickup_otp_expires_at = now() + interval '30 minutes', pickup_otp_attempt_count = 0, pickup_otp_verified_at = null
  where id = v_ride.id;
  return v_otp;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.operator_assign_targeted_offer(p_phone text, p_name text, p_type text, p_percentage numeric, p_maximum_discount numeric, p_minimum_fare numeric, p_maximum_distance_meters integer, p_usage_limit integer, p_ends_at timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_customer uuid; v_offer uuid; v_count integer; v_phone text;
begin
  if auth.uid() is null or not public.is_settlement_operator() then raise exception 'Operator authorization required'; end if;
  v_phone := regexp_replace(coalesce(p_phone,''),'[^0-9]','','g');
  if length(v_phone)=10 then v_phone := '91' || v_phone; end if;
  if v_phone !~ '^91[6-9][0-9]{9}$' then raise exception 'Enter a valid Indian mobile number'; end if;
  select count(*), (array_agg(id))[1] into v_count,v_customer from public.profiles
    where deleted_at is null and regexp_replace(coalesce(phone,''),'[^0-9]','','g') in (v_phone,substring(v_phone from 3));
  if v_count <> 1 then raise exception 'Customer account not found or ambiguous'; end if;
  if private.has_active_captain_for_verified_phone(v_customer) and not private.is_targeted_admin_exception(v_customer,null) then
    raise exception 'Offers cannot be assigned to an active Captain phone under current promotion safeguards';
  end if;
  if p_ends_at is not null and p_ends_at <= now() then raise exception 'End time must be in the future'; end if;
  insert into private.targeted_offers(name,discount_type,percentage,maximum_discount,minimum_fare,maximum_distance_meters,ends_at,active,created_by)
    values(trim(p_name),p_type,p_percentage,p_maximum_discount,coalesce(p_minimum_fare,0),p_maximum_distance_meters,p_ends_at,true,auth.uid()) returning id into v_offer;
  insert into private.targeted_offer_assignments(offer_id,customer_id,usage_limit) values(v_offer,v_customer,p_usage_limit);
  return v_offer;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.reprice_active_captain_promo_ride(p_ride rides, p_final_fare numeric)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_ride.customer_charge_type <> 'free' or private.is_targeted_admin_exception(p_ride.customer_id,p_ride.id) then
    return false;
  end if;

  perform private.lock_verified_phone_identity(p_ride.customer_id);
  if not private.has_active_captain_for_verified_phone(p_ride.customer_id) then
    return false;
  end if;

  update public.customer_promotion_entitlements
  set state = 'released', released_at = now()
  where ride_id = p_ride.id and state = 'reserved';

  update public.rides
  set customer_charge_amount = p_final_fare,
      customer_charge_type = 'standard',
      customer_charge_status = 'pending',
      payment_status = 'pending',
      payment_method = null,
      fare_approval_status = case when coalesce(p_ride.pickup_surcharge, 0) > 0 then 'pending' else 'approved' end,
      updated_at = now()
  where id = p_ride.id;

  return true;
end;
$function$
;
