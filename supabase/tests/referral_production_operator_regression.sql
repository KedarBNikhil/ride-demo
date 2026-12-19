-- Run only in the disposable fixture database after both candidate migrations.
create function public.is_settlement_operator() returns boolean language sql as $$
  select auth.uid()='00000000-0000-0000-0000-000000000001'::uuid
$$;
-- Apply the operator migration before the block below.
do $$ begin
  perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
  if (select count(*) from public.operator_captain_referral_monitor()) <> (select count(*) from private.captain_referral_codes) then raise exception 'Unexpected report count'; end if;
  perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  begin
    perform public.operator_captain_referral_monitor();
    raise exception 'Unauthorized report access';
  exception when others then
    if sqlerrm <> 'Operator authorization required' then raise; end if;
  end;
end $$;
