create or replace function public.captain_submit_document_replacement_pair(p_document_id uuid, p_front_path text, p_back_path text)
returns public.captain_onboarding_documents language plpgsql security definer set search_path = '' as $$
declare d public.captain_onboarding_documents; prefix text;
begin
  perform public.require_pilot_user('captain');
  select * into d from public.captain_onboarding_documents where id=p_document_id and user_id=auth.uid() for update;
  if not found or d.change_request_status <> 'approved' or d.verification_status <> 'reupload_required' then raise exception 'Document replacement is not authorized'; end if;
  prefix := '^' || auth.uid()::text || '/' || d.document_type || '-';
  if p_front_path is null or p_back_path is null or p_front_path = p_back_path
    or p_front_path !~ (prefix || 'front-[0-9]+-[a-z0-9]+[.](jpg|jpeg|png|webp)$')
    or p_back_path !~ (prefix || 'back-[0-9]+-[a-z0-9]+[.](jpg|jpeg|png|webp)$')
    or not exists (select 1 from storage.objects where bucket_id='captain-documents' and name=p_front_path)
    or not exists (select 1 from storage.objects where bucket_id='captain-documents' and name=p_back_path)
  then raise exception 'Both replacement document images are required'; end if;
  update public.captain_onboarding_documents set storage_path=p_front_path, back_storage_path=p_back_path,
    verification_status='pending', change_request_status='pending', replacement_submitted_at=now(), verified_at=null, review_note=null
    where id=d.id returning * into d;
  return d;
end; $$;
revoke all on function public.captain_submit_document_replacement_pair(uuid,text,text) from public, anon;
grant execute on function public.captain_submit_document_replacement_pair(uuid,text,text) to authenticated;
