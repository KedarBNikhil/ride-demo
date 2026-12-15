-- The new session re-registers its own device after login. Remove existing
-- device tokens at takeover so notifications do not go to a replaced phone.
create or replace function private.register_phone_session()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from auth.users u where u.id = new.user_id and u.phone is not null) then
    insert into private.current_phone_sessions (user_id, session_id, session_created_at)
    values (new.user_id, new.id, new.created_at)
    on conflict (user_id) do update
      set session_id = excluded.session_id, session_created_at = excluded.session_created_at
      where (excluded.session_created_at, excluded.session_id) >
            (private.current_phone_sessions.session_created_at, private.current_phone_sessions.session_id);
    if found then
      delete from public.push_device_tokens where user_id = new.user_id;
      delete from public.captain_fcm_device_tokens where user_id = new.user_id;
    end if;
  end if;
  return new;
end;
$$;
