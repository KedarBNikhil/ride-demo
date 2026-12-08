-- Uploads are limited to a specific rejected onboarding document owned by the
-- authenticated user. The RPC below is the only way to change review state.
create policy "Captains can upload rejected onboarding replacements"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'captain-documents'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and (storage.foldername(name))[2] = 'onboarding-replacements'
  and exists (
    select 1 from public.captain_onboarding_documents d
    join public.captain_onboarding_applications a on a.id = d.application_id
    where d.id::text = (storage.foldername(name))[3]
      and d.user_id = (select auth.uid()) and a.user_id = d.user_id
      and a.status in ('submitted', 'rejected')
      and d.verification_status in ('rejected', 'reupload_required')
  )
);

create function public.captain_resubmit_onboarding_document(p_document_id uuid, p_front_path text, p_back_path text)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.captain_onboarding_documents; a public.captain_onboarding_applications; prefix text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into a from public.captain_onboarding_applications where user_id = auth.uid() for update;
  if not found or a.status not in ('submitted', 'rejected') then raise exception 'Application is not awaiting review'; end if;
  select * into d from public.captain_onboarding_documents where id = p_document_id and application_id = a.id and user_id = auth.uid() for update;
  if not found or d.verification_status not in ('rejected', 'reupload_required') then raise exception 'Document does not require replacement'; end if;
  prefix := auth.uid()::text || '/onboarding-replacements/' || d.id::text || '/';
  if p_front_path = p_back_path or left(p_front_path, length(prefix)) <> prefix or left(p_back_path, length(prefix)) <> prefix
    or not exists (select 1 from storage.objects where bucket_id = 'captain-documents' and name = p_front_path)
    or not exists (select 1 from storage.objects where bucket_id = 'captain-documents' and name = p_back_path)
  then raise exception 'Replacement files not found'; end if;
  update public.captain_onboarding_documents set storage_path = p_front_path, back_storage_path = p_back_path,
    verification_status = 'pending', verified_at = null, review_note = null, change_request_status = 'none', replacement_submitted_at = now()
    where id = d.id;
  if a.status = 'rejected' and not exists (select 1 from public.captain_onboarding_documents where application_id = a.id and verification_status in ('rejected', 'reupload_required')) then
    update public.captain_onboarding_applications set status = 'submitted', submitted_at = now(), reviewed_at = null, review_note = null where id = a.id;
  end if;
end; $$;
revoke all on function public.captain_resubmit_onboarding_document(uuid, text, text) from public, anon;
grant execute on function public.captain_resubmit_onboarding_document(uuid, text, text) to authenticated;
