-- One database-assigned number per profile, shared across its roles.
alter table public.profiles
  add column account_number bigint generated always as identity;

alter table public.profiles
  add constraint profiles_account_number_unique unique (account_number);

create function private.prevent_account_number_change()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.account_number is distinct from old.account_number then
    raise exception 'Account number cannot be changed';
  end if;
  return new;
end;
$$;

create trigger profiles_account_number_immutable
before update on public.profiles
for each row execute function private.prevent_account_number_change();
