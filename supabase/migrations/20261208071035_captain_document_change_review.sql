alter table public.captain_onboarding_documents drop constraint captain_onboarding_documents_change_request_status_check;
alter table public.captain_onboarding_documents add constraint captain_onboarding_documents_change_request_status_check check (change_request_status in ('none','requested','approved','pending','rejected'));

create or replace function public.captain_submit_document_replacement(p_document_id uuid, p_storage_path text)
returns public.captain_onboarding_documents language plpgsql security definer set search_path = '' as $$
declare v_document public.captain_onboarding_documents;
begin
  perform public.require_pilot_user('captain');
  if p_storage_path !~ ('^' || auth.uid()::text || '/[a-z_]+-[0-9]+[.](jpg|jpeg|png|webp)$') then raise exception 'Invalid document storage path'; end if;
  select * into v_document from public.captain_onboarding_documents where id = p_document_id and user_id = auth.uid() for update;
  if not found or v_document.change_request_status <> 'approved' or v_document.verification_status <> 'reupload_required' then raise exception 'Document replacement is not authorized'; end if;
  update public.captain_onboarding_documents set storage_path = p_storage_path, verification_status = 'pending', change_request_status = 'pending', replacement_submitted_at = now(), verified_at = null, review_note = null where id = v_document.id returning * into v_document;
  return v_document;
end; $$;

create or replace function public.operator_verify_captain_document(p_document_id uuid, p_approve boolean, p_note text default null)
returns public.captain_onboarding_documents language plpgsql security definer set search_path = '' as $$
declare v_document public.captain_onboarding_documents;
begin
  if not public.is_settlement_operator() then raise exception 'Operator authorization is required'; end if;
  select * into v_document from public.captain_onboarding_documents where id = p_document_id for update;
  if not found or v_document.verification_status <> 'pending' then raise exception 'Document is not awaiting verification'; end if;
  update public.captain_onboarding_documents set verification_status = case when p_approve then 'verified' when v_document.change_request_status = 'pending' then 'reupload_required' else 'rejected' end,
    verified_at = case when p_approve then now() else null end, change_request_status = case when p_approve then 'none' else 'approved' end,
    change_reviewed_at = now(), change_reviewed_by = auth.uid(), review_note = nullif(left(trim(coalesce(p_note, '')), 500), '') where id = v_document.id returning * into v_document;
  return v_document;
end; $$;

create or replace function public.operator_captain_document_change_queue()
returns table (document_id uuid,captain_id uuid,captain_name text,captain_phone text,document_type text,verification_status text,change_request_status text,change_requested_at timestamptz,replacement_submitted_at timestamptz,review_note text,storage_path text)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_settlement_operator() then raise exception 'Operator authorization is required'; end if;
  return query select d.id,d.user_id,p.full_name,p.phone,d.document_type,d.verification_status,d.change_request_status,d.change_requested_at,d.replacement_submitted_at,d.review_note,d.storage_path
  from public.captain_onboarding_documents d left join public.profiles p on p.id=d.user_id
  where d.change_request_status = 'requested' or (d.change_request_status = 'pending' and d.verification_status = 'pending')
  order by coalesce(d.replacement_submitted_at,d.change_requested_at) asc;
end; $$;

create or replace function private.operator_can_preview_captain_document(p_path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_settlement_operator() and exists (
    select 1 from public.captain_onboarding_documents d
    where d.storage_path = p_path and (d.change_request_status = 'requested' or (d.change_request_status = 'pending' and d.verification_status = 'pending'))
  );
$$;
revoke all on function private.operator_can_preview_captain_document(text) from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.operator_can_preview_captain_document(text) to authenticated;
drop policy if exists "Settlement operators can read pending captain document changes" on storage.objects;
create policy "Settlement operators can read pending captain document changes" on storage.objects for select to authenticated
using (bucket_id = 'captain-documents' and private.operator_can_preview_captain_document(name));

update public.captain_onboarding_documents set change_request_status='pending', review_note=null
where change_request_status='approved' and verification_status='pending' and replacement_submitted_at is not null;
