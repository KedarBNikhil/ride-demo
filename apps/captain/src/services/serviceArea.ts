import { supabase } from '../lib/supabase';

export async function isInsideServiceArea(coordinate: { latitude: number; longitude: number }): Promise<boolean> {
  if (!supabase) throw new Error('SERVICE_AREA_UNAVAILABLE');
  const { data, error } = await supabase.rpc('is_nandyal_service_location', { p_latitude: coordinate.latitude, p_longitude: coordinate.longitude });
  if (error || typeof data !== 'boolean') throw new Error('SERVICE_AREA_UNAVAILABLE');
  return data;
}
