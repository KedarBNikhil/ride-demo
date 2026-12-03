-- Foundation only: no booking path uses these tables until the full offer,
-- payment and settlement flow has been implemented and verified together.
create table private.targeted_offers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 120),
  discount_type text not null check (discount_type in ('free_ride', 'percentage')),
  percentage numeric(5,2),
  maximum_discount numeric(10,2),
  minimum_fare numeric(10,2) not null default 0 check (minimum_fare >= 0),
  maximum_distance_meters integer check (maximum_distance_meters > 0),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  active boolean not null default false,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  check (ends_at is null or ends_at > starts_at),
  check ((discount_type = 'free_ride' and percentage is null and maximum_discount is null)
    or (discount_type = 'percentage' and percentage is not null and percentage > 0 and percentage < 100
      and (maximum_discount is null or maximum_discount > 0)))
);

create table private.targeted_offer_assignments (
  id uuid primary key default gen_random_uuid(),
  offer_id uuid not null references private.targeted_offers(id),
  customer_id uuid not null references public.profiles(id),
  usage_limit integer not null check (usage_limit between 1 and 1000),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (offer_id, customer_id)
);
create index targeted_offer_assignments_customer_idx on private.targeted_offer_assignments(customer_id) where active;

create table private.targeted_offer_redemptions (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references private.targeted_offer_assignments(id),
  ride_id uuid not null unique references public.rides(id),
  state text not null check (state in ('reserved', 'completed', 'released')),
  discount_type text not null check (discount_type in ('free_ride','percentage')),
  percentage numeric(5,2),
  maximum_discount numeric(10,2),
  discount_amount numeric(10,2) not null check (discount_amount >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index targeted_offer_redemptions_usage_idx on private.targeted_offer_redemptions(assignment_id)
  where state in ('reserved', 'completed');

alter table private.targeted_offers enable row level security;
alter table private.targeted_offer_assignments enable row level security;
alter table private.targeted_offer_redemptions enable row level security;
revoke all on private.targeted_offers, private.targeted_offer_assignments, private.targeted_offer_redemptions from public, anon, authenticated;

-- Keep the customer's charge and Sawaari's share complementary to the full
-- Captain fare. This calculator is not yet connected to booking or settlement.
create function private.targeted_offer_amounts(
  p_fare numeric, p_type text, p_percentage numeric, p_maximum_discount numeric
) returns table (customer_charge numeric, company_payable numeric)
language plpgsql immutable set search_path = '' as $$
declare
  v_discount numeric;
begin
  if p_fare is null or p_fare < 0 then raise exception 'Invalid fare'; end if;
  if p_type = 'free_ride' then
    if p_percentage is not null or p_maximum_discount is not null then raise exception 'Invalid free ride'; end if;
    v_discount := p_fare;
  elsif p_type = 'percentage' then
    if p_percentage is null or p_percentage <= 0 or p_percentage >= 100
      or (p_maximum_discount is not null and p_maximum_discount <= 0) then
      raise exception 'Invalid percentage discount';
    end if;
    v_discount := round(p_fare * p_percentage / 100, 2);
    if p_maximum_discount is not null then v_discount := least(v_discount, p_maximum_discount); end if;
  else
    raise exception 'Invalid offer type';
  end if;
  return query select p_fare - v_discount, v_discount;
end;
$$;
revoke all on function private.targeted_offer_amounts(numeric,text,numeric,numeric) from public, anon, authenticated;

-- The app may only inspect offers assigned to the signed-in customer.
create function public.customer_targeted_offers()
returns table (assignment_id uuid, name text, discount_type text, percentage numeric,
  maximum_discount numeric, minimum_fare numeric, maximum_distance_meters integer,
  ends_at timestamptz, remaining_uses bigint)
language plpgsql stable security definer set search_path = '' as $$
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
      and not private.has_active_captain_for_verified_phone(auth.uid())
      and o.starts_at <= now() and (o.ends_at is null or o.ends_at > now())
    group by a.id, o.id
    having count(r.id) < a.usage_limit
    order by o.ends_at asc nulls last, o.created_at, a.id;
end;
$$;
revoke all on function public.customer_targeted_offers() from public, anon;
grant execute on function public.customer_targeted_offers() to authenticated;

-- Reservations and pricing are performed in the same transaction as quote
-- consumption, so dispatch never sees a partially priced booking.
create function public.consume_google_route_quote_with_offer(
  p_quote_id uuid, p_customer_id uuid, p_ride_type text, p_pickup_address text,
  p_drop_address text, p_passenger_count smallint, p_assignment_id uuid
) returns uuid language plpgsql security definer set search_path = '' as $$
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
  if private.has_active_captain_for_verified_phone(p_customer_id) then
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
$$;
revoke all on function public.consume_google_route_quote_with_offer(uuid,uuid,text,text,text,smallint,uuid) from public, anon, authenticated;
grant execute on function public.consume_google_route_quote_with_offer(uuid,uuid,text,text,text,smallint,uuid) to service_role;

create function private.targeted_offer_ride_update() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_redemption private.targeted_offer_redemptions; v_charge numeric; v_discount numeric;
begin
  select * into v_redemption from private.targeted_offer_redemptions where ride_id = new.id and state = 'reserved' for update;
  if not found then return new; end if;
  if new.status = 'cancelled' then
    update private.targeted_offer_redemptions set state='released',updated_at=now() where id=v_redemption.id;
    return new;
  end if;
  -- Preserve any explicit anti-abuse reprice rather than reapplying a free ride.
  if v_redemption.discount_type = 'free_ride' and new.customer_charge_type <> 'free' then
    update private.targeted_offer_redemptions set state='released',updated_at=now() where id=v_redemption.id;
    return new;
  end if;
  select customer_charge, company_payable into v_charge,v_discount from private.targeted_offer_amounts(
    coalesce(new.final_fare,new.estimated_fare),v_redemption.discount_type,v_redemption.percentage,v_redemption.maximum_discount);
  new.customer_charge_amount := v_charge;
  update private.targeted_offer_redemptions set discount_amount=v_discount,
    state=case when new.status='completed' then 'completed' else state end,updated_at=now() where id=v_redemption.id;
  return new;
end;
$$;
revoke all on function private.targeted_offer_ride_update() from public, anon, authenticated;
create trigger targeted_offer_ride_update before update on public.rides for each row execute function private.targeted_offer_ride_update();

create function private.targeted_offer_compensation() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select discount_amount into new.total_company_payable from private.targeted_offer_redemptions
    where ride_id=new.ride_id and state='completed';
  if not found then new.total_company_payable := coalesce(new.total_company_payable,0); end if;
  return new;
end;
$$;
revoke all on function private.targeted_offer_compensation() from public, anon, authenticated;
create trigger targeted_offer_compensation before insert on public.captain_compensations for each row execute function private.targeted_offer_compensation();

-- Each creation is explicitly assigned to one customer and starts active only
-- after the operator submits it; no global offer is created implicitly.
create function public.operator_assign_targeted_offer(
  p_phone text, p_name text, p_type text, p_percentage numeric,
  p_maximum_discount numeric, p_minimum_fare numeric,
  p_maximum_distance_meters integer, p_usage_limit integer, p_ends_at timestamptz
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_customer uuid; v_offer uuid; v_count integer; v_phone text;
begin
  if auth.uid() is null or not public.is_settlement_operator() then raise exception 'Operator authorization required'; end if;
  v_phone := regexp_replace(coalesce(p_phone,''),'[^0-9]','','g');
  if length(v_phone)=10 then v_phone := '91' || v_phone; end if;
  if v_phone !~ '^91[6-9][0-9]{9}$' then raise exception 'Enter a valid Indian mobile number'; end if;
  select count(*), (array_agg(id))[1] into v_count,v_customer from public.profiles
    where deleted_at is null and regexp_replace(coalesce(phone,''),'[^0-9]','','g') in (v_phone,substring(v_phone from 3));
  if v_count <> 1 then raise exception 'Customer account not found or ambiguous'; end if;
  if private.has_active_captain_for_verified_phone(v_customer) then
    raise exception 'Offers cannot be assigned to an active Captain phone under current promotion safeguards';
  end if;
  if p_ends_at is not null and p_ends_at <= now() then raise exception 'End time must be in the future'; end if;
  insert into private.targeted_offers(name,discount_type,percentage,maximum_discount,minimum_fare,maximum_distance_meters,ends_at,active,created_by)
    values(trim(p_name),p_type,p_percentage,p_maximum_discount,coalesce(p_minimum_fare,0),p_maximum_distance_meters,p_ends_at,true,auth.uid()) returning id into v_offer;
  insert into private.targeted_offer_assignments(offer_id,customer_id,usage_limit) values(v_offer,v_customer,p_usage_limit);
  return v_offer;
end;
$$;
revoke all on function public.operator_assign_targeted_offer(text,text,text,numeric,numeric,numeric,integer,integer,timestamptz) from public, anon;
grant execute on function public.operator_assign_targeted_offer(text,text,text,numeric,numeric,numeric,integer,integer,timestamptz) to authenticated;

create function public.operator_targeted_offers()
returns table (assignment_id uuid, customer_phone text, name text, discount_type text,
  percentage numeric, usage_limit integer, uses bigint, active boolean, ends_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.is_settlement_operator() then raise exception 'Operator authorization required'; end if;
  return query select a.id,p.phone,o.name,o.discount_type,o.percentage,a.usage_limit,count(r.id),
    a.active and o.active,o.ends_at
    from private.targeted_offer_assignments a join private.targeted_offers o on o.id=a.offer_id
    join public.profiles p on p.id=a.customer_id
    left join private.targeted_offer_redemptions r on r.assignment_id=a.id and r.state in ('reserved','completed')
    group by a.id,o.id,p.id order by a.created_at desc;
end;
$$;
create function public.operator_revoke_targeted_offer(p_assignment_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.is_settlement_operator() then raise exception 'Operator authorization required'; end if;
  update private.targeted_offer_assignments set active=false where id=p_assignment_id and active;
  if not found then raise exception 'Active offer assignment not found'; end if;
end;
$$;
revoke all on function public.operator_targeted_offers(),public.operator_revoke_targeted_offer(uuid) from public, anon;
grant execute on function public.operator_targeted_offers(),public.operator_revoke_targeted_offer(uuid) to authenticated;

-- Include completed targeted offers in the existing company-payable workflow.
CREATE OR REPLACE FUNCTION public.captain_free_ride_wallet()
 RETURNS TABLE(id uuid, ride_id uuid, amount_paise integer, status text, created_at timestamp with time zone, review_note text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select c.id, c.ride_id,
    (round(coalesce(e.amount, c.total_company_payable) * 100))::integer,
    case when s.payout_status = 'PAID' then 'paid'
         when v.status = 'REJECTED' then 'rejected'
         when v.status = 'APPROVED' then 'approved'
         else 'pending' end,
    c.verified_at, v.rejection_reason
  from public.captain_compensations c
  join public.rides r on r.id = c.ride_id
  join public.captain_ride_verifications v on v.compensation_id = c.id
  left join public.captain_settlement_earnings e on e.compensation_id = c.id
  left join public.captain_settlements s on s.id = e.settlement_id
  where auth.uid() is not null and c.captain_id = auth.uid()
    and r.status = 'completed' and (r.customer_charge_type = 'free' or exists (select 1 from private.targeted_offer_redemptions tor where tor.ride_id = r.id and tor.state = 'completed'))
    and c.total_company_payable > 0
  order by c.verified_at desc, c.id;
$function$
;

CREATE OR REPLACE FUNCTION public.operator_captain_ride_verification_queue(p_status text DEFAULT 'PENDING'::text)
 RETURNS TABLE(compensation_id uuid, ride_id uuid, captain_id uuid, customer_name text, captain_name text, pickup_address text, drop_address text, normal_ride_fare numeric, customer_charge_amount numeric, customer_charge_type text, total_company_payable numeric, trip_distance_meters numeric, travelled_distance_km numeric, started_at timestamp with time zone, completed_at timestamp with time zone, pickup_otp_verified_at timestamp with time zone, payment_status text, payment_method text, verification_status text, rejection_reason text, gps_tracking_status text, gps_tracking_reasons text[], gps_sample_count integer, gps_expected_samples integer, gps_coverage_percent numeric, gps_largest_gap_seconds integer, gps_tracked_distance_meters numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_settlement_operator() then raise exception 'Settlement operator access is required'; end if;
  if p_status is not null and p_status not in ('PENDING', 'APPROVED', 'REJECTED') then raise exception 'Invalid verification status'; end if;
  return query select c.id, r.id, c.captain_id, customer.full_name, captain.full_name, r.pickup_address, r.drop_address,
    c.normal_ride_fare, r.customer_charge_amount, r.customer_charge_type, c.total_company_payable, r.trip_distance_meters, r.travelled_distance_km, r.started_at, r.completed_at, r.pickup_otp_verified_at, r.payment_status, r.payment_method, v.status, v.rejection_reason,
    m.tracking_status, m.tracking_reasons, m.sample_count, m.expected_samples, m.coverage_percent, m.largest_gap_seconds, m.tracked_distance_meters
  from public.captain_compensations c join public.rides r on r.id = c.ride_id join public.captain_ride_verifications v on v.compensation_id = c.id
    cross join lateral private.ride_gps_evidence_metrics(r.id) m
    left join public.profiles customer on customer.id = r.customer_id left join public.profiles captain on captain.id = c.captain_id
  where (r.customer_charge_type = 'free' or exists (select 1 from private.targeted_offer_redemptions tor where tor.ride_id = r.id and tor.state = 'completed')) and c.total_company_payable > 0 and (p_status is null or v.status = p_status)
  order by case m.tracking_status when 'suspicious' then 0 when 'incomplete' then 1 else 2 end, r.completed_at asc;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.operator_generate_captain_settlement(p_settlement_date date)
 RETURNS settlement_batches
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare b public.settlement_batches; s record;
begin
  if not public.is_settlement_operator() then raise exception 'Settlement operator access is required'; end if;
  if p_settlement_date is null or p_settlement_date > (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'Settlement date must not be in the future';
  end if;
  -- Serialize generation across dates so the same earning cannot be claimed twice.
  perform pg_advisory_xact_lock(hashtextextended('captain-settlement-generation', 0));
  insert into public.settlement_batches(settlement_date) values (p_settlement_date)
    on conflict (settlement_date) do nothing;
  select * into b from public.settlement_batches where settlement_date = p_settlement_date for update;
  if b.status <> 'DRAFT' then
    raise exception 'This batch is already approved. Generate a later draft batch for any newly approved rides';
  end if;
  for s in
    select distinct c.captain_id
    from public.captain_compensations c
    join public.rides r on r.id = c.ride_id
    join public.captain_ride_verifications v on v.compensation_id = c.id
    left join public.captain_settlement_earnings linked on linked.compensation_id = c.id
    where r.status = 'completed' and (r.customer_charge_type = 'free' or exists (select 1 from private.targeted_offer_redemptions tor where tor.ride_id = r.id and tor.state = 'completed'))
      and c.total_company_payable > 0 and v.status = 'APPROVED'
      and linked.compensation_id is null
      and (c.verified_at at time zone 'Asia/Kolkata')::date <= p_settlement_date
  loop
    insert into public.captain_settlements(batch_id, captain_id, gross_amount, adjustments, net_amount)
      values (b.id, s.captain_id, 0, 0, 0) on conflict (batch_id, captain_id) do nothing;
    insert into public.captain_settlement_earnings(settlement_id, compensation_id, amount)
      select cs.id, c.id, greatest(c.total_company_payable - coalesce(d.deduction, 0), 0)
      from public.captain_compensations c
      join public.rides r on r.id = c.ride_id
      join public.captain_ride_verifications v on v.compensation_id = c.id
      left join public.captain_settlement_earnings linked on linked.compensation_id = c.id
      left join lateral (select sum(app.amount_applied) as deduction
        from public.financial_adjustment_applications app
        join public.financial_adjustments a on a.id = app.adjustment_id
        where app.ride_id = c.ride_id and a.account_type = 'CAPTAIN') d on true
      join public.captain_settlements cs on cs.batch_id = b.id and cs.captain_id = c.captain_id
      where c.captain_id = s.captain_id and r.status = 'completed' and (r.customer_charge_type = 'free' or exists (select 1 from private.targeted_offer_redemptions tor where tor.ride_id = r.id and tor.state = 'completed'))
        and c.total_company_payable > 0 and v.status = 'APPROVED' and linked.compensation_id is null
        and (c.verified_at at time zone 'Asia/Kolkata')::date <= p_settlement_date
      on conflict (compensation_id) do nothing;
  end loop;
  update public.captain_settlements cs
  set gross_amount = totals.gross, adjustments = totals.net - totals.gross,
      net_amount = totals.net, updated_at = now()
  from (
    select e.settlement_id, sum(c.total_company_payable)::numeric as gross, sum(e.amount)::numeric as net
    from public.captain_settlement_earnings e
    join public.captain_compensations c on c.id = e.compensation_id
    join public.captain_settlements x on x.id = e.settlement_id
    where x.batch_id = b.id group by e.settlement_id
  ) totals
  where cs.id = totals.settlement_id and cs.payout_status = 'PENDING';
  update public.settlement_batches set
    total_captains = (select count(*) from public.captain_settlements where batch_id = b.id),
    total_amount = coalesce((select sum(net_amount) from public.captain_settlements where batch_id = b.id), 0)
    where id = b.id returning * into b;
  return b;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.operator_wallet_earnings_queue()
 RETURNS TABLE(credit_id uuid, captain_name text, ride_id uuid, amount_paise integer, credit_status text, created_at timestamp with time zone, review_note text, cashout_id uuid, cashout_status text, payout_method text, payout_details jsonb, reference text, reason text, earning_kind text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if auth.uid() is null or not public.is_settlement_operator() then
    raise exception 'Operator authorization required';
  end if;
  return query
  select q.credit_id, q.captain_name, q.ride_id, q.amount_paise, q.credit_status,
    q.created_at, q.review_note, q.cashout_id, q.cashout_status, q.payout_method,
    q.payout_details, q.reference,
    case c.campaign
      when 'ride_target_5' then 'Bonus for 5 completed rides'
      when 'ride_target_10' then 'Bonus for 10 completed rides'
      when 'ride_target_15' then 'Bonus for 15 completed rides'
      when 'regular_ride_fare' then 'Ride completed'
      when 'free_ride_fare' then 'Customer free ride'
      when 'offer_ride_fare' then 'Customer offer ride'
      else 'Bonus: ' || c.campaign end,
    'wallet_credit'::text
  from public.operator_wallet_queue() q
  join public.captain_wallet_credits c on c.id = q.credit_id
  union all
  select c.id, p.full_name, c.ride_id, round(coalesce(e.amount,c.total_company_payable)*100)::integer,
    case when s.payout_status = 'PAID' then 'paid'
         when v.status = 'REJECTED' then 'rejected'
         when v.status = 'APPROVED' then 'approved_for_settlement'
         else 'pending_verification' end,
    c.verified_at, v.rejection_reason, null::uuid, null::text, null::text,
    null::jsonb, null::text, case when r.customer_charge_type = 'free' then 'Customer free ride' else 'Customer discount' end::text, 'company_ride'::text
  from public.captain_compensations c
  join public.rides r on r.id = c.ride_id
  join public.captain_ride_verifications v on v.compensation_id = c.id
  left join public.profiles p on p.id = c.captain_id
  left join public.captain_settlement_earnings e on e.compensation_id = c.id
  left join public.captain_settlements s on s.id = e.settlement_id
  where r.status = 'completed' and (r.customer_charge_type = 'free' or exists (select 1 from private.targeted_offer_redemptions tor where tor.ride_id = r.id and tor.state = 'completed')) and c.total_company_payable > 0
  order by 6 desc;
end;
$function$
;
