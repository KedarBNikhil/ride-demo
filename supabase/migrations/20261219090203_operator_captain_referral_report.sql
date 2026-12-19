-- Operator-only report. Referral tables remain private.
create function public.operator_captain_referral_monitor()
returns table (
  referrer_id uuid, referrer_name text, referrer_phone text, referral_code text,
  code_created_at timestamptz, code_disabled_at timestamptz,
  referred_id uuid, referred_name text, referred_phone text, referral_created_at timestamptz,
  application_status text, application_reviewed_at timestamptz,
  eligible_rides bigint, review_rides bigint, excluded_rides bigint,
  review_reasons text[], bonus_status text, bonus_amount_paise integer,
  bonus_created_at timestamptz
)
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or not public.is_settlement_operator() then
    raise exception 'Operator authorization required';
  end if;
  return query
    select codes.captain_id, owner.full_name, owner.phone, codes.code, codes.created_at, codes.disabled_at,
      ref.referred_captain_id, referred.full_name, referred.phone, ref.created_at,
      application.status, application.reviewed_at,
      coalesce(ride_summary.eligible,0), coalesce(ride_summary.pending,0), coalesce(ride_summary.excluded,0),
      coalesce(ride_summary.reasons,array[]::text[]), credit.status, credit.amount_paise, credit.created_at
    from private.captain_referral_codes codes
    join public.profiles owner on owner.id=codes.captain_id
    left join private.captain_referrals ref on ref.referrer_captain_id=codes.captain_id
    left join public.profiles referred on referred.id=ref.referred_captain_id
    left join public.captain_onboarding_applications application on application.id=ref.application_id
    left join public.captain_wallet_credits credit on credit.id=ref.credit_id
    left join lateral (
      select count(*) filter(where o.decision='eligible' and r.status='completed') as eligible,
        count(*) filter(where o.decision='pending' and r.status='completed') as pending,
        count(*) filter(where o.decision='excluded' and r.status='completed') as excluded,
        array_agg(distinct o.reason) filter(where o.decision='pending' and r.status='completed' and o.reason is not null) as reasons
      from private.captain_launch_offer_rides o
      join public.rides r on r.id=o.ride_id
      where o.captain_id=ref.referred_captain_id and application.status='approved'
        and o.completed_at>=coalesce(application.reviewed_at,application.created_at)
    ) ride_summary on true
    order by owner.full_name nulls last,codes.code,ref.created_at desc nulls last;
end $$;
revoke all on function public.operator_captain_referral_monitor() from public,anon;
grant execute on function public.operator_captain_referral_monitor() to authenticated;
