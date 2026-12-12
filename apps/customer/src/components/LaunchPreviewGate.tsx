import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, AppState, StyleSheet, View } from 'react-native';
import { supabase } from '../lib/supabase';
import { LaunchWaitingScreen } from './LaunchWaitingScreen';

// The server independently decides access using the authenticated identity.
export function LaunchPreviewGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<'checking' | 'blocked' | 'open'>('checking');
  const generation = useRef(0);
  useEffect(() => {
    const client = supabase;
    if (!client) { setState('blocked'); return; }
    let mounted = true;
    const refresh = async () => {
      const request = ++generation.current;
      const { data, error } = await client.rpc('customer_launch_gate');
      if (!mounted || request !== generation.current) return;
      if (!error && typeof data === 'boolean') setState(data ? 'blocked' : 'open');
      else setState(current => current === 'checking' ? 'blocked' : current);
    };
    let authEventReceived = false;
    const { data: { subscription } } = client.auth.onAuthStateChange(() => {
      authEventReceived = true;
      generation.current++;
      setTimeout(() => { if (mounted) void refresh(); }, 0);
    });
    void client.auth.getSession().then(() => { if (mounted && !authEventReceived) void refresh(); }).catch(() => { if (mounted && !authEventReceived) void refresh(); });
    const appState = AppState.addEventListener('change', next => { if (next === 'active') void refresh(); });
    const timer = setInterval(() => { if (AppState.currentState === 'active') void refresh(); }, 60000);
    return () => { mounted = false; generation.current++; clearInterval(timer); appState.remove(); subscription.unsubscribe(); };
  }, []);

  if (state === 'checking') return <View style={styles.loading}><ActivityIndicator color="#fff" /></View>;
  if (state === 'open') return <>{children}</>;
  return <LaunchWaitingScreen />;
}
const styles = StyleSheet.create({
  loading: { flex: 1, backgroundColor: '#45C96B', alignItems: 'center', justifyContent: 'center' },
});
