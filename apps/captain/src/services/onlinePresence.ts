import AsyncStorage from '@react-native-async-storage/async-storage';
import { Alert, Linking, Platform } from 'react-native';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { fetch as expoFetch } from 'expo/fetch';
import { supabase } from '../lib/supabase';
import { createAvailabilityQueue } from './availabilityQueue';
import { sendOnlinePresence } from './sendOnlinePresence';

export const ONLINE_PRESENCE_TASK = 'sawaari-captain-online-presence-v1';
const CONTEXT_KEY = 'sawaari.captain.onlinePresence.v1';
const DISCLOSURE_KEY = 'sawaari.captain.onlinePresence.disclosure.v1';
const INTERVAL_MS = 30_000;
const enqueueServiceChange = createAvailabilityQueue();
let permissionRequest: Promise<boolean> | null = null;

type Context = { id: string; userId: string };
async function readContext(): Promise<Context | null> {
  const value = await AsyncStorage.getItem(CONTEXT_KEY);
  try { return value ? JSON.parse(value) as Context : null; } catch { return null; }
}
async function stopIfCurrent(context: Context): Promise<void> {
  if ((await readContext())?.id !== context.id) return;
  await AsyncStorage.removeItem(CONTEXT_KEY);
  if (Platform.OS !== 'web' && await Location.hasStartedLocationUpdatesAsync(ONLINE_PRESENCE_TASK)) {
    await Location.stopLocationUpdatesAsync(ONLINE_PRESENCE_TASK);
  }
}

// Defined when index.js loads, including when Android starts a headless task.
TaskManager.defineTask<{ locations?: Location.LocationObject[] }>(ONLINE_PRESENCE_TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length || !supabase) return;
  const context = await readContext();
  if (!context) return;
  const position = data.locations[data.locations.length - 1];
  if (Date.now() - position.timestamp > 90_000 || !Number.isFinite(position.coords.latitude) || !Number.isFinite(position.coords.longitude)) return;
  const { data: { session }, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) return;
  if (!session || session.user.id !== context.userId) { await enqueueServiceChange(() => stopIfCurrent(context)); return; }
  let online: boolean;
  try {
    online = await sendOnlinePresence(process.env.EXPO_PUBLIC_SUPABASE_URL!, process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, session.access_token, {
      latitude: position.coords.latitude, longitude: position.coords.longitude, recordedAt: new Date(position.timestamp).toISOString(),
    }, expoFetch as typeof fetch);
  } catch (updateError) {
    if (updateError instanceof Error && /SESSION_REPLACED|AUTHENTICATION_REQUIRED/i.test(updateError.message)) await enqueueServiceChange(() => stopIfCurrent(context));
    return; // The next location update retries transient failures.
  }
  if (online === false) await enqueueServiceChange(() => stopIfCurrent(context));
});

async function permissionDisclosure(language: string): Promise<boolean> {
  const te = language.startsWith('te');
  return new Promise((resolve) => Alert.alert(
    te ? 'ఆన్‌లైన్‌లో లొకేషన్' : 'Location while online',
    te ? 'Sawaari Captain మీరు ఆన్‌లైన్‌లో ఉన్నప్పుడు సమీప రైడ్ అభ్యర్థనలను అందించడానికి మరియు యాక్టివ్ రైడ్‌లను ట్రాక్ చేయడానికి, యాప్ నేపథ్యంలో ఉన్నా మీ లొకేషన్‌ను సేకరిస్తుంది. మీరు ఆఫ్‌లైన్‌కు వెళ్లి రైడ్ ముగిసినప్పుడు ఇది ఆగుతుంది.' : 'Sawaari Captain collects location to find nearby ride requests while you are online and to track active rides, even when the app is in the background. This stops when you go offline and your ride has ended.',
    [{ text: te ? 'ఇప్పుడు వద్దు' : 'Not now', style: 'cancel', onPress: () => resolve(false) }, { text: te ? 'కొనసాగించు' : 'Continue', onPress: () => resolve(true) }],
    { cancelable: false },
  ));
}

export const onlinePresence = {
  ensurePermission(language: string): Promise<boolean> {
    if (permissionRequest) return permissionRequest;
    permissionRequest = (async () => {
    if (Platform.OS !== 'android') return true;
    const session = await supabase?.auth.getSession();
    const userId = session?.data.session?.user.id;
    if (!userId) return false;
    const disclosed = await AsyncStorage.getItem(DISCLOSURE_KEY);
    if (disclosed !== userId && !(await permissionDisclosure(language))) return false;
    const current = await Location.getBackgroundPermissionsAsync();
    const result = current.status === 'granted' ? current : await Location.requestBackgroundPermissionsAsync();
    if (result.status === 'granted') await AsyncStorage.setItem(DISCLOSURE_KEY, userId);
    if (result.status === 'granted') return true;
    if (!result.canAskAgain) Alert.alert(language.startsWith('te') ? 'లొకేషన్ అనుమతి అవసరం' : 'Location permission needed', language.startsWith('te') ? 'ఆన్‌లైన్‌లో రైడ్‌లు పొందడానికి సెట్టింగ్‌లలో లొకేషన్‌ను ఎల్లప్పుడూ అనుమతించండి.' : 'To receive rides while online, allow location all the time in Settings.', [{ text: 'OK' }, { text: language.startsWith('te') ? 'సెట్టింగ్‌లు' : 'Open Settings', onPress: () => { void Linking.openSettings(); } }]);
    return false;
    })().finally(() => { permissionRequest = null; });
    return permissionRequest;
  },
  start(): Promise<void> { return enqueueServiceChange(async () => {
    if (Platform.OS !== 'android') return;
    if (!supabase) throw new Error('ONLINE_PRESENCE_UNAVAILABLE');
    if ((await Location.getBackgroundPermissionsAsync()).status !== 'granted') throw new Error('ONLINE_PRESENCE_PERMISSION_REQUIRED');
    const { data: { session }, error } = await supabase.auth.getSession();
    if (error || !session) throw error ?? new Error('AUTHENTICATION_REQUIRED');
    if (await AsyncStorage.getItem(DISCLOSURE_KEY) !== session.user.id) throw new Error('ONLINE_PRESENCE_DISCLOSURE_REQUIRED');
    const { data: availability, error: availabilityError } = await supabase.from('captain_availability').select('is_online').eq('captain_id', session.user.id).maybeSingle();
    if (availabilityError) throw availabilityError;
    if (!availability?.is_online) throw new Error('ONLINE_PRESENCE_OFFLINE');
    // A new generation prevents an older background callback from stopping a
    // service that has since been started again for the same account.
    const context = { id: `${Date.now()}-${Math.random()}`, userId: session.user.id };
    await AsyncStorage.setItem(CONTEXT_KEY, JSON.stringify(context));
    try {
      if (!(await Location.hasStartedLocationUpdatesAsync(ONLINE_PRESENCE_TASK))) {
        await Location.startLocationUpdatesAsync(ONLINE_PRESENCE_TASK, {
          accuracy: Location.Accuracy.Balanced, timeInterval: INTERVAL_MS, distanceInterval: 0,
          pausesUpdatesAutomatically: false,
          ...(Platform.OS === 'android' ? { foregroundService: { notificationTitle: 'Sawaari Captain is online', notificationBody: 'Your location is used to find nearby ride requests.' } } : {}),
        });
      }
    } catch (error) { await stopIfCurrent(context); throw error; }
  }); },
  stop(): Promise<void> { return enqueueServiceChange(async () => {
    const context = await readContext();
    if (context) await stopIfCurrent(context);
    else if (Platform.OS !== 'web' && await Location.hasStartedLocationUpdatesAsync(ONLINE_PRESENCE_TASK)) await Location.stopLocationUpdatesAsync(ONLINE_PRESENCE_TASK);
  }); },
};
