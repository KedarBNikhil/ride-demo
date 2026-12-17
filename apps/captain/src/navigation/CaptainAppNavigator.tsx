import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useEffect, useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { ActivityIndicator, AppState, Pressable, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { DialogProvider } from '../components/ThemedDialog';
import { createAppI18n, type AppLanguage } from '../i18n/createI18n';
import { CaptainMainStack } from './CaptainMainStack';
import { CaptainOnboardingStack } from './CaptainOnboardingStack';
import type { CaptainAccountStatus, CaptainOnboardingRoute, CaptainProfile } from '../services/captainOnboarding';
import { captainOnboardingService } from '../services/captainOnboarding';
import { configurePushNotifications, registerPushNotifications } from '../services/pushNotifications';
import { rideDispatchService } from '../services/rideDispatch';
import { supabase } from '../lib/supabase';
import { watchSessionTakeover } from '../services/sessionTakeover';
import { activeRideGpsTracking } from '../services/activeRideGpsTracking';
import { onlinePresence } from '../services/onlinePresence';
import { incomingRideAlertService } from '../services/incomingRideAlert';
import { CaptainOfferOverlayPermissionGate } from '../components/CaptainOfferOverlayPermissionGate';
import { captainNavigationRef } from './captainNavigationRef';
import { setCaptainOverlayLanguage } from '../services/directCaptainRideOffers';

const Stack = createNativeStackNavigator();

export function CaptainAppNavigator() {
  useEffect(() => watchSessionTakeover(), []);
  const [language, setLanguage] = useState<AppLanguage>('en');
  const [hasLanguage, setHasLanguage] = useState<boolean | null>(null);
  const [i18n] = useState(() => createAppI18n('en'));
  const [captainOnline, setCaptainOnline] = useState(false);
  const [profile, setProfile] = useState<CaptainProfile>({ name: '', language: 'en', vehicleType: null, vehiclePlateNumber: '' });
  const [accountStatus, setAccountStatus] = useState<CaptainAccountStatus>('unauthenticated');
  const [onboardingRoute, setOnboardingRoute] = useState<CaptainOnboardingRoute>('signup');
  const [accountReady, setAccountReady] = useState(false);
  const [accountRestoreFailed, setAccountRestoreFailed] = useState(false);
  const [accountReloadRequest, setAccountReloadRequest] = useState(0);

  useEffect(() => { configurePushNotifications(); }, []);
  useEffect(() => {
    AsyncStorage.getItem('sawaari.captain.language').then((saved) => {
      if (saved === 'en' || saved === 'te') { setLanguage(saved); setCaptainOverlayLanguage(saved); void i18n.changeLanguage(saved); setHasLanguage(true); }
      else setHasLanguage(false);
    });
  }, [i18n]);
  useEffect(() => {
    if (!supabase) return;
    let mounted = true;
    const register = (hasSession: boolean) => { if (mounted && hasSession) void registerPushNotifications('captain').catch(() => undefined); };
    void supabase.auth.getSession().then(({ data: { session } }) => register(Boolean(session)));
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => register(Boolean(session)));
    return () => { mounted = false; subscription.unsubscribe(); };
  }, []);
  useEffect(() => {
    let mounted = true;
    let generation = 0;
    const resolve = async () => {
      const current = ++generation;
      setAccountRestoreFailed(false);
      try {
        const account = await captainOnboardingService.resolveAuthenticatedAccount();
        if (!mounted || current !== generation) return;
        setProfile(account.profile); setAccountStatus(account.status); setOnboardingRoute(account.onboardingRoute);
      } catch {
        // A valid persisted session can briefly fail profile restoration during
        // an OTA cold start or a transient network failure. Do not present that
        // Captain as logged out; only a missing session may enter sign-up.
        const { data: { session } } = supabase ? await supabase.auth.getSession() : { data: { session: null } };
        if (mounted && current === generation) {
          if (session) setAccountRestoreFailed(true);
          else { setAccountStatus('unauthenticated'); setOnboardingRoute('signup'); }
        }
      } finally { if (mounted && current === generation) setAccountReady(true); }
    };
    void resolve();
    if (!supabase) return () => { mounted = false; };
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      if (!session || event === 'SIGNED_OUT') { incomingRideAlertService.stop(); void activeRideGpsTracking.stop({ flush: false }).catch(() => undefined); void onlinePresence.stop().catch(() => undefined); }
      if (!session || event === 'SIGNED_OUT') { generation += 1; setCaptainOnline(false); setAccountRestoreFailed(false); setAccountStatus('unauthenticated'); setOnboardingRoute('signup'); setAccountReady(true); return; }
      // INITIAL_SESSION is covered by the initial resolve. Refreshing an
      // existing token does not change the Captain's account or navigation.
      if (event === 'INITIAL_SESSION' || event === 'TOKEN_REFRESHED') return;
      setAccountReady(false);
      const scheduled = ++generation;
      setTimeout(() => { if (mounted && scheduled === generation) void resolve(); }, 0);
    });
    return () => { mounted = false; generation += 1; subscription.unsubscribe(); };
  }, [accountReloadRequest]);
  useEffect(() => {
    if (accountStatus === 'approved') void rideDispatchService.getCaptainAvailability().then(setCaptainOnline).catch(() => setCaptainOnline(false));
  }, [accountStatus]);
  useEffect(() => {
    if (accountStatus !== 'submitted' && accountStatus !== 'rejected') return;
    let mounted = true;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      void captainOnboardingService.resolveAuthenticatedAccount().then((account) => {
        if (!mounted || account.status !== 'approved') return;
        setProfile(account.profile); setOnboardingRoute(account.onboardingRoute); setAccountStatus(account.status);
      }).catch(() => undefined);
    });
    return () => { mounted = false; subscription.remove(); };
  }, [accountStatus]);
  const chooseLanguage = async (next: AppLanguage) => { setLanguage(next); setCaptainOverlayLanguage(next); await i18n.changeLanguage(next); await AsyncStorage.setItem('sawaari.captain.language', next); setHasLanguage(true); };
  if (hasLanguage === null || !accountReady) return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator /></View>;
  if (accountRestoreFailed) return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 24 }}>
    <Text style={{ textAlign: 'center' }}>{i18n.t('login.restoreSessionError')}</Text>
    <Pressable accessibilityRole="button" onPress={() => { setAccountReady(false); setAccountReloadRequest((request) => request + 1); }}><Text style={{ fontWeight: '800' }}>{i18n.t('actions.retry')}</Text></Pressable>
  </View>;
  return <I18nextProvider i18n={i18n}><DialogProvider><GestureHandlerRootView style={{ flex: 1 }}><NavigationContainer ref={captainNavigationRef}>
    <Stack.Navigator key={accountStatus} screenOptions={{ headerShown: false }}>
      {accountStatus === 'approved'
        ? <Stack.Screen name="CaptainMain">{() => <CaptainOfferOverlayPermissionGate><CaptainMainStack online={captainOnline} onToggle={() => setCaptainOnline((online) => !online)} onAvailabilityRestored={setCaptainOnline} onLanguageChange={chooseLanguage} onTripComplete={() => setCaptainOnline(true)} onAccountDeleted={() => { setCaptainOnline(false); setAccountStatus('unauthenticated'); setOnboardingRoute('signup'); }} onLoggedOut={() => { setCaptainOnline(false); setAccountStatus('unauthenticated'); setOnboardingRoute('signup'); }} /></CaptainOfferOverlayPermissionGate>}</Stack.Screen>
        : <Stack.Screen name="CaptainOnboarding">{() => <CaptainOnboardingStack language={language} onLanguageChange={(next) => { void chooseLanguage(next); }} profile={profile} onProfileChange={setProfile} onExit={() => undefined} onboardingRoute={accountStatus === 'unauthenticated' ? 'signup' : onboardingRoute} onOtpVerified={async () => { setAccountReady(false); const account = await captainOnboardingService.resolveAuthenticatedAccount(); setProfile(account.profile); setAccountStatus(account.status); setOnboardingRoute(account.onboardingRoute); setAccountReady(true); }} onSubmitted={async () => { setOnboardingRoute('review'); setAccountStatus('submitted'); }} onApproved={async () => { const account = await captainOnboardingService.resolveAuthenticatedAccount(); setProfile(account.profile); setAccountStatus(account.status); setOnboardingRoute(account.onboardingRoute); }} />}</Stack.Screen>}
    </Stack.Navigator>
  </NavigationContainer></GestureHandlerRootView></DialogProvider></I18nextProvider>;
}
