-- Send only the fields needed to construct a push, never document paths or notes.
create function private.enqueue_captain_review_notification()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_url text; v_secret text; v_record jsonb; v_old jsonb;
begin
  if tg_table_name = 'captain_onboarding_documents' then
    if new.verification_status is not distinct from old.verification_status then return new; end if;
    v_record := jsonb_build_object('user_id', new.user_id, 'document_type', new.document_type, 'verification_status', new.verification_status);
    v_old := jsonb_build_object('verification_status', old.verification_status);
  else
    if new.status is distinct from 'approved' or old.status is not distinct from 'approved' then return new; end if;
    v_record := jsonb_build_object('user_id', new.user_id, 'status', new.status);
    v_old := jsonb_build_object('status', old.status);
  end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'dispatch_webhook_secret';
  if v_url is null or v_secret is null then
    raise warning 'Captain review push skipped: notification configuration missing';
    return new;
  end if;
  perform net.http_post(url := v_url || '/functions/v1/send-ride-notification',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-dispatch-webhook-secret', v_secret),
    body := jsonb_build_object('table', tg_table_name, 'type', tg_op, 'record', v_record, 'old_record', v_old));
  return new;
end; $$;
revoke all on function private.enqueue_captain_review_notification() from public, anon, authenticated;

create trigger captain_document_review_push after update of verification_status on public.captain_onboarding_documents
for each row execute function private.enqueue_captain_review_notification();
create trigger captain_account_ready_push after update of status on public.captain_onboarding_applications
for each row execute function private.enqueue_captain_review_notification();
