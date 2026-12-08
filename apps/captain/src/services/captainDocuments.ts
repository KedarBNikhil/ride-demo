import { supabase } from '../lib/supabase';
import type { CaptainDocumentPair } from './captainOnboarding';

export type CaptainDocumentType = 'license' | 'rc' | 'aadhar';
export type CaptainManagedDocument = {
  id: string; document_type: CaptainDocumentType; verification_status: 'pending' | 'verified' | 'rejected' | 'reupload_required';
  change_request_status: 'none' | 'requested' | 'approved' | 'pending' | 'rejected'; review_note: string | null;
};
export type ReplacementFile = { uri: string; name: string };

const types: CaptainDocumentType[] = ['license', 'rc', 'aadhar'];
const contentType = (name: string) => name.toLowerCase().endsWith('.png') ? 'image/png' : name.toLowerCase().endsWith('.webp') ? 'image/webp' : 'image/jpeg';
const requireClient = () => { if (!supabase) throw new Error('SUPABASE_NOT_CONFIGURED'); return supabase; };

async function currentUserId() {
  const { data: { user }, error } = await requireClient().auth.getUser();
  if (error || !user) throw error ?? new Error('AUTHENTICATION_REQUIRED');
  return user.id;
}

export const captainDocumentsService = {
  async list() {
    const client = requireClient();
    const { data, error } = await client.from('captain_onboarding_documents')
      .select('id, document_type, verification_status, change_request_status, review_note')
      .order('document_type');
    if (error) throw error;
    const byType = new Map((data ?? []).map((document) => [document.document_type, document as CaptainManagedDocument]));
    return types.map((type) => byType.get(type)).filter((document): document is CaptainManagedDocument => Boolean(document));
  },
  async requestChange(documentId: string) {
    const { error } = await requireClient().rpc('captain_request_document_change', { p_document_id: documentId });
    if (error) throw error;
  },
  async submitReplacement(document: CaptainManagedDocument, files: CaptainDocumentPair) {
    const client = requireClient(); const userId = await currentUserId();
    const upload = async (side: 'front' | 'back', file: ReplacementFile) => {
      const response = await fetch(file.uri); const binary = await response.arrayBuffer();
      const rawExtension = file.name.split('.').pop()?.toLowerCase();
      const extension = rawExtension === 'png' || rawExtension === 'webp' || rawExtension === 'jpeg' ? rawExtension : 'jpg';
      const path = `${userId}/${document.document_type}-${side}-${Date.now()}-${Math.random().toString(36).slice(2)}.${extension}`;
      const { error } = await client.storage.from('captain-documents').upload(path, binary, { contentType: contentType(file.name), upsert: false });
      if (error) throw error;
      return path;
    };
    const front = await upload('front', files.front);
    const back = await upload('back', files.back);
    const { error } = await client.rpc('captain_submit_document_replacement_pair', { p_document_id: document.id, p_front_path: front, p_back_path: back });
    if (error) throw error;
  },
};
