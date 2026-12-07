-- Group campaigns reuse the existing redemption and settlement path. Eligibility
-- is evaluated at assignment time, not continuously after an offer is issued.
create function private.group_offer_candidates(p_filters jsonb)
returns table(customer_id uuid, phone text, full_name text, completed_rides bigint, last_ride_at timestamptz, signed_up_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare v_min integer; v_max integer; v_inactive integer; v_from date; v_to date; v_phones text[];
begin
  if jsonb_typeof(p_filters) <> 'object' or (p_filters - array['min_rides','max_rides','inactive_days','signup_from','signup_to','phones']) <> '{}'::jsonb then raise exception 'Invalid filters'; end if;
  v_min := nullif(p_filters->>'min_rides','')::integer; v_max := nullif(p_filters->>'max_rides','')::integer;
  v_inactive := nullif(p_filters->>'inactive_days','')::integer;
  v_from := nullif(p_filters->>'signup_from','')::date; v_to := nullif(p_filters->>'signup_to','')::date;
  if (v_min is not null and v_min < 0) or (v_max is not null and v_max < 0) or (v_min > v_max) or (v_inactive is not null and v_inactive < 1) or (v_from > v_to) then raise exception 'Invalid eligibility range'; end if;
  if p_filters ? 'phones' then
    if jsonb_typeof(p_filters->'phones') <> 'array' or jsonb_array_length(p_filters->'phones') not between 1 and 500 then raise exception 'Provide 1 to 500 mobile numbers'; end if;
    select array_agg(case when length(digits)=10 then '91'||digits else digits end) into v_phones from (select regexp_replace(value,'[^0-9]','','g') digits from jsonb_array_elements_text(p_filters->'phones')) x;
    if exists(select 1 from unnest(v_phones) n where n !~ '^91[6-9][0-9]{9}$') then raise exception 'Invalid Indian mobile number'; end if;
  end if;
  if v_min is null and v_max is null and v_inactive is null and v_from is null and v_to is null and v_phones is null then raise exception 'Choose at least one eligibility filter'; end if;
  return query
    select p.id, p.phone, p.full_name, coalesce(r.total,0), r.last_at, p.created_at
    from public.profiles p
    join auth.users u on u.id=p.id and u.phone_confirmed_at is not null and u.banned_until is null
    join public.user_app_roles ar on ar.user_id=p.id and ar.app_variant='customer'
    left join lateral (select count(*) total,max(coalesce(rd.completed_at,rd.requested_at)) last_at from public.rides rd where rd.customer_id=p.id and rd.status='completed') r on true
    where p.deleted_at is null and (not private.has_active_captain_for_verified_phone(p.id) or private.is_targeted_admin_exception(p.id,null))
      and (v_phones is null or (case when length(regexp_replace(coalesce(p.phone,''),'[^0-9]','','g'))=10 then '91'||regexp_replace(p.phone,'[^0-9]','','g') else regexp_replace(coalesce(p.phone,''),'[^0-9]','','g') end)=any(v_phones))
      and (v_min is null or r.total>=v_min) and (v_max is null or r.total<=v_max)
      and (v_inactive is null or (r.last_at is not null and r.last_at <= now()-make_interval(days=>v_inactive)))
      and (v_from is null or p.created_at >= (v_from::timestamp at time zone 'Asia/Kolkata'))
      and (v_to is null or p.created_at < ((v_to+1)::timestamp at time zone 'Asia/Kolkata'))
    order by p.id;
end $$;
revoke all on function private.group_offer_candidates(jsonb) from public, anon, authenticated;

create function public.operator_preview_group_offer(p_filters jsonb)
returns table(customer_id uuid, phone text, full_name text, completed_rides bigint, last_ride_at timestamptz, signed_up_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.is_settlement_operator() then raise exception 'Operator authorization required'; end if;
  return query select * from private.group_offer_candidates(p_filters) limit 501;
end $$;

create function public.operator_assign_group_offer(p_filters jsonb, p_customer_ids uuid[], p_name text, p_type text, p_percentage numeric, p_maximum_discount numeric, p_minimum_fare numeric, p_maximum_distance_meters integer, p_usage_limit integer, p_ends_at timestamptz)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_actual uuid[]; v_expected uuid[]; v_offer uuid;
begin
  if auth.uid() is null or not public.is_settlement_operator() then raise exception 'Operator authorization required'; end if;
  if coalesce(cardinality(p_customer_ids),0) not between 1 and 500 then raise exception 'Preview 1 to 500 customers'; end if;
  select array_agg(customer_id order by customer_id) into v_actual from private.group_offer_candidates(p_filters);
  select array_agg(id order by id) into v_expected from unnest(p_customer_ids) id;
  if v_actual is distinct from v_expected then raise exception 'Eligibility changed. Preview again before assigning.'; end if;
  if p_ends_at is not null and p_ends_at <= now() then raise exception 'End time must be in the future'; end if;
  insert into private.targeted_offers(name,discount_type,percentage,maximum_discount,minimum_fare,maximum_distance_meters,ends_at,active,created_by)
    values(trim(p_name),p_type,p_percentage,p_maximum_discount,coalesce(p_minimum_fare,0),p_maximum_distance_meters,p_ends_at,true,auth.uid()) returning id into v_offer;
  insert into private.targeted_offer_assignments(offer_id,customer_id,usage_limit) select v_offer,id,p_usage_limit from unnest(v_actual) id;
  return cardinality(v_actual);
end $$;
revoke all on function public.operator_preview_group_offer(jsonb), public.operator_assign_group_offer(jsonb,uuid[],text,text,numeric,numeric,numeric,integer,integer,timestamptz) from public,anon,authenticated;
grant execute on function public.operator_preview_group_offer(jsonb), public.operator_assign_group_offer(jsonb,uuid[],text,text,numeric,numeric,numeric,integer,integer,timestamptz) to authenticated;
