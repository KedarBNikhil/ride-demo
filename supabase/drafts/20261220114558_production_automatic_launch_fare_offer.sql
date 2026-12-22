-- INCOMPLETE: do not deploy this migration by itself. Booking, compensation,
-- offer stacking, wallet visibility, and settlement integration are pending.
-- This pure helper keeps the original captain fare and the reduced customer
-- fare separate. Pickup is added after the night multiplier for both amounts.
create or replace function private.launch_offer_trip_amounts(
  p_ride_type text, p_base numeric, p_distance_charge numeric,
  p_night boolean, p_pickup_charge numeric
) returns table (captain_fare numeric, customer_fare numeric, company_difference numeric)
language sql immutable set search_path = '' as $$
  with normal as (
    select private.round_fare_half_down(p_base + p_distance_charge) as captain,
      private.round_fare_half_down(p_base + greatest(0, p_distance_charge -
        case when p_ride_type = 'bike' then 2 else 5 end)) as customer
  ), fare as (
    select (case when p_night then private.round_fare_half_down(captain * 1.25) else captain end) + p_pickup_charge as captain,
      (case when p_night then private.round_fare_half_down(customer * 1.25) else customer end) + p_pickup_charge as customer
    from normal
  )
  select captain, customer, captain - customer from fare;
$$;
revoke all on function private.launch_offer_trip_amounts(text,numeric,numeric,boolean,numeric) from public, anon, authenticated;

-- Only rides explicitly created under the new pricing versions use this rule.
-- The ride's original fare remains the captain's earning; no existing ride is
-- repriced by this helper.
create or replace function private.launch_offer_customer_fare(p_ride public.rides)
returns numeric language sql stable set search_path = '' as $$
  select customer_fare from private.launch_offer_trip_amounts(
    p_ride.ride_type, p_ride.base_fare, p_ride.distance_surcharge,
    coalesce(p_ride.night_surcharge, 0) > 0,
    coalesce(p_ride.pickup_surcharge, 0)
  );
$$;
revoke all on function private.launch_offer_customer_fare(public.rides) from public, anon, authenticated;

-- Intended as a final BEFORE INSERT trigger on captain_compensations, after
-- the existing targeted-offer trigger. This represents all company funding
-- as one amount, so the launch reduction and an additional offer cannot be
-- paid twice. Installation and settlement integration are still pending.
create or replace function private.launch_offer_compensation_draft()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_ride public.rides;
begin
  select * into strict v_ride from public.rides where id = new.ride_id;
  if v_ride.pricing_rule_version in ('prod-bike-launch-offer-v1', 'prod-auto-launch-offer-v1') then
    new.total_company_payable := greatest(0, new.captain_earning_amount - new.customer_charge_amount);
  end if;
  return new;
end;
$$;
revoke all on function private.launch_offer_compensation_draft() from public, anon, authenticated;
