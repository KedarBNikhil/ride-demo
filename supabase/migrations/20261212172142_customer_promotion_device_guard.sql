-- Device identity is an abuse signal, not an attestation. Store only a digest.
create table private.pilot_offer_device_accounts (
  device_hash bytea not null,
  customer_id uuid not null,
  first_seen_at timestamptz not null default now(),
  primary key (device_hash, customer_id)
);
revoke all on private.pilot_offer_device_accounts from public, anon, authenticated;

create or replace function private.set_pilot_offer_device(p_customer_id uuid, p_device_id text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_hash bytea;
begin
  if p_device_id is null or p_device_id !~ '^[0-9a-fA-F]{16}$' then
    perform set_config('sawaari.promo_device_hash', '', true);
    return;
  end if;
  v_hash := extensions.digest(convert_to(lower(p_device_id), 'utf8'), 'sha256');
  perform pg_advisory_xact_lock(hashtextextended('pilot-device:' || encode(v_hash, 'hex'), 0));
  insert into private.pilot_offer_device_accounts(device_hash, customer_id)
    values (v_hash, p_customer_id) on conflict do nothing;
  perform set_config('sawaari.promo_device_hash', encode(v_hash, 'hex'), true);
end $$;
revoke all on function private.set_pilot_offer_device(uuid,text) from public, anon, authenticated;

create or replace function private.pilot_first_ride_eligible(p_customer_id uuid, p_returning boolean)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.verified_indian_phone_for_user(p_customer_id) is not null
    and exists (select 1 from public.profiles p where p.id=p_customer_id and p.deleted_at is null)
    and (private.is_targeted_admin_exception(p_customer_id,null)
      or (not coalesce(p_returning,true) and exists (
        select 1 from public.user_app_roles ar where ar.user_id=p_customer_id
          and ar.app_variant='customer' and ar.registered_at >= '2026-12-14 00:00:00 Asia/Kolkata'::timestamptz)
        and nullif(current_setting('sawaari.promo_device_hash', true), '') is not null
        and not exists (
          select 1 from private.pilot_offer_device_accounts da
          join public.customer_promotion_entitlements e on e.customer_id = da.customer_id
          where encode(da.device_hash, 'hex') = current_setting('sawaari.promo_device_hash', true)
            and da.customer_id <> p_customer_id
            and e.policy_code = 'staging-pilot-first-radius-20261214'
            and e.state in ('reserved','completed')
        )));
$$;

create or replace function public.customer_promotion_status_for_device(p_device_id text)
returns table(promotion_enabled boolean, policy_code text, maximum_free_rides smallint, maximum_free_distance_meters integer, completed_free_rides integer, reserved_free_rides integer, remaining_free_rides integer)
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_pilot_user('customer');
  perform private.set_pilot_offer_device(auth.uid(), p_device_id);
  return query select * from public.customer_promotion_status();
end $$;
revoke all on function public.customer_promotion_status_for_device(text) from public, anon;
grant execute on function public.customer_promotion_status_for_device(text) to authenticated;

create or replace function public.consume_google_route_quote_for_device(
  p_quote_id uuid, p_customer_id uuid, p_ride_type text, p_pickup_address text,
  p_drop_address text, p_passenger_count smallint, p_assignment_id uuid, p_device_id text)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  perform private.set_pilot_offer_device(p_customer_id, p_device_id);
  if p_assignment_id is not null then
    return public.consume_google_route_quote_with_offer(p_quote_id,p_customer_id,p_ride_type,p_pickup_address,p_drop_address,p_passenger_count,p_assignment_id);
  end if;
  return public.consume_google_route_quote(p_quote_id,p_customer_id,p_ride_type,p_pickup_address,p_drop_address,p_passenger_count);
end $$;
revoke all on function public.consume_google_route_quote_for_device(uuid,uuid,text,text,text,smallint,uuid,text) from public, anon, authenticated;
grant execute on function public.consume_google_route_quote_for_device(uuid,uuid,text,text,text,smallint,uuid,text) to service_role;
