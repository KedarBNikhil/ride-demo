-- Use a finite timestamp that Supabase Auth can decode.
create or replace function public.delete_current_account(p_app_variant text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_user_id uuid := auth.uid(); v_phone text; v_phone_hash bytea;
begin
  if p_app_variant not in ('customer', 'captain') then raise exception 'Invalid app variant'; end if;
  if v_user_id is null then raise exception 'Authentication required'; end if;
  select public.normalize_indian_phone(u.phone) into v_phone from auth.users u
    where u.id = v_user_id and u.phone_confirmed_at is not null and u.banned_until is null;
  if v_phone is null then raise exception 'A verified phone session is required'; end if;
  if exists (select 1 from public.rides r where
    ((p_app_variant = 'customer' and r.customer_id = v_user_id) or (p_app_variant = 'captain' and r.captain_id = v_user_id))
    and r.status in ('requested', 'searching', 'accepted', 'arrived', 'in_progress')) then
    raise exception 'Complete or cancel your active ride before deleting this account';
  end if;
  v_phone_hash := extensions.digest(convert_to(v_phone, 'utf8'), 'sha256');
  insert into public.phone_registration_history (normalized_phone_hash, first_registered_at, last_registered_at, customer_registered, captain_registered)
  values (v_phone_hash, now(), now(), p_app_variant = 'customer', p_app_variant = 'captain')
  on conflict (normalized_phone_hash) do update set last_registered_at = excluded.last_registered_at,
    customer_registered = public.phone_registration_history.customer_registered or excluded.customer_registered,
    captain_registered = public.phone_registration_history.captain_registered or excluded.captain_registered;
  update public.captain_availability set is_online = false, updated_at = now() where captain_id = v_user_id;
  delete from public.user_app_roles where user_id = v_user_id;
  update public.pilot_identity_allowlist set auth_user_id = null, updated_at = now() where auth_user_id = v_user_id;
  update public.profiles set phone = null, full_name = null, deleted_at = now() where id = v_user_id and deleted_at is null;
  delete from auth.sessions where user_id = v_user_id;
  update auth.users set phone = null, phone_confirmed_at = null, banned_until = '9999-12-31 00:00:00+00'::timestamptz, raw_user_meta_data = '{}'::jsonb where id = v_user_id;
end;
$$;
