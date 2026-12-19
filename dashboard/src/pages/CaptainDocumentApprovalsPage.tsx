import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, ErrorBlock, LoadingBlock, PageHeader, StatusBadge } from '@/components/ui';
import { DataTable } from '@/components/DataTable';
import { fetchCaptainDocumentApprovals, fetchCaptainDocumentSubmissionHistory, getCaptainDocumentPreviewUrl, reviewCaptainOnboardingDocument, verifyCaptainDocument } from '@/lib/api';
import { formatDateTime, titleize } from '@/lib/format';
import type { CaptainDocumentApprovalRow } from '@/lib/types';

export function CaptainDocumentApprovalsPage() {
  const queryClient = useQueryClient();
  const [busyDocument, setBusyDocument] = useState<string | null>(null);
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const queue = useQuery({ queryKey: ['captain-document-approvals'], queryFn: async () => { const [current, history] = await Promise.all([fetchCaptainDocumentApprovals(), fetchCaptainDocumentSubmissionHistory()]); return { current, history }; } });
  const captains = Object.values((queue.data?.current ?? []).reduce<Record<string, { name: string; phone: string | null; documents: CaptainDocumentApprovalRow[] }>>((groups, row) => { const group = groups[row.captain_id] ??= { name: row.captain_name ?? row.captain_id.slice(0, 8), phone: row.captain_phone, documents: [] }; group.documents.push(row); return groups; }, {}));
  for (const row of queue.data?.history ?? []) { const current = queue.data?.current.find((item) => item.captain_id === row.captain_id); const group = captains.find((item) => item.documents.some((doc) => doc.captain_id === row.captain_id)); if (group && current) group.documents.push({ ...row, captain_name: current.captain_name, captain_phone: current.captain_phone, application_status: current.application_status, change_request_status: 'none' }); }
  const latestSubmission = (captain: typeof captains[number]) => captain.documents.filter((doc) => !doc.history_id && doc.entry_at).map((doc) => doc.entry_at!).sort().at(-1) ?? null;
  const sections = [
    { title: 'Pending profiles', captains: captains.filter((captain) => captain.documents[0].application_status === 'submitted') },
    { title: 'Approved profiles', captains: captains.filter((captain) => captain.documents[0].application_status === 'approved') },
    { title: 'Rejected profiles', captains: captains.filter((captain) => !['submitted', 'approved'].includes(captain.documents[0].application_status)) },
  ];
  for (const section of sections) section.captains.sort((a, b) => {
    const first = latestSubmission(a); const second = latestSubmission(b);
    if (!first || !second) return first ? -1 : second ? 1 : a.name.localeCompare(b.name);
    return (sortOrder === 'newest' ? second.localeCompare(first) : first.localeCompare(second)) || a.name.localeCompare(b.name);
  });
  const review = useMutation({
    mutationFn: ({ row, approve, note }: { row: CaptainDocumentApprovalRow; approve: boolean; note: string }) =>
      row.change_request_status === 'pending' ? verifyCaptainDocument(row.document_id, approve, note) : reviewCaptainOnboardingDocument(row.document_id, approve, note),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['captain-document-approvals'] }); void queryClient.invalidateQueries({ queryKey: ['captain-document-changes'] }); },
    onSettled: () => setBusyDocument(null),
  });
  const decide = (row: CaptainDocumentApprovalRow, approve: boolean) => {
    const note = window.prompt(approve ? 'Approval note (optional)' : 'Reason for rejection (required)');
    if (note === null) return;
    if (!approve && !note.trim()) { setPreviewError('Please provide a reason for rejection.'); return; }
    setPreviewError(null); setBusyDocument(row.document_id); review.mutate({ row, approve, note });
  };
  const preview = async (row: CaptainDocumentApprovalRow, path: string) => {
    setBusyDocument(row.document_id); setPreviewError(null);
    try { setPreviewUrl(await getCaptainDocumentPreviewUrl(path)); }
    catch (error) { setPreviewError(error instanceof Error ? error.message : 'Unable to load document.'); }
    finally { setBusyDocument(null); }
  };
  return <div className="space-y-6">
    <PageHeader title="Captain Document Approvals" subtitle="Review initial documents and replacements. An onboarding application is approved after all three documents are verified." />
    <div className="flex justify-end"><button type="button" onClick={() => setSortOrder((order) => order === 'newest' ? 'oldest' : 'newest')} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700">Submission time: {sortOrder === 'newest' ? 'Newest first ↓' : 'Oldest first ↑'}</button></div>
    {queue.isLoading ? <LoadingBlock label="Loading documents…" /> : queue.error ? <ErrorBlock error={queue.error} /> : captains.length === 0 ? <Card><p className="p-4 text-sm text-slate-500">No submitted documents found.</p></Card> : sections.map((section) => <Card key={section.title}><div className="border-b border-slate-100 px-4 py-3"><h2 className="text-sm font-semibold text-slate-700">{section.title} ({section.captains.length})</h2></div>{section.captains.length === 0 ? <p className="p-4 text-sm text-slate-500">No profiles in this section.</p> : <div className="divide-y divide-slate-200">{section.captains.map((captain) => { const id = captain.documents[0].captain_id; const pending = captain.documents.filter((d) => !d.history_id && d.verification_status === 'pending').length; return <div key={id}><button className="flex w-full items-center justify-between gap-4 p-4 text-left hover:bg-slate-50" aria-expanded={!!expanded[id]} onClick={() => setExpanded((value) => ({ ...value, [id]: !value[id] }))}><span><span className="block font-semibold text-slate-800">{captain.name}</span><span className="text-xs text-slate-500">{captain.phone ?? '—'} · Latest submission: {latestSubmission(captain) ? formatDateTime(latestSubmission(captain)!) : '—'}</span></span><span className="text-sm text-slate-600">{pending ? `${pending} pending · ` : ''}{captain.documents.length} submissions {expanded[id] ? '▴' : '▾'}</span></button>{expanded[id] && <DataTable<CaptainDocumentApprovalRow>
      data={[...captain.documents].sort((a, b) => (b.entry_at ?? '').localeCompare(a.entry_at ?? ''))} emptyMessage="No submitted documents found."
      columns={[
        { header: 'Submission', accessorFn: (r) => r.history_id ? 'Previous' : 'Current' },
        { header: 'Document', accessorFn: (r) => r.document_type, cell: (c) => titleize(c.getValue<string>()) },
        { header: 'Status', accessorFn: (r) => r.verification_status, cell: (c) => <StatusBadge value={c.getValue<string>()} /> },
        { header: 'Entry date', accessorFn: (r) => r.entry_at, cell: (c) => c.getValue<string | null>() ? formatDateTime(c.getValue<string>()) : '—' },
        { header: 'Approved / rejected date', accessorFn: (r) => r.reviewed_at, cell: (c) => c.getValue<string | null>() ? formatDateTime(c.getValue<string>()) : '—' },
        { header: 'Note', accessorFn: (r) => r.review_note ?? '—', enableSorting: false },
        { header: '', id: 'actions', enableSorting: false, cell: (c) => {
          const row = c.row.original; const busy = busyDocument === row.document_id;
          const canReview = !row.history_id && row.verification_status === 'pending' && (row.change_request_status === 'pending' || (row.change_request_status === 'none' && ['submitted', 'rejected'].includes(row.application_status)));
          return <div className="flex flex-wrap justify-end gap-1.5">
            {row.storage_path && <button disabled={busy} onClick={() => { void preview(row, row.storage_path!); }} className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-semibold">{row.back_storage_path ? 'View front' : 'View'}</button>}
            {row.back_storage_path && <button disabled={busy} onClick={() => { void preview(row, row.back_storage_path!); }} className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-semibold">View back</button>}
            {canReview && <><button disabled={busy} onClick={() => decide(row, true)} className="rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white">Approve</button><button disabled={busy} onClick={() => decide(row, false)} className="rounded-md bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white">Reject</button></>}
          </div>;
        } },
      ]}
    />}</div>; })}</div>}</Card>)}
    {review.error || previewError ? <ErrorBlock error={review.error ?? new Error(previewError ?? '')} /> : null}
    {previewUrl && <div role="dialog" aria-modal="true" aria-label="Document preview" className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6" onClick={() => setPreviewUrl(null)}><div className="max-h-full max-w-4xl rounded-lg bg-white p-4" onClick={(e) => e.stopPropagation()}><div className="mb-3 flex items-center justify-between gap-4"><h2 className="font-semibold">Document preview</h2><button onClick={() => setPreviewUrl(null)} className="rounded border px-3 py-1">Close</button></div><img src={previewUrl} alt="Submitted document" className="max-h-[75vh] max-w-full object-contain" onError={() => { setPreviewUrl(null); setPreviewError('Unable to display the document image.'); }} /></div></div>}
  </div>;
}
