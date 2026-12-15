import { supabase } from '../lib/supabase';

export type CurrentProfile = { name: string | null; phone: string | null };
export type CaptainVehicleType = 'bike' | 'auto';

export async function getCaptainVehicleType(): Promise<CaptainVehicleType | null> {
  if (!supabase) return null;
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) throw userError ?? new Error('AUTHENTICATION_REQUIRED');
  const { data, error } = await supabase.from('captain_profiles').select('vehicle_type').eq('user_id', user.id).maybeSingle();
  if (error) throw error;
  return data?.vehicle_type === 'bike' || data?.vehicle_type === 'auto' ? data.vehicle_type : null;
}

export async function getCurrentProfile(): Promise<CurrentProfile | null> {
  if (!supabase) return null;
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) throw userError ?? new Error('AUTHENTICATION_REQUIRED');
  const { data, error } = await supabase.from('profiles').select('full_name').eq('id', user.id).maybeSingle();
  if (error) throw error;
  return { name: data?.full_name?.trim() || null, phone: user.phone ?? null };
}
