-- Limit uniqueness to the two offer campaigns; preserve existing bonus batches.
create unique index captain_launch_offer_wallet_once on public.captain_wallet_credits(captain_id,campaign)
  where campaign='captain_signup_20261213' or campaign like 'captain_launch_20261214:%';

-- Production: Captain signup registrations begin on 13 December 2026 IST.
-- Record the first 50 eligible approvals permanently and serialise allocation.
create table private.captain_launch_offer_roster (
  captain_id uuid primary key references public.profiles(id),
  application_id uuid not null references public.captain_onboarding_applications(id),
  approval_time timestamptz not null,
  slot smallint not null unique check (slot between 1 and 50)
);
revoke all on private.captain_launch_offer_roster from public, anon, authenticated;

create function private.captain_launch_offer_assign_slot()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_slot integer;
begin
  if new.status <> 'approved' or
     (tg_op = 'UPDATE' and old.status = 'approved') or
     not exists (
       select 1 from public.user_app_roles a
       where a.user_id = new.user_id and a.app_variant = 'captain'
         and a.registered_at >= '2026-12-13 00:00:00 Asia/Kolkata'::timestamptz
     ) then
    return new;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(20261214, 50);
  if exists (select 1 from private.captain_launch_offer_roster where captain_id = new.user_id) then
    return new;
  end if;
  select coalesce(max(slot), 0) + 1 into v_slot from private.captain_launch_offer_roster;
  if v_slot <= 50 then
    insert into private.captain_launch_offer_roster(captain_id, application_id, approval_time, slot)
      values (new.user_id, new.id, coalesce(new.reviewed_at, now()), v_slot);
  end if;
  return new;
end $$;


revoke all on function private.captain_launch_offer_assign_slot() from public, anon, authenticated;
create trigger captain_launch_offer_assign_slot
after insert or update of status on public.captain_onboarding_applications
for each row execute function private.captain_launch_offer_assign_slot();

-- Offer-specific decisions are separate from ordinary ride and payment state.
create table private.captain_launch_offer_rides (
  ride_id uuid primary key references public.rides(id),
  captain_id uuid not null references public.profiles(id),
  completed_at timestamptz not null,
  decision text not null check (decision in ('eligible','pending','excluded')),
  reason text,
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id)
);
create index captain_launch_offer_rides_captain_idx
  on private.captain_launch_offer_rides(captain_id, decision, completed_at);
revoke all on private.captain_launch_offer_rides from public, anon, authenticated;

create function private.captain_launch_offer_sync(p_captain uuid)
returns void language plpgsql security definer set search_path='' as $$
declare n integer; r record;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_captain::text, 14122026));
  select count(*) into n from private.captain_launch_offer_rides o
    join public.rides ride on ride.id=o.ride_id
    where o.captain_id=p_captain and o.decision='eligible' and ride.status='completed';
  if n >= 10 then
    insert into public.captain_wallet_credits(captain_id,ride_id,campaign,amount_paise,status)
    select p_captain, o.ride_id, 'captain_signup_20261213', 10000, 'pending'
    from private.captain_launch_offer_rides o join public.rides ride on ride.id=o.ride_id
    where o.captain_id=p_captain and o.decision='eligible' and ride.status='completed'
    order by o.completed_at,o.ride_id offset 9 limit 1
    on conflict do nothing;
  else
    delete from public.captain_wallet_credits
    where captain_id=p_captain and campaign='captain_signup_20261213' and status='pending';
  end if;

  if exists(select 1 from private.captain_launch_offer_roster where captain_id=p_captain) then
    for r in
      select o.ride_id from private.captain_launch_offer_rides o
      join public.rides ride on ride.id=o.ride_id
      where o.captain_id=p_captain and o.decision='eligible' and ride.status='completed'
        and o.completed_at >= '2026-12-14 00:00:00 Asia/Kolkata'::timestamptz
        and o.completed_at < '2026-12-15 00:00:00 Asia/Kolkata'::timestamptz
      order by o.completed_at,o.ride_id
    loop
      exit when (select count(*) from public.captain_wallet_credits
                 where captain_id=p_captain and campaign like 'captain_launch_20261214:%'
                   and status <> 'rejected') >= 10;
      insert into public.captain_wallet_credits(captain_id,ride_id,campaign,amount_paise,status)
      values(p_captain,r.ride_id,'captain_launch_20261214:'||r.ride_id::text,1000,'pending')
      on conflict do nothing;
    end loop;
  end if;
end $$;
revoke all on function private.captain_launch_offer_sync(uuid) from public,anon,authenticated;

create function private.captain_launch_offer_completed()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_tracking text; v_problem boolean;
begin
  if new.status <> 'completed' or old.status = 'completed' or new.captain_id is null
     or new.completed_at is null or not exists (
       select 1 from public.user_app_roles a where a.user_id=new.captain_id
         and a.app_variant='captain'
         and a.registered_at >= '2026-12-13 00:00:00 Asia/Kolkata'::timestamptz
         and a.registered_at <= new.completed_at
     ) then return new; end if;
  select tracking_status into v_tracking from private.ride_gps_evidence_metrics(new.id);
  select exists(select 1 from public.captain_payment_issues i where i.ride_id=new.id)
      or exists(select 1 from public.customer_payment_issues i where i.ride_id=new.id)
      or exists(select 1 from public.captain_compensations c
                join public.captain_ride_verifications v on v.compensation_id=c.id
                where c.ride_id=new.id and v.status='REJECTED')
    into v_problem;
  insert into private.captain_launch_offer_rides(ride_id,captain_id,completed_at,decision,reason)
  values(new.id,new.captain_id,new.completed_at,
    case when v_problem or v_tracking is distinct from 'healthy' then 'pending' else 'eligible' end,
    case when v_problem then 'Ride issue or rejected verification'
         when v_tracking is distinct from 'healthy' then 'GPS evidence: '||coalesce(v_tracking,'unavailable')
         else null end)
  on conflict (ride_id) do nothing;
  perform private.captain_launch_offer_sync(new.captain_id);
  return new;
end $$;
revoke all on function private.captain_launch_offer_completed() from public,anon,authenticated;
create trigger captain_launch_offer_completed after update of status on public.rides
for each row execute function private.captain_launch_offer_completed();

create function private.captain_launch_offer_flag_issue()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_captain uuid;
begin
  update private.captain_launch_offer_rides
    set decision='pending', reason='Ride issue reported', reviewed_at=null, reviewed_by=null
    where ride_id=new.ride_id returning captain_id into v_captain;
  if v_captain is not null then
    delete from public.captain_wallet_credits
      where ride_id=new.ride_id and campaign like 'captain_launch_20261214:%' and status='pending';
    perform private.captain_launch_offer_sync(v_captain);
  end if;
  return new;
end $$;
revoke all on function private.captain_launch_offer_flag_issue() from public,anon,authenticated;
create trigger captain_launch_offer_captain_issue after insert on public.captain_payment_issues
for each row execute function private.captain_launch_offer_flag_issue();
create trigger captain_launch_offer_customer_issue after insert on public.customer_payment_issues
for each row execute function private.captain_launch_offer_flag_issue();

create function private.captain_launch_offer_flag_verification()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_captain uuid; v_ride uuid;
begin
  if new.status <> 'REJECTED' then return new; end if;
  select ride_id into v_ride from public.captain_compensations where id=new.compensation_id;
  update private.captain_launch_offer_rides
    set decision='pending',reason='Ride verification rejected',reviewed_at=null,reviewed_by=null
    where ride_id=v_ride returning captain_id into v_captain;
  if v_captain is not null then
    delete from public.captain_wallet_credits
      where ride_id=v_ride and campaign like 'captain_launch_20261214:%' and status='pending';
    perform private.captain_launch_offer_sync(v_captain);
  end if;
  return new;
end $$;
revoke all on function private.captain_launch_offer_flag_verification() from public,anon,authenticated;
create trigger captain_launch_offer_verification after insert or update of status on public.captain_ride_verifications
for each row execute function private.captain_launch_offer_flag_verification();

create function public.operator_captain_offer_review(p_ride uuid,p_decision text,p_note text)
returns void language plpgsql security definer set search_path='' as $$
declare v_captain uuid;
begin
  if auth.uid() is null or not public.is_settlement_operator() then
    raise exception 'Operator authorization required';
  end if;
  if p_decision not in ('eligible','excluded') or length(trim(coalesce(p_note,'')))=0 then
    raise exception 'Decision and note required';
  end if;
  update private.captain_launch_offer_rides
    set decision=p_decision,reason=trim(p_note),reviewed_at=now(),reviewed_by=auth.uid()
    where ride_id=p_ride and decision='pending' returning captain_id into v_captain;
  if v_captain is null then raise exception 'Ride is not awaiting offer review'; end if;
  perform private.captain_launch_offer_sync(v_captain);
end $$;
revoke all on function public.operator_captain_offer_review(uuid,text,text) from public,anon;
grant execute on function public.operator_captain_offer_review(uuid,text,text) to authenticated;

create function public.operator_captain_offer_review_queue()
returns table(ride_id uuid,captain_id uuid,captain_name text,completed_at timestamptz,reason text)
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or not public.is_settlement_operator() then
    raise exception 'Operator authorization required';
  end if;
  return query select o.ride_id,o.captain_id,p.full_name,o.completed_at,o.reason
    from private.captain_launch_offer_rides o join public.profiles p on p.id=o.captain_id
    where o.decision='pending' order by o.completed_at,o.ride_id;
end $$;
revoke all on function public.operator_captain_offer_review_queue() from public,anon;
grant execute on function public.operator_captain_offer_review_queue() to authenticated;

-- Recheck eligibility at approval, cash-out request, and payout recording. A
-- complaint can arrive after the credit was created or approved.
create function private.captain_offer_credit_eligible(p_credit uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select case
    when c.campaign = 'captain_signup_20261213' then
      (select count(*) from private.captain_launch_offer_rides r
       join public.rides ride on ride.id=r.ride_id
       where r.captain_id=c.captain_id and r.decision='eligible' and ride.status='completed') >= 10
    when c.campaign like 'captain_launch_20261214:%' then
      exists(select 1 from private.captain_launch_offer_rides r
             join public.rides ride on ride.id=r.ride_id
             where r.ride_id=c.ride_id and r.captain_id=c.captain_id
               and r.decision='eligible' and ride.status='completed')
    else true end
  from public.captain_wallet_credits c where c.id=p_credit;
$$;
revoke all on function private.captain_offer_credit_eligible(uuid) from public,anon,authenticated;

create or replace function public.operator_wallet_review(p_credit_id uuid,p_decision text,p_note text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not public.is_settlement_operator() then raise exception 'Operator authorization required'; end if;
  if p_decision not in ('approved','rejected') or length(trim(coalesce(p_note,'')))=0 then raise exception 'Decision and note required'; end if;
  if p_decision='approved' and private.captain_offer_credit_eligible(p_credit_id) is not true then
    raise exception 'Offer credit needs ride review before approval';
  end if;
  update public.captain_wallet_credits set status=p_decision,reviewed_at=now(),reviewed_by=auth.uid(),review_note=trim(p_note)
    where id=p_credit_id and status='pending';
  if not found then raise exception 'Credit is not pending review'; end if;
end $$;

create or replace function public.captain_wallet_request_cashout(p_credit_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare c public.captain_wallet_credits; a public.captain_onboarding_applications; v_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into c from public.captain_wallet_credits where id=p_credit_id and captain_id=auth.uid() for update;
  if not found or c.status <> 'approved' then raise exception 'Credit is not available for cash out'; end if;
  if private.captain_offer_credit_eligible(c.id) is not true then raise exception 'Credit needs ride review'; end if;
  select * into a from public.captain_onboarding_applications where user_id=auth.uid() and status='approved'
    order by reviewed_at desc nulls last,created_at desc limit 1;
  if not found or a.payout_method not in ('upi','bank') or a.payout_details is null then raise exception 'Approved payout details required'; end if;
  insert into public.captain_wallet_cashouts(captain_id,credit_id,amount_paise,payout_method,payout_details)
    values(c.captain_id,c.id,c.amount_paise,a.payout_method,a.payout_details) returning id into v_id;
  update public.captain_wallet_credits set status='requested' where id=c.id;
  return v_id;
end $$;

create or replace function public.operator_wallet_resolve_cashout(p_cashout_id uuid,p_decision text,p_reference text,p_note text)
returns void language plpgsql security definer set search_path='' as $$
declare w public.captain_wallet_cashouts;
begin
  if auth.uid() is null or not public.is_settlement_operator() then raise exception 'Operator authorization required'; end if;
  if p_decision not in ('paid','rejected') or (p_decision='paid' and length(trim(coalesce(p_reference,'')))=0)
     or (p_decision='rejected' and length(trim(coalesce(p_note,'')))=0) then raise exception 'Payment reference or rejection reason required'; end if;
  select * into w from public.captain_wallet_cashouts where id=p_cashout_id for update;
  if not found or w.status <> 'requested' then raise exception 'Cashout is not pending'; end if;
  if p_decision='paid' and private.captain_offer_credit_eligible(w.credit_id) is not true then raise exception 'Credit needs ride review'; end if;
  update public.captain_wallet_cashouts set status=p_decision,resolved_at=now(),resolved_by=auth.uid(),
    reference=nullif(trim(coalesce(p_reference,'')),''),note=nullif(trim(coalesce(p_note,'')),'') where id=w.id;
  update public.captain_wallet_credits set status=case when p_decision='paid' then 'paid' else 'approved' end
    where id=w.credit_id and status='requested';
  if not found then raise exception 'Credit state mismatch'; end if;
end $$;


-- Production: a ride that stops being completed cannot earn an offer credit.
alter table private.captain_launch_offer_roster enable row level security;
alter table private.captain_launch_offer_rides enable row level security;

create function private.captain_launch_offer_status_change()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_captain uuid;
begin
  if old.status='completed' and new.status<>'completed' then
    update private.captain_launch_offer_rides
      set decision='excluded',reason='Ride is no longer completed',
          reviewed_at=null,reviewed_by=null
      where ride_id=new.id returning captain_id into v_captain;
    if v_captain is not null then
      delete from public.captain_wallet_credits
        where ride_id=new.id and campaign like 'captain_launch_20261214:%' and status='pending';
      perform private.captain_launch_offer_sync(v_captain);
    end if;
  end if;
  return new;
end $$;
revoke all on function private.captain_launch_offer_status_change() from public,anon,authenticated;
create trigger captain_launch_offer_status_change after update of status on public.rides
for each row execute function private.captain_launch_offer_status_change();


-- Production: each captain can see only their own offer progress.
create function public.captain_offer_progress()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare uid uuid := auth.uid(); eligible boolean; slot_number integer; result jsonb;
begin
  if uid is null then raise exception 'Authentication required'; end if;
  select exists(select 1 from public.user_app_roles a where a.user_id=uid
    and a.app_variant='captain'
    and a.registered_at >= '2026-12-13 00:00:00 Asia/Kolkata'::timestamptz)
    into eligible;
  select slot into slot_number from private.captain_launch_offer_roster where captain_id=uid;
  select jsonb_build_object(
    'signup_eligible',eligible,
    'signup_rides',(select least(count(*),10) from private.captain_launch_offer_rides o
      join public.rides r on r.id=o.ride_id
      where o.captain_id=uid and o.decision='eligible' and r.status='completed'),
    'signup_review_rides',(select count(*) from private.captain_launch_offer_rides o
      join public.rides r on r.id=o.ride_id
      where o.captain_id=uid and o.decision='pending' and r.status='completed'),
    'signup_status',(select case when c.status in ('pending','approved','requested') and not private.captain_offer_credit_eligible(c.id)
      then 'under_review' else c.status end from public.captain_wallet_credits c
      where c.captain_id=uid and c.campaign='captain_signup_20261213' limit 1),
    'launch_eligible',slot_number is not null,
    'launch_slot',slot_number,
    'launch_rides',(select count(*) from public.captain_wallet_credits c
      where c.captain_id=uid and c.campaign like 'captain_launch_20261214:%' and c.status <> 'rejected'
        and (c.status='paid' or private.captain_offer_credit_eligible(c.id))),
    'launch_pending_paise',(select coalesce(sum(c.amount_paise),0) from public.captain_wallet_credits c
      where c.captain_id=uid and c.campaign like 'captain_launch_20261214:%'
        and (c.status='pending' or (c.status='approved' and not private.captain_offer_credit_eligible(c.id)))),
    'launch_approved_paise',(select coalesce(sum(c.amount_paise),0) from public.captain_wallet_credits c
      where c.captain_id=uid and c.campaign like 'captain_launch_20261214:%' and c.status='approved'
        and private.captain_offer_credit_eligible(c.id)),
    'launch_requested_paise',(select coalesce(sum(c.amount_paise),0) from public.captain_wallet_credits c
      where c.captain_id=uid and c.campaign like 'captain_launch_20261214:%' and c.status='requested'),
    'launch_paid_paise',(select coalesce(sum(c.amount_paise),0) from public.captain_wallet_credits c
      where c.captain_id=uid and c.campaign like 'captain_launch_20261214:%' and c.status='paid'),
    'launch_review_rides',(select count(*) from private.captain_launch_offer_rides o
      join public.rides r on r.id=o.ride_id
      where o.captain_id=uid and o.decision='pending' and r.status='completed'
        and o.completed_at >= '2026-12-14 00:00:00 Asia/Kolkata'::timestamptz
        and o.completed_at < '2026-12-15 00:00:00 Asia/Kolkata'::timestamptz)
  ) into result;
  return result;
end $$;
revoke all on function public.captain_offer_progress() from public,anon;
grant execute on function public.captain_offer_progress() to authenticated;


-- Production: explicit admin test exceptions do not consume normal launch slots.
create table private.captain_offer_test_exceptions (
  captain_id uuid primary key references public.profiles(id),
  enabled_at timestamptz not null default now()
);
alter table private.captain_offer_test_exceptions enable row level security;
revoke all on private.captain_offer_test_exceptions from public, anon, authenticated;

create or replace function private.captain_launch_offer_sync(p_captain uuid)
returns void language plpgsql security definer set search_path='' as $$
declare n integer; r record;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_captain::text, 14122026));
  select count(*) into n from private.captain_launch_offer_rides o
    join public.rides ride on ride.id=o.ride_id
    where o.captain_id=p_captain and o.decision='eligible' and ride.status='completed';
  if n >= 10 then
    insert into public.captain_wallet_credits(captain_id,ride_id,campaign,amount_paise,status)
    select p_captain, o.ride_id, 'captain_signup_20261213', 10000, 'pending'
    from private.captain_launch_offer_rides o join public.rides ride on ride.id=o.ride_id
    where o.captain_id=p_captain and o.decision='eligible' and ride.status='completed'
    order by o.completed_at,o.ride_id offset 9 limit 1
    on conflict do nothing;
  else
    delete from public.captain_wallet_credits
    where captain_id=p_captain and campaign='captain_signup_20261213' and status='pending';
  end if;

  if exists(select 1 from private.captain_launch_offer_roster where captain_id=p_captain) or exists(select 1 from private.captain_offer_test_exceptions where captain_id=p_captain) then
    for r in
      select o.ride_id from private.captain_launch_offer_rides o
      join public.rides ride on ride.id=o.ride_id
      where o.captain_id=p_captain and o.decision='eligible' and ride.status='completed'
        and o.completed_at < '2026-12-15 00:00:00 Asia/Kolkata'::timestamptz
        and (o.completed_at >= '2026-12-14 00:00:00 Asia/Kolkata'::timestamptz or exists (select 1 from private.captain_offer_test_exceptions e where e.captain_id=p_captain and o.completed_at >= e.enabled_at))
      order by o.completed_at,o.ride_id
    loop
      exit when (select count(*) from public.captain_wallet_credits
                 where captain_id=p_captain and campaign like 'captain_launch_20261214:%'
                   and status <> 'rejected') >= 10;
      insert into public.captain_wallet_credits(captain_id,ride_id,campaign,amount_paise,status)
      values(p_captain,r.ride_id,'captain_launch_20261214:'||r.ride_id::text,1000,'pending')
      on conflict do nothing;
    end loop;
  end if;
end $$;

create or replace function private.captain_launch_offer_completed()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_tracking text; v_problem boolean;
begin
  if new.status <> 'completed' or old.status = 'completed' or new.captain_id is null
     or new.completed_at is null or not (exists (
       select 1 from public.user_app_roles a where a.user_id=new.captain_id
         and a.app_variant='captain'
         and a.registered_at >= '2026-12-13 00:00:00 Asia/Kolkata'::timestamptz
         and a.registered_at <= new.completed_at
     ) or exists (select 1 from private.captain_offer_test_exceptions e where e.captain_id=new.captain_id and new.completed_at >= e.enabled_at)) then return new; end if;
  select tracking_status into v_tracking from private.ride_gps_evidence_metrics(new.id);
  select exists(select 1 from public.captain_payment_issues i where i.ride_id=new.id)
      or exists(select 1 from public.customer_payment_issues i where i.ride_id=new.id)
      or exists(select 1 from public.captain_compensations c
                join public.captain_ride_verifications v on v.compensation_id=c.id
                where c.ride_id=new.id and v.status='REJECTED')
    into v_problem;
  insert into private.captain_launch_offer_rides(ride_id,captain_id,completed_at,decision,reason)
  values(new.id,new.captain_id,new.completed_at,
    case when v_problem or v_tracking is distinct from 'healthy' then 'pending' else 'eligible' end,
    case when v_problem then 'Ride issue or rejected verification'
         when v_tracking is distinct from 'healthy' then 'GPS evidence: '||coalesce(v_tracking,'unavailable')
         else null end)
  on conflict (ride_id) do nothing;
  perform private.captain_launch_offer_sync(new.captain_id);
  return new;
end $$;

create or replace function public.captain_offer_progress()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare uid uuid := auth.uid(); eligible boolean; slot_number integer; result jsonb;
begin
  if uid is null then raise exception 'Authentication required'; end if;
  select exists(select 1 from public.user_app_roles a where a.user_id=uid
    and a.app_variant='captain'
    and a.registered_at >= '2026-12-13 00:00:00 Asia/Kolkata'::timestamptz) or exists (select 1 from private.captain_offer_test_exceptions e where e.captain_id=uid)
    into eligible;
  select slot into slot_number from private.captain_launch_offer_roster where captain_id=uid;
  select jsonb_build_object(
    'signup_eligible',eligible,
    'signup_rides',(select least(count(*),10) from private.captain_launch_offer_rides o
      join public.rides r on r.id=o.ride_id
      where o.captain_id=uid and o.decision='eligible' and r.status='completed'),
    'signup_review_rides',(select count(*) from private.captain_launch_offer_rides o
      join public.rides r on r.id=o.ride_id
      where o.captain_id=uid and o.decision='pending' and r.status='completed'),
    'signup_status',(select case when c.status in ('pending','approved','requested') and not private.captain_offer_credit_eligible(c.id)
      then 'under_review' else c.status end from public.captain_wallet_credits c
      where c.captain_id=uid and c.campaign='captain_signup_20261213' limit 1),
    'launch_eligible',slot_number is not null or exists(select 1 from private.captain_offer_test_exceptions e where e.captain_id=uid),
    'launch_slot',slot_number,
    'launch_rides',(select count(*) from public.captain_wallet_credits c
      where c.captain_id=uid and c.campaign like 'captain_launch_20261214:%' and c.status <> 'rejected'
        and (c.status='paid' or private.captain_offer_credit_eligible(c.id))),
    'launch_pending_paise',(select coalesce(sum(c.amount_paise),0) from public.captain_wallet_credits c
      where c.captain_id=uid and c.campaign like 'captain_launch_20261214:%'
        and (c.status='pending' or (c.status='approved' and not private.captain_offer_credit_eligible(c.id)))),
    'launch_approved_paise',(select coalesce(sum(c.amount_paise),0) from public.captain_wallet_credits c
      where c.captain_id=uid and c.campaign like 'captain_launch_20261214:%' and c.status='approved'
        and private.captain_offer_credit_eligible(c.id)),
    'launch_requested_paise',(select coalesce(sum(c.amount_paise),0) from public.captain_wallet_credits c
      where c.captain_id=uid and c.campaign like 'captain_launch_20261214:%' and c.status='requested'),
    'launch_paid_paise',(select coalesce(sum(c.amount_paise),0) from public.captain_wallet_credits c
      where c.captain_id=uid and c.campaign like 'captain_launch_20261214:%' and c.status='paid'),
    'launch_review_rides',(select count(*) from private.captain_launch_offer_rides o
      join public.rides r on r.id=o.ride_id
      where o.captain_id=uid and o.decision='pending' and r.status='completed'
        and o.completed_at < '2026-12-15 00:00:00 Asia/Kolkata'::timestamptz
        and (o.completed_at >= '2026-12-14 00:00:00 Asia/Kolkata'::timestamptz or exists(select 1 from private.captain_offer_test_exceptions e where e.captain_id=uid and o.completed_at >= e.enabled_at)))
  ) into result;
  return result;
end $$;

-- The previously configured verified admin phone is the only extra test captain.
-- Abort the migration unless it identifies exactly one approved Captain account.
do $admin$
declare admin_id uuid; matches integer;
begin
  select count(*),min(u.id::text)::uuid into matches,admin_id
    from auth.users u join public.user_app_roles r on r.user_id=u.id and r.app_variant='captain'
    where u.phone_confirmed_at is not null and private.is_targeted_admin_exception(u.id,null)
      and exists(select 1 from public.captain_onboarding_applications a where a.user_id=u.id and a.status='approved');
  if matches <> 1 then raise exception 'Expected exactly one verified approved admin Captain'; end if;
  insert into private.captain_offer_test_exceptions(captain_id) values(admin_id) on conflict do nothing;
end $admin$;
