do $$
declare owner_id uuid:='00000000-0000-0000-0000-000000000001'; friend uuid:=gen_random_uuid(); friend2 uuid:=gen_random_uuid(); customer2 uuid:=gen_random_uuid(); v_code text; rid uuid; first_ride uuid; v_credit uuid; n int; i int; before_def text; after_def text; injected text;
begin
  select definition into before_def from public.test_baseline;
  select pg_get_functiondef('private.captain_offer_credit_eligible(uuid)'::regprocedure) into after_def;
  injected := $part$    when c.campaign like 'captain_referral:%' then
      exists(select 1 from private.captain_referrals f
        join public.captain_onboarding_applications a on a.user_id=f.referred_captain_id and a.status='approved'
        where f.credit_id=c.id and (select count(*) from private.captain_launch_offer_rides o
          join public.rides r on r.id=o.ride_id where o.captain_id=f.referred_captain_id
          and o.decision='eligible' and r.status='completed'
          and o.completed_at>=coalesce(a.reviewed_at,a.created_at))>=3)
$part$;
  if replace(after_def,injected,'') <> before_def then raise exception 'Existing offer eligibility function changed'; end if;
  if (select count(*) from private.captain_referral_codes)<>1 then raise exception 'Backfill included wrong profiles'; end if;
  select code into v_code from private.captain_referral_codes where captain_id=owner_id;
  if v_code !~ '^[A-Z0-9]{6}$' then raise exception 'Invalid code'; end if;
  insert into public.profiles(id,full_name) values(friend,'Referred'),(customer2,'Other');
  insert into public.captain_onboarding_applications(user_id,status) values(friend,'draft');
  perform set_config('request.jwt.claim.sub',friend::text,true);
  begin perform public.captain_set_referral_code('ZZZZZZ'); raise exception 'invalid accepted'; exception when others then if sqlerrm='invalid accepted' then raise; end if; end;
  perform public.captain_set_referral_code(lower(v_code));
  if not exists(select 1 from private.captain_referrals where referred_captain_id=friend and referrer_captain_id=owner_id) then raise exception 'Referral missing'; end if;
  update public.captain_onboarding_applications set status='approved',reviewed_at=now() where user_id=friend;
  insert into public.captain_profiles(user_id) values(friend);
  if not exists(select 1 from private.captain_referral_codes where captain_id=friend and code<>v_code) then raise exception 'New approval code missing'; end if;
  begin perform public.captain_set_referral_code(v_code); raise exception 'approved accepted'; exception when others then if sqlerrm='approved accepted' then raise; end if; end;
  for i in 1..3 loop
    insert into public.rides(captain_id,status,completed_at) values(friend,'completed',now()) returning id into rid;
    if i=1 then first_ride:=rid; end if;
    insert into private.captain_launch_offer_rides values(rid,friend,now(),case when i=3 then 'pending' else 'eligible' end,null);
  end loop;
  if exists(select 1 from public.captain_wallet_credits where campaign like 'captain_referral:%') then raise exception 'Credited before 3 eligible rides'; end if;
  update private.captain_launch_offer_rides set decision='eligible' where ride_id=rid;
  select credit_id into v_credit from private.captain_referrals where referred_captain_id=friend;
  if not exists(select 1 from public.captain_wallet_credits where id=v_credit and captain_id=owner_id and amount_paise=5000 and status='approved') then raise exception 'Missing credit'; end if;
  perform private.captain_referral_sync(friend);
  if (select count(*) from public.captain_wallet_credits where campaign='captain_referral:'||friend::text)<>1 then raise exception 'Duplicate credit'; end if;
  update private.captain_launch_offer_rides set decision='pending' where ride_id=first_ride;
  if private.captain_offer_credit_eligible(v_credit) or (select status from public.captain_wallet_credits where id=v_credit)<>'pending' then raise exception 'Flagged ride did not hold reward'; end if;
  update private.captain_launch_offer_rides set decision='eligible' where ride_id=first_ride;
  if not private.captain_offer_credit_eligible(v_credit) or (select status from public.captain_wallet_credits where id=v_credit)<>'approved' then raise exception 'Review did not restore reward'; end if;
  insert into public.profiles(id,full_name) values(friend2,'Second referral');
  insert into public.captain_onboarding_applications(user_id,status) values(friend2,'draft');
  perform set_config('request.jwt.claim.sub',friend2::text,true);
  perform public.captain_set_referral_code(v_code);
  update public.captain_onboarding_applications set status='approved',reviewed_at=now() where user_id=friend2;
  for i in 1..3 loop
    insert into public.rides(captain_id,status,completed_at) values(friend2,'completed',now()) returning id into rid;
    insert into private.captain_launch_offer_rides values(rid,friend2,now(),'eligible',null);
  end loop;
  if (select count(*) from public.captain_wallet_credits where captain_id=owner_id and campaign like 'captain_referral:%')<>2 then raise exception 'Multiple referrals not credited separately'; end if;
  update public.profiles set deleted_at=now() where id=owner_id;
  if not exists(select 1 from private.captain_referral_codes where captain_id=owner_id and disabled_at is not null) then raise exception 'Deleted account code active'; end if;
end $$;
