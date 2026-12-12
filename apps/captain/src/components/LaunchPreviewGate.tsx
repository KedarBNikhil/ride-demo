import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { supabase } from '../lib/supabase';
import { LaunchWaitingScreen } from './LaunchWaitingScreen';

// This preview is account-scoped on the server; it is not the public gate.
// This local filter avoids polling the preview endpoint for every other user;
// the database still verifies the caller independently.
const previewAccountId = 'b5067093-a50d-44d1-80b2-c0a16e783993';
export function LaunchPreviewGate({ children }: { children: ReactNode }) {
  const [showPreview, setShowPreview] = useState(false);
  const generation = useRef(0);
  useEffect(() => {
    const client = supabase;
    if (!client) return;
    let mounted = true;
    let signedIn = false;
    const refresh = async () => {
      const request = ++generation.current;
      if (!signedIn) { if (mounted) setShowPreview(false); return; }
      const { data, error } = await client.rpc('launch_gate_preview');
      if (mounted && request === generation.current && !error) setShowPreview(data === true);
    };
    let authEventReceived = false;
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      authEventReceived = true;
      signedIn = session?.user.id === previewAccountId;
      generation.current++;
      if (!signedIn) setShowPreview(false);
      else setTimeout(() => { if (mounted) void refresh(); }, 0);
    });
    void client.auth.getSession().then(({ data: { session } }) => {
      if (mounted && !authEventReceived) { signedIn = session?.user.id === previewAccountId; void refresh(); }
    });
    const appState = AppState.addEventListener('change', state => { if (state === 'active') void refresh(); });
    const timer = setInterval(() => { if (AppState.currentState === 'active') void refresh(); }, 15000);
    return () => { mounted = false; generation.current++; clearInterval(timer); appState.remove(); subscription.unsubscribe(); };
  }, []);
  return showPreview ? <LaunchWaitingScreen /> : <>{children}</>;
}
