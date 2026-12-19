-- Restart the enrollment roster without deleting accounts or past credits.
lock table public.captain_onboarding_applications in share row exclusive mode;
lock table private.captain_launch_offer_roster in access exclusive mode;
create table private.captain_first_100_test_exclusions (
  captain_id uuid primary key references public.profiles(id)
);
alter table private.captain_first_100_test_exclusions enable row level security;
revoke all on private.captain_first_100_test_exclusions from public, anon, authenticated;

do $migration$
declare n integer;
begin
  select count(*) into n from private.captain_launch_offer_roster;
  if n <> 2 or (select count(*) from private.captain_launch_offer_roster r
    join public.captain_onboarding_applications a on a.id=r.application_id
    where a.full_name in ('Test Captain1','TestCaptain2') and a.status='approved') <> 2 then
    raise exception 'Roster changed; inspect before restarting the offer';
  end if;
  insert into private.captain_first_100_test_exclusions select captain_id from private.captain_launch_offer_roster;
  delete from private.captain_launch_offer_roster;
end $migration$;

alter table private.captain_launch_offer_roster drop constraint captain_launch_offer_roster_slot_check;
alter table private.captain_launch_offer_roster add constraint captain_launch_offer_roster_slot_check check (slot between 1 and 100);

create or replace function private.captain_launch_offer_assign_slot()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_slot integer;
begin
  if new.status <> 'approved' or (tg_op='UPDATE' and old.status='approved') then return new; end if;
  perform pg_catalog.pg_advisory_xact_lock(20261214,50);
  if exists(select 1 from private.captain_first_100_test_exclusions where captain_id=new.user_id)
     or exists(select 1 from private.captain_launch_offer_roster where captain_id=new.user_id) then return new; end if;
  select coalesce(max(slot),0)+1 into v_slot from private.captain_launch_offer_roster;
  if v_slot <= 100 then
    insert into private.captain_launch_offer_roster(captain_id,application_id,approval_time,slot)
      values(new.user_id,new.id,now(),v_slot);
  end if;
  return new;
end $$;

-- Preserve the existing offer review, payout and signup-bonus rules. Apply
-- the ride bonus only from the captain's new enrollment time onwards.
do $migration$
declare f text; old text; replacement text;
begin
  f := pg_get_functiondef('private.captain_launch_offer_sync(uuid)'::regprocedure);
  old := $old$if n >= 10 then$old$;
  replacement := $new$if n >= 10 and (exists (select 1 from public.user_app_roles a where a.user_id=p_captain and a.app_variant='captain' and a.registered_at >= '2026-12-13 00:00:00 Asia/Kolkata'::timestamptz) or exists (select 1 from private.captain_offer_test_exceptions e where e.captain_id=p_captain)) then$new$;
  if position(old in f)=0 then raise exception 'Unexpected signup eligibility definition'; end if;
  f := replace(f,old,replacement);
  old := $old$if exists(select 1 from private.captain_launch_offer_roster where captain_id=p_captain) or exists(select 1 from private.captain_offer_test_exceptions where captain_id=p_captain) then$old$;
  replacement := $new$if exists(select 1 from private.captain_launch_offer_roster where captain_id=p_captain) then$new$;
  if position(old in f)=0 then raise exception 'Unexpected sync eligibility definition'; end if;
  f := replace(f,old,replacement);
  old := $old$and o.completed_at < '2026-12-15 00:00:00 Asia/Kolkata'::timestamptz
        and (o.completed_at >= '2026-12-14 00:00:00 Asia/Kolkata'::timestamptz or exists (select 1 from private.captain_offer_test_exceptions e where e.captain_id=p_captain and o.completed_at >= e.enabled_at))$old$;
  replacement := $new$and o.completed_at >= (select approval_time from private.captain_launch_offer_roster where captain_id=p_captain)$new$;
  if position(old in f)=0 then raise exception 'Unexpected sync date definition'; end if;
  execute replace(f,old,replacement);

  f := pg_get_functiondef('private.captain_launch_offer_completed()'::regprocedure);
  old := $old$) or exists (select 1 from private.captain_offer_test_exceptions e where e.captain_id=new.captain_id and new.completed_at >= e.enabled_at)) then return new; end if;$old$;
  replacement := $new$) or exists (select 1 from private.captain_offer_test_exceptions e where e.captain_id=new.captain_id and new.completed_at >= e.enabled_at) or exists (select 1 from private.captain_launch_offer_roster r where r.captain_id=new.captain_id and new.completed_at >= r.approval_time)) then return new; end if;$new$;
  if position(old in f)=0 then raise exception 'Unexpected completed trigger definition'; end if;
  execute replace(f,old,replacement);

  f := pg_get_functiondef('public.captain_offer_progress()'::regprocedure);
  old := $old$'launch_eligible',slot_number is not null or exists(select 1 from private.captain_offer_test_exceptions e where e.captain_id=uid)$old$;
  if position(old in f)=0 then raise exception 'Unexpected progress eligibility definition'; end if;
  f := replace(f,old,$new$'launch_eligible',slot_number is not null$new$);
  old := $old$and o.completed_at < '2026-12-15 00:00:00 Asia/Kolkata'::timestamptz
        and (o.completed_at >= '2026-12-14 00:00:00 Asia/Kolkata'::timestamptz or exists(select 1 from private.captain_offer_test_exceptions e where e.captain_id=uid and o.completed_at >= e.enabled_at))$old$;
  replacement := $new$and o.completed_at >= (select approval_time from private.captain_launch_offer_roster where captain_id=uid)$new$;
  if position(old in f)=0 then raise exception 'Unexpected progress date definition'; end if;
  execute replace(f,old,replacement);
end $migration$;
