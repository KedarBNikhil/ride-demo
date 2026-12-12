import { useCallback, useEffect, useRef, useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { ActivityIndicator, Animated, AppState, Easing, Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import * as Updates from 'expo-updates';

// Release notes are part of the *target* update's Expo manifest, not the running app.
type Notice = { en: string; te: string };
export function readNotice(manifest: unknown): Notice | null {
  const config = (manifest as { extra?: { expoClient?: { extra?: { otaNotice?: { en?: unknown; te?: unknown } } } } } | undefined)?.extra?.expoClient?.extra?.otaNotice;
  return typeof config?.en === 'string' && typeof config.te === 'string' && config.en.trim() && config.te.trim() ? { en: config.en, te: config.te } : null;
}

export function ImportantUpdatePrompt({ language, eligible, canRestart }: { language: 'en' | 'te'; eligible: boolean; canRestart: () => Promise<boolean> }) {
  const focused = useIsFocused();
  const { height: screenHeight } = useWindowDimensions();
  const sheetOffset = useRef(new Animated.Value(screenHeight)).current;
  const { availableUpdate, downloadedUpdate, isUpdatePending } = Updates.useUpdates();
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [snoozedId, setSnoozedId] = useState<string | null>(null);
  const guard = useRef({ eligible, focused, canRestart });
  guard.current = { eligible, focused, canRestart };
  const target = isUpdatePending ? downloadedUpdate : availableUpdate;
  const notice = readNotice(target?.manifest);
  const id = target?.updateId;
  const valid = Boolean(eligible && focused && AppState.currentState === 'active');
  useEffect(() => {
    if (!visible || !valid) { sheetOffset.stopAnimation(); sheetOffset.setValue(screenHeight); }
  }, [screenHeight, sheetOffset, valid, visible]);

  const check = useCallback(() => {
    if (Updates.isEnabled && AppState.currentState === 'active') void Updates.checkForUpdateAsync().catch(() => undefined);
  }, []);
  useEffect(() => {
    check();
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') check(); else setVisible(false); });
    const interval = setInterval(check, 5 * 60 * 1000);
    return () => { subscription.remove(); clearInterval(interval); };
  }, [check]);
  useEffect(() => {
    let live = true;
    if (!valid || !notice || !id || id === snoozedId) { setVisible(false); return; }
    void canRestart().then((safe) => { if (live && safe && guard.current.eligible && guard.current.focused && AppState.currentState === 'active') setVisible(true); }).catch(() => { if (live) setVisible(false); });
    return () => { live = false; };
  }, [valid, id, snoozedId, canRestart, notice?.en, notice?.te]);

  const later = () => { setSnoozedId(id ?? null); setVisible(false); setError(false); };
  const act = async () => {
    setBusy(true); setError(false);
    try {
      if (!guard.current.eligible || !guard.current.focused || AppState.currentState !== 'active' || !await guard.current.canRestart() || !guard.current.eligible || !guard.current.focused || AppState.currentState !== 'active') { setVisible(false); return; }
      if (isUpdatePending) await Updates.reloadAsync();
      else {
        const result = await Updates.fetchUpdateAsync();
        if (!result.isNew) throw new Error('Update download unavailable');
      }
    } catch { setError(true); } finally { setBusy(false); }
  };
  const te = language === 'te';
  return <Modal transparent visible={visible && valid} animationType="none" onRequestClose={later} onShow={() => {
    sheetOffset.setValue(screenHeight);
    Animated.timing(sheetOffset, { toValue: 0, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }}>
    <View style={styles.overlay}><Animated.View style={[styles.sheet, { transform: [{ translateY: sheetOffset }] }]} accessibilityViewIsModal>
      <Text style={styles.title}>{te ? 'ముఖ్యమైన అప్‌డేట్' : 'Important update'}</Text>
      <Text style={styles.heading}>{isUpdatePending ? (te ? 'అప్‌డేట్ కోసం యాప్‌ను రీస్టార్ట్ చేయండి' : 'Restart to complete the update') : (te ? 'కొత్త విషయాలు' : 'What’s new')}</Text>
      <Text style={styles.message}>{notice?.[language]}</Text>
      {error && <Text style={styles.error}>{te ? 'అప్‌డేట్ పూర్తి కాలేదు. మళ్లీ ప్రయత్నించండి.' : 'Could not complete the update. Please try again.'}</Text>}
      <Pressable disabled={busy} onPress={() => { void act(); }} accessibilityRole="button" style={styles.primary}>{busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>{isUpdatePending ? (te ? 'ఇప్పుడు రీస్టార్ట్ చేయండి' : 'Restart now') : (te ? 'ఇప్పుడు అప్‌డేట్ చేయండి' : 'Update now')}</Text>}</Pressable>
      <Pressable disabled={busy} onPress={later} accessibilityRole="button" style={styles.secondary}><Text style={styles.secondaryText}>{te ? 'తర్వాత గుర్తు చేయండి' : 'Remind me later'}</Text></Pressable>
    </Animated.View></View>
  </Modal>;
}
const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.5)' }, sheet: { backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, paddingBottom: 36, gap: 14 }, title: { color: '#17251d', fontSize: 23, fontWeight: '800' }, heading: { color: '#17251d', fontSize: 17, fontWeight: '700', marginTop: 6 }, message: { color: '#36443c', fontSize: 16, lineHeight: 24 }, error: { color: '#b42318', fontSize: 14 }, primary: { backgroundColor: '#167442', borderRadius: 14, minHeight: 52, alignItems: 'center', justifyContent: 'center', marginTop: 8 }, primaryText: { color: '#fff', fontWeight: '800', fontSize: 16 }, secondary: { borderColor: '#167442', borderWidth: 1, borderRadius: 14, minHeight: 52, alignItems: 'center', justifyContent: 'center' }, secondaryText: { color: '#167442', fontWeight: '800', fontSize: 16 },
});
