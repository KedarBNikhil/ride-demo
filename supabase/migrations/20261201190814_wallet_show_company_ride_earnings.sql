-- Operator-only view. Free-ride rows are informational and retain the existing
-- settlement verification/payout workflow; wallet bonus actions are unchanged.
create or replace function public.operator_wallet_earnings_queue()
returns table (
  credit_id uuid, captain_name text, ride_id uuid, amount_paise integer,
  credit_status text, created_at timestamptz, review_note text,
  cashout_id uuid, cashout_status text, payout_method text,
  payout_details jsonb, reference text, reason text, earning_kind text
)
language plpgsql stable security definer set search_path = '' as $$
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
    null::jsonb, null::text, 'Customer free ride'::text, 'company_ride'::text
  from public.captain_compensations c
  join public.rides r on r.id = c.ride_id
  join public.captain_ride_verifications v on v.compensation_id = c.id
  left join public.profiles p on p.id = c.captain_id
  left join public.captain_settlement_earnings e on e.compensation_id = c.id
  left join public.captain_settlements s on s.id = e.settlement_id
  where r.status = 'completed' and r.customer_charge_type = 'free' and c.total_company_payable > 0
  order by 6 desc;
end;
$$;
revoke all on function public.operator_wallet_earnings_queue() from public, anon;
grant execute on function public.operator_wallet_earnings_queue() to authenticated;
