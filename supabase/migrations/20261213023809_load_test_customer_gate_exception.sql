-- A short-lived, explicit allowlist for production load-test Customers.
-- Entries are provisioned separately and expire; app users cannot modify them.
create table private.load_test_customer_gate_exceptions (
  customer_id uuid primary key references auth.users(id) on delete cascade,
  expires_at timestamptz not null
);
revoke all on private.load_test_customer_gate_exceptions from public, anon, authenticated;

create or replace function private.enforce_customer_launch_gate()
returns trigger language plpgsql security definer set search_path to '' as $function$
begin
  if coalesce((select customer_public_enabled from private.launch_gate_preview_settings where singleton), false)
     and not coalesce(private.verified_indian_phone_for_user(new.customer_id) = '+919030279703', false)
     and not exists (
       select 1 from private.load_test_customer_gate_exceptions e
       where e.customer_id = new.customer_id and e.expires_at > now()
     ) then
    raise exception 'Sawaari is launching soon' using errcode = 'P0001';
  end if;
  return new;
end;
$function$;
