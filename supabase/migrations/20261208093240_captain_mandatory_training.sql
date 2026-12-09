-- One record per Captain and video, retained across sessions and devices.
create table public.captain_training_completion (
  captain_id uuid not null references auth.users(id) on delete cascade,
  video_id text not null check (video_id in ('onboarding', 'go_online', 'ride_earnings')),
  completed_at timestamptz not null default now(),
  primary key (captain_id, video_id)
);
alter table public.captain_training_completion enable row level security;
grant select, insert on public.captain_training_completion to authenticated;
create policy "Captains read their training" on public.captain_training_completion for select to authenticated using ((select auth.uid()) = captain_id);
create policy "Captains complete their training" on public.captain_training_completion for insert to authenticated with check ((select auth.uid()) = captain_id and public.is_production_user());

-- Apply to every availability write, including automatic ride lifecycle changes.
-- Coercing to offline rather than raising preserves completion/cancellation of an active ride.
create or replace function private.enforce_captain_training_availability()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.is_online and (select count(*) from public.captain_training_completion where captain_id = new.captain_id) < 3 then
    new.is_online := false;
  end if;
  return new;
end;
$$;
revoke all on function private.enforce_captain_training_availability() from public, anon, authenticated;
create trigger enforce_captain_training_availability before insert or update of is_online on public.captain_availability
for each row execute function private.enforce_captain_training_availability();

-- Existing active rides remain intact. Their availability is only restored after training.
update public.captain_availability a set is_online = false, updated_at = now()
where a.is_online and (select count(*) from public.captain_training_completion t where t.captain_id = a.captain_id) < 3;

-- Near-completion dispatch can offer a queued ride while availability is offline.
-- Skip such offers until all required training has been completed.
create or replace function private.enforce_captain_training_offer()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'offered' and (select count(*) from public.captain_training_completion where captain_id = new.captain_id) < 3 then
    return null;
  end if;
  return new;
end;
$$;
revoke all on function private.enforce_captain_training_offer() from public, anon, authenticated;
create trigger enforce_captain_training_offer before insert or update of status on public.ride_offers
for each row execute function private.enforce_captain_training_offer();
update public.ride_offers o set status = 'cancelled', responded_at = null
where o.status = 'offered' and (select count(*) from public.captain_training_completion t where t.captain_id = o.captain_id) < 3;
