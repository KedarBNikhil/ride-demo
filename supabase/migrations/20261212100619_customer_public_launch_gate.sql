-- The public gate starts disabled. Operators enable it only after the client
-- update is available; disabling it is the manual launch switch.
alter table private.launch_gate_preview_settings add column customer_public_enabled boolean not null default false;

create function public.customer_launch_gate() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select customer_public_enabled from private.launch_gate_preview_settings where singleton), false)
    and not coalesce(private.verified_indian_phone_for_user(auth.uid()) = '+919030279703', false)
    and not exists (
      select 1 from public.rides r where r.customer_id = auth.uid()
        and r.status not in ('completed', 'cancelled')
    );
$$;
revoke all on function public.customer_launch_gate() from public;
grant execute on function public.customer_launch_gate() to anon, authenticated;

-- Apply to every new Customer ride, including old clients and service calls.
-- Existing rides can continue and the verified admin can still test.
create function private.enforce_customer_launch_gate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce((select customer_public_enabled from private.launch_gate_preview_settings where singleton), false)
     and not coalesce(private.verified_indian_phone_for_user(new.customer_id) = '+919030279703', false) then
    raise exception 'Sawaari is launching soon' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function private.enforce_customer_launch_gate() from public, anon, authenticated;
create trigger a_customer_launch_gate before insert on public.rides
for each row execute function private.enforce_customer_launch_gate();
