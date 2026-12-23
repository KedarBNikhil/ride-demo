-- The customer dashboard should count registered, phone-verified customers,
-- not unfinished phone signups, email operators, or Captain-only signups.
-- Auth data is intentionally kept behind an operator-checked predicate.
create or replace function public.dashboard_is_registered_customer(p_user_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select (public.is_settlement_operator() or auth.role() = 'service_role')
    and exists (
      select 1 from auth.users account
      join public.user_app_roles role on role.user_id = account.id and role.app_variant = 'customer'
      join public.profiles profile on profile.id = account.id
      where account.id = p_user_id
        and account.phone_confirmed_at is not null
        and account.phone is not null
        and profile.phone is not null
        and profile.deleted_at is null
    );
$$;
revoke all on function public.dashboard_is_registered_customer(uuid) from public, anon;
grant execute on function public.dashboard_is_registered_customer(uuid) to authenticated, service_role;

create or replace view public.dashboard_customer_rollups
with (security_invoker = true) as
select
  profile.id as customer_id, profile.phone, profile.full_name,
  profile.created_at as signed_up_at,
  count(rides.id)::integer as rides_requested,
  count(rides.id) filter (where rides.status = 'completed')::integer as rides_completed,
  count(rides.id) filter (where rides.status = 'cancelled')::integer as rides_cancelled,
  coalesce(sum(rides.final_fare) filter (where rides.status = 'completed'), 0)::numeric as total_spend,
  count(rides.id) filter (where rides.customer_charge_type = 'free' and rides.status = 'completed')::integer as free_rides_completed,
  max(rides.requested_at) as last_ride_at,
  (select count(*)::integer from public.customer_payment_issues issue where issue.customer_id = profile.id) as payment_issues_raised,
  (select count(*)::integer from public.captain_payment_issues issue where exists (
    select 1 from public.rides ride where ride.id = issue.ride_id and ride.customer_id = profile.id
  )) as captain_issues_against
from public.profiles profile
left join public.rides on rides.customer_id = profile.id
where not exists (select 1 from public.captain_profiles cp where cp.user_id = profile.id)
  and public.dashboard_is_registered_customer(profile.id)
group by profile.id;
