-- Monthly activity in India time. A completed ride belongs to its completion month;
-- its full acceptance-to-completion duration is attributed to that day.
create or replace function public.captain_monthly_activity(p_month_start date)
returns table (online_minutes bigint, ride_minutes bigint, daily_ride_minutes jsonb, online_status_stale boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_start timestamptz;
  v_end timestamptz;
  v_now timestamptz := now();
begin
  perform public.require_pilot_user('captain');
  if p_month_start is null then raise exception 'Month is required'; end if;
  v_start := date_trunc('month', p_month_start::timestamp) at time zone 'Asia/Kolkata';
  v_end := (date_trunc('month', p_month_start::timestamp) + interval '1 month') at time zone 'Asia/Kolkata';
  return query
  with periods as (
    select greatest(s.started_at, v_start) as period_start, least(coalesce(s.ended_at, v_now), v_end, v_now) as period_end
    from public.captain_online_sessions s
    where s.captain_id = auth.uid() and s.started_at < v_end and coalesce(s.ended_at, v_now) > v_start
    union all
    -- Dispatch temporarily marks a captain offline while serving an accepted ride.
    select greatest(r.accepted_at, v_start), least(coalesce(r.completed_at, r.cancelled_at, v_now), v_end, v_now)
    from public.rides r
    where r.captain_id = auth.uid() and r.accepted_at is not null and r.accepted_at < v_end
      and coalesce(r.completed_at, r.cancelled_at, v_now) > v_start
      and r.status in ('accepted', 'arrived', 'in_progress', 'completed', 'cancelled')
  ), merged as (
    select range_agg(tstzrange(p.period_start, p.period_end, '[)')) as ranges from periods p where p.period_end > p.period_start
  ), online_total as (
    select floor(coalesce(sum(extract(epoch from upper(x.r) - lower(x.r))), 0) / 60)::bigint as minutes
    from merged m cross join lateral unnest(m.ranges) as x(r)
  ), rides_by_day as (
    select (r.completed_at at time zone 'Asia/Kolkata')::date as day,
      sum(extract(epoch from r.completed_at - r.accepted_at)) as seconds
    from public.rides r
    where r.captain_id = auth.uid() and r.status = 'completed' and r.completed_at >= v_start and r.completed_at < v_end
      and r.accepted_at is not null and r.completed_at >= r.accepted_at
    group by 1
  ), ride_total as (
    select floor(coalesce(sum(d.seconds), 0) / 60)::bigint as minutes,
      coalesce(jsonb_object_agg(d.day::text, floor(d.seconds / 60)::bigint), '{}'::jsonb) as days
    from rides_by_day d
  )
  select o.minutes, r.minutes, r.days,
    exists (select 1 from public.captain_online_sessions s join public.captain_availability a on a.captain_id=s.captain_id
      where s.captain_id=auth.uid() and s.ended_at is null and s.started_at < v_end and v_now > v_start
        and a.updated_at < v_now - interval '10 minutes')
  from online_total o cross join ride_total r;
end;
$$;
revoke all on function public.captain_monthly_activity(date) from public, anon;
grant execute on function public.captain_monthly_activity(date) to authenticated;
