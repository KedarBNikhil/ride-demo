-- The preview only affects the verified administrator, and is disabled until
-- the application updates are ready. This is not the public launch gate.
create table private.launch_gate_preview_settings (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false
);
insert into private.launch_gate_preview_settings (singleton, enabled) values (true, false);
revoke all on private.launch_gate_preview_settings from public, anon, authenticated;

create function public.launch_gate_preview() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    auth.uid() is not null
    and private.verified_indian_phone_for_user(auth.uid()) = '+919030279703'
    and (select enabled from private.launch_gate_preview_settings where singleton)
    and not exists (
      select 1 from public.rides r
      where (r.customer_id = auth.uid() or r.captain_id = auth.uid())
        and r.status not in ('completed', 'cancelled')
    )
    and not exists (
      select 1 from public.captain_availability a
      where a.captain_id = auth.uid() and a.is_online
    ), false);
$$;
revoke all on function public.launch_gate_preview() from public, anon;
grant execute on function public.launch_gate_preview() to authenticated;
