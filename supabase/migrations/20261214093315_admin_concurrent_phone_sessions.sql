-- The verified admin phone may keep multiple active sessions. All other
-- phone users continue to be restricted to their latest session.
create or replace function public.phone_session_is_current(p_user_id uuid, p_session_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth.sessions s
    where s.user_id = p_user_id and s.id = p_session_id
      and (
        private.is_targeted_admin_exception(p_user_id, null)
        or exists (
          select 1 from private.current_phone_sessions current_session
          where current_session.user_id = p_user_id and current_session.session_id = p_session_id
        )
      )
  );
$$;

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
    if found and not private.is_targeted_admin_exception(new.user_id, null) then
      delete from public.push_device_tokens where user_id = new.user_id;
      delete from public.captain_fcm_device_tokens where user_id = new.user_id;
    end if;
  end if;
  return new;
end;
$$;
