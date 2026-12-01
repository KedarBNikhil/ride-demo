-- Read-only projection of the existing company-payable ride compensation.
-- These earnings are paid through the daily settlement, never wallet cash-out.
create function public.captain_free_ride_wallet()
returns table (id uuid, ride_id uuid, amount_paise integer, status text, created_at timestamptz, review_note text)
language sql stable security definer set search_path = '' as $$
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
    and r.status = 'completed' and r.customer_charge_type = 'free'
    and c.total_company_payable > 0
  order by c.verified_at desc, c.id;
$$;
revoke all on function public.captain_free_ride_wallet() from public, anon;
grant execute on function public.captain_free_ride_wallet() to authenticated;
