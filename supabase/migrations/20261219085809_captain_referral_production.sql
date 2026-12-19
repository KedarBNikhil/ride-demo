-- Production candidate: one code per approved Captain, one reward per referral.
-- Verify live bonus function definition and avoid replacing other campaign rules.
create table private.captain_referral_codes (
  captain_id uuid primary key references public.profiles(id),
  code text not null unique check (code ~ '^[A-Z0-9]{6}$'),
  created_at timestamptz not null default now(),
  disabled_at timestamptz
);
create table private.captain_referrals (
  referred_captain_id uuid primary key references public.profiles(id),
  referrer_captain_id uuid not null references public.profiles(id),
  code text not null references private.captain_referral_codes(code),
  application_id uuid not null references public.captain_onboarding_applications(id),
  created_at timestamptz not null default now(),
  credit_id uuid unique references public.captain_wallet_credits(id),
  check (referred_captain_id <> referrer_captain_id)
);
alter table private.captain_referral_codes enable row level security;
alter table private.captain_referrals enable row level security;
revoke all on private.captain_referral_codes, private.captain_referrals from public, anon, authenticated;

create function private.captain_referral_ensure_code(p_captain uuid) returns void
language plpgsql security definer set search_path='' as $$
declare v_code text;
begin
  if exists(select 1 from private.captain_referral_codes where captain_id=p_captain) then return; end if;
  loop
    v_code := upper(substr(replace(gen_random_uuid()::text,'-',''),1,6));
    insert into private.captain_referral_codes(captain_id,code) values(p_captain,v_code) on conflict do nothing;
    exit when exists(select 1 from private.captain_referral_codes where captain_id=p_captain);
  end loop;
end $$;
create function private.captain_referral_approval() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.status='approved' and (tg_op='INSERT' or old.status is distinct from 'approved') then
    perform private.captain_referral_ensure_code(new.user_id);
  end if;
  return new;
end $$;
create trigger captain_referral_approval after insert or update of status on public.captain_onboarding_applications
for each row execute function private.captain_referral_approval();
-- Include established legacy profiles but not Captains currently undergoing re-onboarding.
do $$ declare c record; begin
  for c in select p.user_id from public.captain_profiles p join public.profiles profile on profile.id=p.user_id
    where profile.deleted_at is null
      and not exists(select 1 from public.captain_onboarding_resets r where r.user_id=p.user_id)
      and (not exists(select 1 from public.captain_onboarding_applications a where a.user_id=p.user_id)
        or exists(select 1 from public.captain_onboarding_applications a where a.user_id=p.user_id and a.status='approved'))
  loop perform private.captain_referral_ensure_code(c.user_id); end loop;
end $$;

create function public.captain_set_referral_code(p_code text) returns void
language plpgsql security definer set search_path='' as $$
declare uid uuid := auth.uid(); a public.captain_onboarding_applications; owner_id uuid; normalized text := upper(trim(coalesce(p_code,'')));
begin
  if uid is null then raise exception 'Authentication required'; end if;
  select * into a from public.captain_onboarding_applications where user_id=uid for update;
  if not found or a.status <> 'draft' or exists(select 1 from public.captain_profiles where user_id=uid) then
    raise exception 'Referral code can only be entered during a new Captain draft application';
  end if;
  if normalized='' then delete from private.captain_referrals where referred_captain_id=uid; return; end if;
  select c.captain_id into owner_id from private.captain_referral_codes c
    where c.code=normalized and c.disabled_at is null
    and exists(select 1 from public.captain_profiles p where p.user_id=c.captain_id)
    and not exists(select 1 from public.captain_onboarding_resets r where r.user_id=c.captain_id)
    and (not exists(select 1 from public.captain_onboarding_applications x where x.user_id=c.captain_id)
      or exists(select 1 from public.captain_onboarding_applications x where x.user_id=c.captain_id and x.status='approved'));
  if owner_id is null or owner_id=uid then raise exception 'Invalid referral code'; end if;
  insert into private.captain_referrals(referred_captain_id,referrer_captain_id,code,application_id)
    values(uid,owner_id,normalized,a.id)
    on conflict(referred_captain_id) do update set referrer_captain_id=excluded.referrer_captain_id, code=excluded.code, application_id=excluded.application_id, created_at=now()
    where private.captain_referrals.credit_id is null;
end $$;

create function private.captain_referral_sync(p_captain uuid) returns void
language plpgsql security definer set search_path='' as $$
declare ref private.captain_referrals; n integer; credit uuid; third_ride uuid;
begin
  select * into ref from private.captain_referrals where referred_captain_id=p_captain for update;
  if not found then return; end if;
  select count(*) into n from private.captain_launch_offer_rides o
    join public.rides r on r.id=o.ride_id
    join public.captain_onboarding_applications a on a.user_id=p_captain and a.status='approved'
    where o.captain_id=p_captain and o.decision='eligible' and r.status='completed'
      and o.completed_at >= coalesce(a.reviewed_at,a.created_at);
  if n>=3 then
    if ref.credit_id is null then
      select o.ride_id into third_ride from private.captain_launch_offer_rides o
        join public.rides r on r.id=o.ride_id
        join public.captain_onboarding_applications a on a.user_id=p_captain and a.status='approved'
        where o.captain_id=p_captain and o.decision='eligible' and r.status='completed'
          and o.completed_at >= coalesce(a.reviewed_at,a.created_at)
        order by o.completed_at,o.ride_id offset 2 limit 1;
      insert into public.captain_wallet_credits(captain_id,ride_id,campaign,amount_paise,status,reviewed_at,review_note)
        values(ref.referrer_captain_id,third_ride,'captain_referral:'||p_captain::text,5000,'approved',now(),'Captain referral bonus')
        returning id into credit;
      update private.captain_referrals set credit_id=credit where referred_captain_id=p_captain;
    else
      update public.captain_wallet_credits set status='approved', reviewed_at=now(), review_note='Captain referral bonus'
        where id=ref.credit_id and status='pending';
    end if;
  elsif ref.credit_id is not null then
    update public.captain_wallet_credits set status='pending', review_note='Referral rides under review'
      where id=ref.credit_id and status='approved';
  end if;
end $$;
create function private.captain_referral_ride_sync() returns trigger
language plpgsql security definer set search_path='' as $$
begin perform private.captain_referral_sync(new.captain_id); return new; end $$;
create trigger captain_referral_ride_sync after insert or update of decision on private.captain_launch_offer_rides
for each row execute function private.captain_referral_ride_sync();

-- Ensure referral rides are tracked even when the older signup campaign excludes the Captain.
create function private.captain_referral_completed() returns trigger
language plpgsql security definer set search_path='' as $$
declare tracking text; problem boolean;
begin
  if new.status <> 'completed' or old.status='completed' or new.captain_id is null or new.completed_at is null
    or not exists(select 1 from private.captain_referrals where referred_captain_id=new.captain_id) then return new; end if;
  select tracking_status into tracking from private.ride_gps_evidence_metrics(new.id);
  select exists(select 1 from public.captain_payment_issues where ride_id=new.id)
    or exists(select 1 from public.customer_payment_issues where ride_id=new.id)
    or exists(select 1 from public.captain_compensations c join public.captain_ride_verifications v on v.compensation_id=c.id where c.ride_id=new.id and v.status='REJECTED') into problem;
  insert into private.captain_launch_offer_rides(ride_id,captain_id,completed_at,decision,reason)
    values(new.id,new.captain_id,new.completed_at,case when problem or tracking is distinct from 'healthy' then 'pending' else 'eligible' end,
      case when problem then 'Ride issue or rejected verification' when tracking is distinct from 'healthy' then 'GPS evidence: '||coalesce(tracking,'unavailable') else null end)
    on conflict(ride_id) do nothing;
  return new;
end $$;
create trigger z_captain_referral_completed after update of status on public.rides
for each row execute function private.captain_referral_completed();

-- Preserve all production campaign branches. Abort rather than replacing an
-- unfamiliar function definition; only insert the referral condition.
do $migration$
declare definition text; marker text := '    else true end'; replacement text;
begin
  select pg_get_functiondef('private.captain_offer_credit_eligible(uuid)'::regprocedure) into definition;
  if position(marker in definition)=0 or position('captain_referral:%' in definition)>0 then
    raise exception 'Unexpected production offer eligibility definition; review before applying';
  end if;
  replacement := $body$    when c.campaign like 'captain_referral:%' then
      exists(select 1 from private.captain_referrals f
        join public.captain_onboarding_applications a on a.user_id=f.referred_captain_id and a.status='approved'
        where f.credit_id=c.id and (select count(*) from private.captain_launch_offer_rides o
          join public.rides r on r.id=o.ride_id where o.captain_id=f.referred_captain_id
          and o.decision='eligible' and r.status='completed'
          and o.completed_at>=coalesce(a.reviewed_at,a.created_at))>=3)
    else true end$body$;
  execute replace(definition,marker,replacement);
end $migration$;

create function public.captain_referral_status() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare uid uuid := auth.uid(); result jsonb;
begin
  if uid is null then raise exception 'Authentication required'; end if;
  select jsonb_build_object('code',(select code from private.captain_referral_codes where captain_id=uid and disabled_at is null),
    'entered_code',(select f.code from private.captain_referrals f where f.referred_captain_id=uid),
    'referrals',coalesce((select jsonb_agg(jsonb_build_object('name',p.full_name,'status',a.status,'eligible_rides',least(3,(select count(*) from private.captain_launch_offer_rides o join public.rides r on r.id=o.ride_id where o.captain_id=f.referred_captain_id and o.decision='eligible' and r.status='completed' and o.completed_at>=coalesce(a.reviewed_at,a.created_at))),'review_rides',(select count(*) from private.captain_launch_offer_rides o where o.captain_id=f.referred_captain_id and o.decision='pending'),'credit_status',c.status) order by f.created_at desc)
      from private.captain_referrals f join public.profiles p on p.id=f.referred_captain_id join public.captain_onboarding_applications a on a.id=f.application_id left join public.captain_wallet_credits c on c.id=f.credit_id where f.referrer_captain_id=uid),'[]'::jsonb)) into result;
  return result;
end $$;
revoke all on function private.captain_referral_ensure_code(uuid),private.captain_referral_approval(),private.captain_referral_sync(uuid),private.captain_referral_ride_sync(),private.captain_referral_completed() from public,anon,authenticated;
revoke all on function public.captain_set_referral_code(text),public.captain_referral_status() from public,anon;
grant execute on function public.captain_set_referral_code(text),public.captain_referral_status() to authenticated;

-- A deleted account retains historical records, but its code cannot be reused.
create function private.captain_referral_disable_deleted() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then
    update private.captain_referral_codes set disabled_at=coalesce(disabled_at,now()) where captain_id=new.id;
  end if;
  return new;
end $$;
revoke all on function private.captain_referral_disable_deleted() from public,anon,authenticated;
create trigger captain_referral_disable_deleted after update of deleted_at on public.profiles
for each row execute function private.captain_referral_disable_deleted();
update private.captain_referral_codes c set disabled_at=coalesce(c.disabled_at,now())
from public.profiles p where p.id=c.captain_id and p.deleted_at is not null;
