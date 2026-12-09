import { useEffect, useRef } from 'react';
import { Alert } from 'react-native';
import { getSupabaseClient } from '../lib/supabase';

export type TrainingVideo = 'onboarding' | 'go_online' | 'ride_earnings';
export async function getTrainingCompletion(): Promise<TrainingVideo[]> {
  const client = getSupabaseClient();
  const { data: { user }, error: authError } = await client.auth.getUser();
  if (authError || !user) throw authError ?? new Error('Authentication required');
  const { data, error } = await client.from('captain_training_completion').select('video_id').eq('captain_id', user.id);
  if (error) throw error;
  return (data ?? []).map(row => row.video_id as TrainingVideo);
}
export async function completeTraining(video: TrainingVideo) {
  const client = getSupabaseClient();
  const { data: { user }, error: authError } = await client.auth.getUser();
  if (authError || !user) throw authError ?? new Error('Authentication required');
  const { error } = await client.from('captain_training_completion').upsert({ captain_id: user.id, video_id: video }, { onConflict: 'captain_id,video_id', ignoreDuplicates: true });
  if (error) throw error;
}
export function useRecordTrainingCompletion(video: TrainingVideo, finished: boolean, message: string) {
  const saved = useRef(false); const saving = useRef(false);
  useEffect(() => {
    if (!finished || saved.current || saving.current) return;
    saving.current = true;
    void completeTraining(video).then(() => { saved.current = true; }).catch(() => { Alert.alert(message); }).finally(() => { saving.current = false; });
  }, [finished, message, video]);
  return async () => {
    if (saved.current || saving.current) return;
    saving.current = true;
    try { await completeTraining(video); saved.current = true; } catch { Alert.alert(message); } finally { saving.current = false; }
  };
}
