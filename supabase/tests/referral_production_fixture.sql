do $$ begin if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if; if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if; end $$;
create schema auth; create schema private;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
create table public.profiles(id uuid primary key, full_name text, phone text, deleted_at timestamptz);
create table public.captain_profiles(user_id uuid primary key references public.profiles(id));
create table public.captain_onboarding_resets(user_id uuid primary key);
create table public.captain_onboarding_applications(id uuid primary key default gen_random_uuid(), user_id uuid unique not null, status text, reviewed_at timestamptz, created_at timestamptz default now());
create table public.rides(id uuid primary key default gen_random_uuid(),captain_id uuid, status text, completed_at timestamptz);
create table public.captain_wallet_credits(id uuid primary key default gen_random_uuid(),captain_id uuid,ride_id uuid,campaign text,amount_paise int,status text,reviewed_at timestamptz,review_note text,created_at timestamptz default now());
create unique index captain_launch_offer_wallet_once on public.captain_wallet_credits(captain_id,campaign) where campaign='captain_signup_20261213' or campaign like 'captain_launch_20261214:%';
create table private.captain_launch_offer_rides(ride_id uuid primary key,captain_id uuid,completed_at timestamptz,decision text,reason text);
create table public.captain_payment_issues(ride_id uuid); create table public.customer_payment_issues(ride_id uuid);
create table public.captain_compensations(id uuid primary key,ride_id uuid); create table public.captain_ride_verifications(compensation_id uuid,status text);
create function private.ride_gps_evidence_metrics(uuid) returns table(tracking_status text) language sql as $$ select 'healthy'::text $$;
create function private.captain_offer_credit_eligible(p_credit uuid) returns boolean language sql stable security definer set search_path='' as $$
  select case
    when c.campaign = 'captain_signup_20261213' then
      (select count(*) from private.captain_launch_offer_rides r join public.rides ride on ride.id=r.ride_id where r.captain_id=c.captain_id and r.decision='eligible' and ride.status='completed') >= 10
    when c.campaign like 'captain_launch_20261214:%' then
      exists(select 1 from private.captain_launch_offer_rides r join public.rides ride on ride.id=r.ride_id where r.ride_id=c.ride_id and r.captain_id=c.captain_id and r.decision='eligible' and ride.status='completed')
    else true end
  from public.captain_wallet_credits c where c.id=p_credit;
$$;
create table public.test_baseline(definition text);
insert into public.test_baseline select pg_get_functiondef('private.captain_offer_credit_eligible(uuid)'::regprocedure);
insert into public.profiles(id,full_name) values('00000000-0000-0000-0000-000000000001','Existing approved'),('00000000-0000-0000-0000-000000000002','Re-onboarding'),('00000000-0000-0000-0000-000000000003','Deleted');
update public.profiles set deleted_at=now() where id='00000000-0000-0000-0000-000000000003';
insert into public.captain_profiles(user_id) select id from public.profiles;
insert into public.captain_onboarding_resets(user_id) values('00000000-0000-0000-0000-000000000002');
insert into public.captain_onboarding_applications(user_id,status,reviewed_at) values('00000000-0000-0000-0000-000000000001','approved',now());
