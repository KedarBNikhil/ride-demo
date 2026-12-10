import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import 'react-native-url-polyfill/auto';
import { AppState } from 'react-native';
import { getProductionConfigStatus } from '../config/productionConfig';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const publishableKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

export const productionConfigStatus = getProductionConfigStatus();
export const isSupabaseConfigured = productionConfigStatus.ok;

/**
 * App.tsx blocks normal navigation when this is false. Keeping the nullable
 * type avoids manufacturing a client from incomplete production credentials.
 */
export const supabase = isSupabaseConfigured ? createClient(url!, publishableKey!, {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
}) : null;

// Mobile JavaScript timers are suspended in the background. Restart refresh
// when the app becomes active so an old token is renewed before it is used.
if (supabase) {
  const auth = supabase.auth;
  const updateRefresh = (state: string) => {
    if (state === 'active') auth.startAutoRefresh();
    else auth.stopAutoRefresh();
  };
  updateRefresh(AppState.currentState);
  AppState.addEventListener('change', updateRefresh);
}

export function getSupabaseClient() {
  if (!supabase) throw new Error(`PRODUCTION_CONFIGURATION_${productionConfigStatus.ok ? 'INVALID' : productionConfigStatus.reason}`);
  return supabase;
}
