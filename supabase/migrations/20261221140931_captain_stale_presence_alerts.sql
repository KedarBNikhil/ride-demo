-- Only a recent, explicitly online captain is eligible for a reminder. A
-- reminder is rate limited independently of location updates, and never
-- changes availability or fabricates a fresh location.
create table private.captain_stale_presence_alerts (
  captain_id uuid primary key references auth.users(id) on delete cascade,
  last_enqueued_at timestamptz not null
);
revoke all on private.captain_stale_presence_alerts from public, anon, authenticated;

create function private.enqueue_stale_captain_presence_alerts()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_url text; v_secret text; v_captain uuid; v_language text; v_count integer := 0;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'dispatch_webhook_secret';
  if v_url is null or v_secret is null then
    raise warning 'Stale captain location alerts skipped: notification configuration missing';
    return 0;
  end if;

  for v_captain, v_language in
    with claimed as (
      insert into private.captain_stale_presence_alerts as alerts (captain_id, last_enqueued_at)
      select a.captain_id, now() from public.captain_availability a
      where a.is_online and a.updated_at <= now() - interval '90 seconds'
        and a.updated_at > now() - interval '12 hours'
        and not exists (select 1 from public.rides r where r.captain_id = a.captain_id and r.status in ('accepted', 'arrived', 'in_progress'))
      on conflict (captain_id) do update set last_enqueued_at = excluded.last_enqueued_at
        where alerts.last_enqueued_at <= now() - interval '30 minutes'
      returning captain_id
    ) select claimed.captain_id, p.preferred_language from claimed left join public.profiles p on p.id = claimed.captain_id
  loop
    perform net.http_post(
      url := v_url || '/functions/v1/send-ride-notification',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-dispatch-webhook-secret', v_secret),
      body := jsonb_build_object('table', 'captain_stale_presence', 'type', 'ALERT', 'record', jsonb_build_object('user_id', v_captain, 'preferred_language', v_language))
    );
    v_count := v_count + 1;
  end loop;
  return v_count;
end; $$;
revoke all on function private.enqueue_stale_captain_presence_alerts() from public, anon, authenticated;

select cron.schedule('captain-stale-presence-alerts', '* * * * *', 'select private.enqueue_stale_captain_presence_alerts();');
