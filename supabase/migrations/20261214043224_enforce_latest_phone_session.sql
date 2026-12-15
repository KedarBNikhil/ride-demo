-- A session takeover is durable: signing out the newest session must never
-- make an earlier session current again. The record intentionally has no
-- foreign key to auth.sessions, since Supabase deletes sessions on sign-out.
create table private.current_phone_sessions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  session_id uuid not null,
  session_created_at timestamptz not null
);
revoke all on private.current_phone_sessions from public, anon, authenticated;

-- Seed existing accounts before installing the trigger. Existing users keep
-- their newest session, and all older sessions are rejected once enabled.
insert into private.current_phone_sessions (user_id, session_id, session_created_at)
select distinct on (s.user_id) s.user_id, s.id, s.created_at
from auth.sessions s join auth.users u on u.id = s.user_id
where u.phone is not null
order by s.user_id, s.created_at desc, s.id desc;

create function private.register_phone_session()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from auth.users u where u.id = new.user_id and u.phone is not null) then
    insert into private.current_phone_sessions (user_id, session_id, session_created_at)
    values (new.user_id, new.id, new.created_at)
    on conflict (user_id) do update
      set session_id = excluded.session_id, session_created_at = excluded.session_created_at
      where (excluded.session_created_at, excluded.session_id) >
            (private.current_phone_sessions.session_created_at, private.current_phone_sessions.session_id);
  end if;
  return new;
end;
$$;
revoke all on function private.register_phone_session() from public, anon, authenticated;

create trigger register_current_phone_session
after insert on auth.sessions for each row execute function private.register_phone_session();

-- Service-role callers must first validate the bearer token with Supabase
-- Auth, and then pass the verified user's ID and that token's session ID.
create function public.phone_session_is_current(p_user_id uuid, p_session_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from private.current_phone_sessions current_session
    join auth.sessions s on s.id = current_session.session_id and s.user_id = current_session.user_id
    where current_session.user_id = p_user_id and current_session.session_id = p_session_id
  );
$$;
revoke all on function public.phone_session_is_current(uuid, uuid) from public, anon, authenticated;
grant execute on function public.phone_session_is_current(uuid, uuid) to service_role;

create function public.current_phone_session_valid()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.phone_session_is_current(auth.uid(), nullif(auth.jwt()->>'session_id', '')::uuid);
$$;
revoke all on function public.current_phone_session_valid() from public, anon;
grant execute on function public.current_phone_session_valid() to authenticated;

-- Realtime and Storage do not use PostgREST's pre-request hook. Restrictive
-- policies ensure that a replaced session cannot continue reading live ride
-- events or accessing private documents with an unexpired token.
create function public.phone_session_allows_access()
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is null
    or not exists (select 1 from auth.users u where u.id = auth.uid() and u.phone is not null)
    or public.phone_session_is_current(auth.uid(), nullif(auth.jwt()->>'session_id', '')::uuid);
$$;
revoke all on function public.phone_session_allows_access() from public, anon;
grant execute on function public.phone_session_allows_access() to authenticated;

create policy current_phone_session on public.rides as restrictive to authenticated
  using ((select public.phone_session_allows_access())) with check ((select public.phone_session_allows_access()));
create policy current_phone_session on public.ride_offers as restrictive to authenticated
  using ((select public.phone_session_allows_access())) with check ((select public.phone_session_allows_access()));
create policy current_phone_session on public.ride_messages as restrictive to authenticated
  using ((select public.phone_session_allows_access())) with check ((select public.phone_session_allows_access()));
create policy current_phone_session on public.captain_availability as restrictive to authenticated
  using ((select public.phone_session_allows_access())) with check ((select public.phone_session_allows_access()));
create policy current_phone_session on storage.objects as restrictive to authenticated
  using ((select public.phone_session_allows_access())) with check ((select public.phone_session_allows_access()));

create function public.enforce_current_phone_session()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or current_setting('request.path', true) = '/rpc/current_phone_session_valid' then return; end if;
  if not exists (select 1 from auth.users u where u.id = auth.uid() and u.phone is not null) then return; end if;
  if not public.phone_session_is_current(auth.uid(), nullif(auth.jwt()->>'session_id', '')::uuid) then
    raise sqlstate '28000' using message = 'SESSION_REPLACED';
  end if;
end;
$$;
revoke all on function public.enforce_current_phone_session() from public, anon, authenticated;
grant execute on function public.enforce_current_phone_session() to authenticator, anon, authenticated, service_role;
alter role authenticator set pgrst.db_pre_request = 'public.enforce_current_phone_session';
notify pgrst, 'reload config';
