import { supabase } from '../lib/supabase';

export async function deleteCurrentAccount(appVariant: 'customer' | 'captain') {
  if (!supabase) throw new Error('SUPABASE_NOT_CONFIGURED');
  const { error } = await supabase.rpc('delete_current_account', { p_app_variant: appVariant });
  if (error) throw error;
  // The account and its server sessions are already deleted. Local sign-out
  // clears the device session even if the subsequent server request fails.
  await supabase.auth.signOut({ scope: 'local' });
}

export async function logoutCurrentDevice() {
  if (!supabase) throw new Error('SUPABASE_NOT_CONFIGURED');
  const { error } = await supabase.auth.signOut({ scope: 'local' });
  if (error) throw error;
}
