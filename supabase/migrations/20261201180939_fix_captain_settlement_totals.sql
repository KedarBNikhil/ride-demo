-- Rebuild draft settlement totals from the actual linked earnings, including
-- rides linked by earlier runs. Paid and approved settlements are not changed.
create or replace function public.operator_generate_captain_settlement(p_settlement_date date)
returns public.settlement_batches
language plpgsql security definer set search_path = ''
as $$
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
    where r.status = 'completed' and r.customer_charge_type = 'free'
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
      where c.captain_id = s.captain_id and r.status = 'completed' and r.customer_charge_type = 'free'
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
$$;

-- Repair only unmodified draft/pending settlements; preserve all payment history.
with totals as (
  select cs.id, sum(c.total_company_payable)::numeric as gross, sum(e.amount)::numeric as net
  from public.captain_settlements cs
  join public.settlement_batches b on b.id = cs.batch_id
  join public.captain_settlement_earnings e on e.settlement_id = cs.id
  join public.captain_compensations c on c.id = e.compensation_id
  where b.status = 'DRAFT' and cs.payout_status = 'PENDING'
    and cs.paid_at is null and cs.external_reference is null
    and not exists (select 1 from public.captain_settlement_payment_events p where p.settlement_id = cs.id)
  group by cs.id
)
update public.captain_settlements cs
set gross_amount = t.gross, adjustments = t.net - t.gross, net_amount = t.net, updated_at = now()
from totals t where cs.id = t.id
  and (cs.gross_amount, cs.adjustments, cs.net_amount) is distinct from (t.gross, t.net - t.gross, t.net);
update public.settlement_batches b
set total_captains = totals.captains, total_amount = totals.amount
from (select cs.batch_id, count(*)::integer as captains, sum(cs.net_amount) as amount
      from public.captain_settlements cs group by cs.batch_id) totals
where b.id = totals.batch_id and b.status = 'DRAFT'
  and (b.total_captains, b.total_amount) is distinct from (totals.captains, totals.amount);
