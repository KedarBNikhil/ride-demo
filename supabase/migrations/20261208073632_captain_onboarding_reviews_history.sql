alter table public.captain_onboarding_documents add column if not exists document_reviewed_at timestamptz;

create or replace function private.reset_captain_document_review_date()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.storage_path is distinct from old.storage_path or new.back_storage_path is distinct from old.back_storage_path then
    new.document_reviewed_at := null;
  end if;
  return new;
end; $$;
drop trigger if exists reset_captain_document_review_date on public.captain_onboarding_documents;
create trigger reset_captain_document_review_date before update of storage_path, back_storage_path on public.captain_onboarding_documents for each row execute function private.reset_captain_document_review_date();

create or replace function public.operator_captain_document_approvals()
returns table (document_id uuid,captain_id uuid,captain_name text,captain_phone text,document_type text,verification_status text,change_request_status text,application_status text,entry_at timestamptz,reviewed_at timestamptz,review_note text,storage_path text,back_storage_path text)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_settlement_operator() then raise exception 'Operator authorization is required'; end if;
  return query select d.id,d.user_id,coalesce(p.full_name,a.full_name),p.phone,d.document_type,d.verification_status,d.change_request_status,a.status,
    coalesce(d.replacement_submitted_at,a.submitted_at,d.created_at),
    case when d.verification_status='verified' then coalesce(d.document_reviewed_at,d.verified_at) when d.verification_status='rejected' then d.document_reviewed_at when d.verification_status='reupload_required' and d.change_request_status='approved' and d.replacement_submitted_at is not null then d.document_reviewed_at else null end,
    d.review_note,d.storage_path,
    case when d.storage_path ~ '/[a-z_]+-[0-9]+[.](jpg|jpeg|png|webp)$' then null else d.back_storage_path end
  from public.captain_onboarding_documents d join public.captain_onboarding_applications a on a.id=d.application_id left join public.profiles p on p.id=d.user_id
  where a.status in ('submitted','approved','rejected')
  order by coalesce(d.replacement_submitted_at,a.submitted_at,d.created_at) desc;
end; $$;
revoke all on function public.operator_captain_document_approvals() from public, anon;
grant execute on function public.operator_captain_document_approvals() to authenticated;

create or replace function public.operator_review_onboarding_document(p_document_id uuid, p_approve boolean, p_note text default null)
returns public.captain_onboarding_documents language plpgsql security definer set search_path = '' as $$
declare d public.captain_onboarding_documents; a public.captain_onboarding_applications;
begin
  if not public.is_settlement_operator() then raise exception 'Operator authorization is required'; end if;
  select * into d from public.captain_onboarding_documents where id=p_document_id;
  if not found then raise exception 'Document not found'; end if;
  select * into a from public.captain_onboarding_applications where id=d.application_id for update;
  select * into d from public.captain_onboarding_documents where id=p_document_id and application_id=a.id for update;
  if a.status not in ('submitted','rejected') or d.verification_status <> 'pending' or d.change_request_status <> 'none' then raise exception 'Onboarding document is not awaiting review'; end if;
  if not p_approve and nullif(trim(coalesce(p_note,'')),'') is null then raise exception 'A rejection reason is required'; end if;
  update public.captain_onboarding_documents set verification_status=case when p_approve then 'verified' else 'rejected' end,
    verified_at=case when p_approve then now() else null end, document_reviewed_at=now(), review_note=nullif(left(trim(coalesce(p_note,'')),500),'')
    where id=d.id returning * into d;
  if not p_approve then
    update public.captain_onboarding_applications set status='rejected',reviewed_at=now(),review_note=nullif(left(trim(p_note),500),'') where id=a.id;
  elsif (select count(*) from public.captain_onboarding_documents x where x.application_id=a.id and x.document_type in ('license','rc','aadhar') and x.verification_status='verified')=3 then
    update public.captain_onboarding_applications set status='approved',reviewed_at=now(),review_note=null where id=a.id;
  end if;
  return d;
end; $$;
revoke all on function public.operator_review_onboarding_document(uuid,boolean,text) from public, anon;
grant execute on function public.operator_review_onboarding_document(uuid,boolean,text) to authenticated;

create or replace function public.operator_verify_captain_document(p_document_id uuid, p_approve boolean, p_note text default null)
returns public.captain_onboarding_documents language plpgsql security definer set search_path = '' as $$
declare d public.captain_onboarding_documents;
begin
  if not public.is_settlement_operator() then raise exception 'Operator authorization is required'; end if;
  select * into d from public.captain_onboarding_documents where id=p_document_id for update;
  if not found or d.verification_status <> 'pending' then raise exception 'Document is not awaiting verification'; end if;
  if d.change_request_status = 'none' then
    update public.captain_onboarding_documents set verification_status=case when p_approve then 'verified' else 'rejected' end,
      verified_at=case when p_approve then now() else null end, document_reviewed_at=now(), change_reviewed_at=now(), change_reviewed_by=auth.uid(),
      review_note=nullif(left(trim(coalesce(p_note,'')),500),'') where id=d.id returning * into d;
    return d;
  end if;
  if d.change_request_status <> 'pending' then raise exception 'Document is not awaiting verification'; end if;
  if not p_approve and nullif(trim(coalesce(p_note,'')),'') is null then raise exception 'A rejection reason is required'; end if;
  update public.captain_onboarding_documents set verification_status=case when p_approve then 'verified' else 'reupload_required' end,
    verified_at=case when p_approve then now() else null end, change_request_status=case when p_approve then 'none' else 'approved' end,
    change_reviewed_at=now(),document_reviewed_at=now(),change_reviewed_by=auth.uid(),review_note=nullif(left(trim(coalesce(p_note,'')),500),'') where id=d.id returning * into d;
  return d;
end; $$;

create or replace function private.operator_can_preview_captain_document(p_path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_settlement_operator() and exists (
    select 1 from public.captain_onboarding_documents d join public.captain_onboarding_applications a on a.id=d.application_id
    where a.status in ('submitted','approved','rejected') and (d.storage_path=p_path or (d.back_storage_path=p_path and d.storage_path !~ '/[a-z_]+-[0-9]+[.](jpg|jpeg|png|webp)$'))
  );
$$;
create table if not exists private.captain_document_submission_history (
  id uuid primary key default gen_random_uuid(), document_id uuid not null references public.captain_onboarding_documents(id) on delete cascade,
  application_id uuid not null references public.captain_onboarding_applications(id) on delete cascade,
  captain_id uuid not null, document_type text not null, verification_status text not null, entry_at timestamptz not null,
  reviewed_at timestamptz, review_note text, storage_path text not null, back_storage_path text, archived_at timestamptz not null default now()
);
alter table private.captain_document_submission_history enable row level security;
revoke all on private.captain_document_submission_history from public, anon, authenticated;
create index if not exists captain_document_history_document_idx on private.captain_document_submission_history(document_id, archived_at desc);

create or replace function private.archive_captain_document_submission()
returns trigger language plpgsql security definer set search_path = '' as $$
declare a public.captain_onboarding_applications;
begin
  if new.storage_path is not distinct from old.storage_path and new.back_storage_path is not distinct from old.back_storage_path then return new; end if;
  select * into a from public.captain_onboarding_applications where id=old.application_id;
  if a.status in ('submitted','approved','rejected') then
    insert into private.captain_document_submission_history(document_id,application_id,captain_id,document_type,verification_status,entry_at,reviewed_at,review_note,storage_path,back_storage_path)
    values(old.id,old.application_id,old.user_id,old.document_type,
      case when old.verification_status='reupload_required' and old.verified_at is not null then 'verified' when old.verification_status='reupload_required' then 'rejected' else old.verification_status end,
      coalesce(old.replacement_submitted_at,a.submitted_at,old.created_at),coalesce(old.document_reviewed_at,old.verified_at),old.review_note,old.storage_path,
      case when old.storage_path ~ '/[a-z_]+-[0-9]+[.](jpg|jpeg|png|webp)$' then null else old.back_storage_path end);
  end if;
  return new;
end; $$;
revoke all on function private.archive_captain_document_submission() from public, anon, authenticated;
drop trigger if exists archive_captain_document_submission on public.captain_onboarding_documents;
create trigger archive_captain_document_submission before update of storage_path,back_storage_path on public.captain_onboarding_documents for each row execute function private.archive_captain_document_submission();

create or replace function public.operator_captain_document_submission_history()
returns table (history_id uuid,document_id uuid,captain_id uuid,document_type text,verification_status text,entry_at timestamptz,reviewed_at timestamptz,review_note text,storage_path text,back_storage_path text)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_settlement_operator() then raise exception 'Operator authorization is required'; end if;
  return query select h.id,h.document_id,h.captain_id,h.document_type,h.verification_status,h.entry_at,h.reviewed_at,h.review_note,h.storage_path,h.back_storage_path from private.captain_document_submission_history h order by h.archived_at desc;
end; $$;
revoke all on function public.operator_captain_document_submission_history() from public, anon;
grant execute on function public.operator_captain_document_submission_history() to authenticated;

create or replace function private.operator_can_preview_captain_document(p_path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_settlement_operator() and (
    exists (select 1 from public.captain_onboarding_documents d join public.captain_onboarding_applications a on a.id=d.application_id
      where a.status in ('submitted','approved','rejected') and (d.storage_path=p_path or (d.back_storage_path=p_path and d.storage_path !~ '/[a-z_]+-[0-9]+[.](jpg|jpeg|png|webp)$')))
    or exists (select 1 from private.captain_document_submission_history h where h.storage_path=p_path or h.back_storage_path=p_path)
  );
$$;
