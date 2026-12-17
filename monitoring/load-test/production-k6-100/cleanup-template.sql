-- REVIEW TEMPLATE ONLY. Replace RIDE_IDS and RUN_TAG from the signed-off run manifest.
-- The execution wrapper must also verify the account UUID manifest and health,
-- and must abort if any real activity is present. The transaction must be sent
-- as one statement batch on a single database connection.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '15s';
create temp table load_test_cleanup_ids (id uuid primary key) on commit drop;
-- RIDE_IDS
lock table public.rides, public.ride_offers, public.captain_availability,
  public.captain_compensations, public.captain_earnings_ledger,
  public.captain_payouts, public.captain_payout_events, public.captain_ride_verifications
  in access exclusive mode nowait;
do $guard$
begin
  if not exists (select 1 from load_test_cleanup_ids) then raise exception 'Empty manifest'; end if;
  if exists (
    select 1 from load_test_cleanup_ids i left join public.rides r on r.id=i.id
    left join auth.users customer on customer.id=r.customer_id
    left join auth.users captain on captain.id=r.captain_id
    where r.id is null or r.pickup_address not like 'RUN_TAG%'
      or customer.raw_user_meta_data->>'purpose' is distinct from 'sawaari_reusable_production_load_test'
      or (r.captain_id is not null and captain.raw_user_meta_data->>'purpose' is distinct from 'sawaari_reusable_production_load_test')
  ) then raise exception 'Ride or participant is outside the synthetic manifest'; end if;
  if exists (
    select 1 from public.ride_offers o join load_test_cleanup_ids i on i.id=o.ride_id
    left join auth.users u on u.id=o.captain_id
    where u.raw_user_meta_data->>'purpose' is distinct from 'sawaari_reusable_production_load_test'
  ) then raise exception 'A non-test Captain is linked to a test ride'; end if;
  if exists (select 1 from public.captain_availability a join auth.users u on u.id=a.captain_id
    where a.is_online and u.raw_user_meta_data->>'purpose' is distinct from 'sawaari_reusable_production_load_test')
    or exists (select 1 from public.rides r join auth.users u on u.id=r.customer_id
      where r.status in ('requested','searching','accepted','arrived','in_progress')
        and u.raw_user_meta_data->>'purpose' is distinct from 'sawaari_reusable_production_load_test')
  then raise exception 'Non-test activity is present'; end if;
  if exists (select 1 from public.captain_settlement_earnings se join public.captain_compensations c on c.id=se.compensation_id join load_test_cleanup_ids i on i.id=c.ride_id)
    or exists (select 1 from public.captain_payout_disputes d join public.captain_payouts p on p.id=d.payout_id join public.captain_compensations c on c.id=p.compensation_id join load_test_cleanup_ids i on i.id=c.ride_id)
    or exists (select 1 from public.financial_adjustments a join load_test_cleanup_ids i on i.id=a.source_ride_id)
  then raise exception 'Unexpected financial activity linked to test ride'; end if;
end $guard$;
alter table public.captain_compensations disable trigger captain_compensations_immutable;
alter table public.captain_earnings_ledger disable trigger captain_earnings_ledger_immutable;
delete from public.captain_payout_events where payout_id in (select p.id from public.captain_payouts p join public.captain_compensations c on c.id=p.compensation_id join load_test_cleanup_ids i on i.id=c.ride_id);
delete from public.captain_payouts where compensation_id in (select c.id from public.captain_compensations c join load_test_cleanup_ids i on i.id=c.ride_id);
delete from public.captain_ride_verifications where compensation_id in (select c.id from public.captain_compensations c join load_test_cleanup_ids i on i.id=c.ride_id);
delete from public.captain_earnings_ledger where ride_id in (select id from load_test_cleanup_ids);
delete from public.captain_compensations where ride_id in (select id from load_test_cleanup_ids);
delete from public.ride_settlement_events where settlement_id in (select s.id from public.ride_settlements s join load_test_cleanup_ids i on i.id=s.ride_id);
delete from public.ride_settlements where ride_id in (select id from load_test_cleanup_ids);
delete from private.captain_launch_offer_rides where ride_id in (select id from load_test_cleanup_ids);
delete from private.targeted_offer_redemptions where ride_id in (select id from load_test_cleanup_ids);
delete from public.customer_promotion_entitlements where ride_id in (select id from load_test_cleanup_ids);
delete from public.ride_location_samples where ride_id in (select id from load_test_cleanup_ids);
delete from public.rides where id in (select id from load_test_cleanup_ids);
alter table public.captain_compensations enable trigger captain_compensations_immutable;
alter table public.captain_earnings_ledger enable trigger captain_earnings_ledger_immutable;
commit;
