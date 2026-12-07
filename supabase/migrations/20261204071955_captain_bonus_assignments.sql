-- Manual bonuses are independent of a particular ride, but use the existing
-- pending -> approved -> requested -> paid wallet lifecycle.
alter table public.captain_wallet_credits alter column ride_id drop not null;
create table private.captain_bonus_batches (
  id uuid primary key,
  created_by uuid not null references public.profiles(id),
  title text not null check (length(trim(title)) between 1 and 120),
  amount_paise integer not null check (amount_paise between 1 and 10000000),
  filters jsonb not null,
  recipient_ids uuid[] not null,
  created_at timestamptz not null default now()
);
alter table private.captain_bonus_batches enable row level security;
revoke all on private.captain_bonus_batches from public, anon, authenticated;
alter table public.captain_wallet_credits add column bonus_batch_id uuid references private.captain_bonus_batches(id);
create unique index captain_bonus_batch_recipient_unique on public.captain_wallet_credits(bonus_batch_id,captain_id) where bonus_batch_id is not null;

create function private.captain_bonus_candidates(p_filters jsonb)
returns table(captain_id uuid, phone text, full_name text, vehicle_type text, completed_rides bigint, today_km numeric, month_km numeric, joined_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
declare v_min integer; v_max integer; v_daily numeric; v_monthly numeric; v_from date; v_to date; v_vehicle text; v_phones text[]; v_today timestamptz; v_month timestamptz;
begin
  if p_filters is null or jsonb_typeof(p_filters)<>'object' or (p_filters - array['min_rides','max_rides','min_daily_km','min_monthly_km','signup_from','signup_to','vehicle_type','phones']) <> '{}'::jsonb then raise exception 'Invalid filters'; end if;
  v_min:=nullif(p_filters->>'min_rides','')::integer; v_max:=nullif(p_filters->>'max_rides','')::integer;
  v_daily:=nullif(p_filters->>'min_daily_km','')::numeric; v_monthly:=nullif(p_filters->>'min_monthly_km','')::numeric;
  v_from:=nullif(p_filters->>'signup_from','')::date; v_to:=nullif(p_filters->>'signup_to','')::date; v_vehicle:=nullif(p_filters->>'vehicle_type','');
  if v_min<0 or v_max<0 or v_min>v_max or v_daily<0 or v_monthly<0 or v_from>v_to or (v_vehicle is not null and v_vehicle not in ('bike','auto')) then raise exception 'Invalid eligibility range'; end if;
  if p_filters ? 'phones' then
    if jsonb_typeof(p_filters->'phones')<>'array' or jsonb_array_length(p_filters->'phones') not between 1 and 500 then raise exception 'Provide 1 to 500 mobile numbers'; end if;
    select array_agg(case when length(d)=10 then '91'||d else d end) into v_phones from (select regexp_replace(value,'[^0-9]','','g') d from jsonb_array_elements_text(p_filters->'phones')) x;
    if exists(select 1 from unnest(v_phones) n where n !~ '^91[6-9][0-9]{9}$') then raise exception 'Invalid Indian mobile number'; end if;
  end if;
  if v_min is null and v_max is null and v_daily is null and v_monthly is null and v_from is null and v_to is null and v_vehicle is null and v_phones is null then raise exception 'Choose at least one eligibility filter'; end if;
  v_today := date_trunc('day',now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
  v_month := date_trunc('month',now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
  return query select p.id,p.phone,p.full_name,cp.vehicle_type,coalesce(r.n,0),coalesce(r.today_distance,0),coalesce(r.month_distance,0),cp.created_at
  from public.captain_profiles cp join public.profiles p on p.id=cp.user_id and p.deleted_at is null
  join auth.users u on u.id=p.id and u.phone_confirmed_at is not null and u.banned_until is null
  cross join lateral (select count(*) n,
    sum(coalesce(rd.travelled_distance_km,rd.trip_distance_meters/1000.0,0)) filter(where coalesce(rd.completed_at,rd.requested_at)>=v_today) today_distance,
    sum(coalesce(rd.travelled_distance_km,rd.trip_distance_meters/1000.0,0)) filter(where coalesce(rd.completed_at,rd.requested_at)>=v_month) month_distance
    from public.rides rd where rd.captain_id=p.id and rd.status='completed') r
  where exists(select 1 from public.user_app_roles ar where ar.user_id=p.id and ar.app_variant='captain')
    and exists(select 1 from public.captain_onboarding_applications a where a.user_id=p.id and a.status='approved')
    and (v_vehicle is null or cp.vehicle_type=v_vehicle)
    and (v_from is null or cp.created_at >= (v_from::timestamp at time zone 'Asia/Kolkata'))
    and (v_to is null or cp.created_at < ((v_to+1)::timestamp at time zone 'Asia/Kolkata'))
    and (v_phones is null or (case when length(regexp_replace(coalesce(p.phone,''),'[^0-9]','','g'))=10 then '91'||regexp_replace(p.phone,'[^0-9]','','g') else regexp_replace(coalesce(p.phone,''),'[^0-9]','','g') end)=any(v_phones))
  and (v_min is null or r.n>=v_min) and (v_max is null or r.n<=v_max)
  and (v_daily is null or coalesce(r.today_distance,0)>=v_daily) and (v_monthly is null or coalesce(r.month_distance,0)>=v_monthly)
  order by p.id;
end $$;
revoke all on function private.captain_bonus_candidates(jsonb) from public,anon,authenticated;

create function public.operator_preview_captain_bonus(p_filters jsonb)
returns table(captain_id uuid, phone text, full_name text, vehicle_type text, completed_rides bigint, today_km numeric, month_km numeric, joined_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or not public.is_settlement_operator() then raise exception 'Operator authorization required'; end if;
  return query select * from private.captain_bonus_candidates(p_filters) limit 501;
end $$;

create function public.operator_assign_captain_bonus(p_request_id uuid, p_filters jsonb, p_captain_ids uuid[], p_title text, p_amount_paise integer)
returns integer language plpgsql security definer set search_path='' as $$
declare actual uuid[]; expected uuid[]; existing private.captain_bonus_batches;
begin
  if auth.uid() is null or not public.is_settlement_operator() then raise exception 'Operator authorization required'; end if;
  if p_request_id is null or coalesce(cardinality(p_captain_ids),0) not between 1 and 500 or length(trim(coalesce(p_title,''))) not between 1 and 120 or p_amount_paise not between 1 and 10000000 then raise exception 'Invalid bonus details'; end if;
  select array_agg(id order by id) into expected from unnest(p_captain_ids) id;
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text,0));
  select * into existing from private.captain_bonus_batches where id=p_request_id;
  if found then
    if existing.created_by<>auth.uid() or existing.filters<>p_filters or existing.recipient_ids<>expected or existing.title<>trim(p_title) or existing.amount_paise<>p_amount_paise then raise exception 'Request identifier already used'; end if;
    return cardinality(existing.recipient_ids);
  end if;
  select array_agg(captain_id order by captain_id) into actual from private.captain_bonus_candidates(p_filters);
  if actual is distinct from expected then raise exception 'Eligibility changed. Preview again before assigning.'; end if;
  insert into private.captain_bonus_batches(id,created_by,title,amount_paise,filters,recipient_ids) values(p_request_id,auth.uid(),trim(p_title),p_amount_paise,p_filters,expected);
  insert into public.captain_wallet_credits(captain_id,ride_id,campaign,amount_paise,bonus_batch_id) select id,null,trim(p_title),p_amount_paise,p_request_id from unnest(expected) id;
  return cardinality(expected);
end $$;
revoke all on function public.operator_preview_captain_bonus(jsonb),public.operator_assign_captain_bonus(uuid,jsonb,uuid[],text,integer) from public,anon,authenticated;
grant execute on function public.operator_preview_captain_bonus(jsonb),public.operator_assign_captain_bonus(uuid,jsonb,uuid[],text,integer) to authenticated;
