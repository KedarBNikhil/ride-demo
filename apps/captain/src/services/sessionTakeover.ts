import { Alert, AppState } from 'react-native';
import { supabase } from '../lib/supabase';
import { activeRideGpsTracking } from './activeRideGpsTracking';
import { incomingRideAlertService } from './incomingRideAlert';

// Polling only changes the visible UI. The server must reject replaced
// sessions independently, including while this device is offline.
export function watchSessionTakeover() {
  const client = supabase;
  if (!client) return () => undefined;
  let stopped = false;
  let checking = false;
  const check = async () => {
    if (stopped || checking || AppState.currentState !== 'active') return;
    checking = true;
    try {
      const { data: { session } } = await client.auth.getSession();
      if (!session || stopped) return;
      const { data, error } = await client.rpc('current_phone_session_valid');
      if (error || data !== false || stopped) return;
      const { data: { session: current } } = await client.auth.getSession();
      if (!current || current.access_token !== session.access_token || stopped) return;
      incomingRideAlertService.stop();
      await activeRideGpsTracking.stop({ flush: false }).catch(() => undefined);
      await client.auth.signOut({ scope: 'local' });
      Alert.alert('Signed out', 'You signed in on another device. Please sign in again.');
    } finally { checking = false; }
  };
  const timer = setInterval(() => { void check().catch(() => undefined); }, 5000);
  const subscription = AppState.addEventListener('change', state => { if (state === 'active') void check().catch(() => undefined); });
  void check().catch(() => undefined);
  return () => { stopped = true; clearInterval(timer); subscription.remove(); };
}
