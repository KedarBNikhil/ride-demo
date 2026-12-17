-- Production dry run only: all changes roll back and no data is deleted.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '10s';
lock table public.rides, public.ride_offers, public.captain_availability,
  public.captain_compensations, public.captain_earnings_ledger,
  public.captain_payouts, public.captain_payout_events, public.captain_ride_verifications
  in access exclusive mode nowait;
do $guard$
begin
  if exists(select 1 from public.captain_availability where is_online)
     or exists(select 1 from public.rides where status in ('requested','searching','accepted','arrived','in_progress'))
  then raise exception 'Production activity detected; dry run aborted'; end if;
end $guard$;
alter table public.captain_compensations disable trigger captain_compensations_immutable;
alter table public.captain_earnings_ledger disable trigger captain_earnings_ledger_immutable;
alter table public.captain_compensations enable trigger captain_compensations_immutable;
alter table public.captain_earnings_ledger enable trigger captain_earnings_ledger_immutable;
rollback;
