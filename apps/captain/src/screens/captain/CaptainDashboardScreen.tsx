import { getTrainingCompletion } from '../../services/captainTraining';
import { indiaCalendarDate } from '../../utils/indiaDate';
import { isInsideServiceArea } from '../../services/serviceArea';
import * as Location from 'expo-location';
import { useAudioPlayer } from 'expo-audio';
import MapView from 'react-native-maps';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, AppState, Easing, LayoutAnimation, Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { supabase } from '../../lib/supabase';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import { LiveLocationMap, type LiveCoordinate } from '../../components/LiveLocationMap';
import { rideDispatchService, type CaptainActiveRide, type CaptainRideRequest, type DispatchRide } from '../../services/rideDispatch';
import { registerPushNotifications } from '../../services/pushNotifications';
import { onlinePresence } from '../../services/onlinePresence';
import { isUsablePresenceTimestamp } from '../../services/presenceLocationAge';
import { IncomingRideRequestSheet } from './IncomingRideRequestSheet';
import { colors, fontFamily, fontFamilyBold, fontFamilyExtraBold, fontFamilySemiBold, fontSize, layout, radii, shadows } from '../../theme';
import { captainEarningsService } from '../../services/captainEarnings';
import { formatFare } from '../../utils/format';
import { filterAndSortRideHistory, rideHistoryPeriodLabel, type RideHistoryFilter } from '../../utils/rideHistory';
import { RideHistoryFilterControl } from '../../components/RideHistoryFilter';
import { selectionHaptic } from '../../utils/haptics';
import { useBottomTabBarMetrics } from '../../utils/safeAreaLayout';
import { HOME_LOCATION_DELTA } from '../../utils/mapCamera';
import { DraggableMapSheet } from '../../components/DraggableMapSheet';
import { BookOpen, CarFront, Crosshair, Gift, House, IndianRupee, ReceiptText, Route, type LucideIcon, UserRound, Wallet } from 'lucide-react-native';
const analyticsStyles = StyleSheet.create({ metricTile: { alignSelf: 'flex-start', backgroundColor: colors.bg, borderColor: colors.border, borderRadius: radii.md, borderWidth: 1, flexBasis: 0, flexGrow: 1, flexShrink: 1, minHeight: 92, padding: 11 }, metricTileExpanded: { flexGrow: 0, flexShrink: 0 }, metricDetails: { marginTop: 8 }, analyticsRow: { alignItems: 'center', borderBottomColor: colors.border, borderBottomWidth: 1, flexDirection: 'row', gap: 10, minHeight: 40 }, lastRow: { borderBottomWidth: 0 }, analyticsLabel: { color: colors.textSecondary, flex: 1, fontFamily, fontSize: fontSize.sm }, analyticsValue: { color: colors.primaryDark, fontFamily: fontFamilyBold, fontSize: fontSize.sm, fontWeight: '900' } });
const trainingMessageStyle = { color: colors.textPrimary, fontFamily: fontFamilySemiBold, fontSize: fontSize.sm, lineHeight: 22, marginBottom: 6 };
function AnalyticsRow({ Icon, label, value, last }: { Icon: LucideIcon; label: string; value: string; last?: boolean }) { return <View style={[analyticsStyles.analyticsRow, last && analyticsStyles.lastRow]}><Icon color={colors.primaryDark} size={19} /><Text style={analyticsStyles.analyticsLabel}>{label}</Text><Text style={analyticsStyles.analyticsValue}>{value}</Text></View>; }
export function CaptainDashboardScreen({ completedRideId, onCreditHandled, online, timeoutNotice, onToggle, onSettings, onBookings, onEarnings, onRequest, request, onAccept, onReject, requestCycle, onResumeRide, onTraining }: { onTraining: () => void; completedRideId?: string; onCreditHandled?: () => void; online: boolean; timeoutNotice?: string | null; onToggle: () => void; onSettings: () => void; onBookings?: () => void; onEarnings?: () => void; onRequest: (request: CaptainRideRequest | null) => void; request: CaptainRideRequest | null; onAccept: () => Promise<void>; onReject: () => void; requestCycle: number; onResumeRide?: (ride: CaptainActiveRide) => void }) {
  const { t, i18n } = useTranslation(); const { bottomInset, tabBarHeight } = useBottomTabBarMetrics(); const mapRef = useRef<MapView>(null); const [location, setLocation] = useState<LiveCoordinate | null>(null); const [locationUnavailable, setLocationUnavailable] = useState(false); const [availabilitySaving, setAvailabilitySaving] = useState(false); const [availabilityError, setAvailabilityError] = useState(false); const [today, setToday] = useState({ earnings: 0, trips: 0, bonuses: 0 }); const [todayAnalytics, setTodayAnalytics] = useState<Awaited<ReturnType<typeof captainEarningsService.getDailyAnalytics>>>(null); const [expandedMetric, setExpandedMetric] = useState<'earnings' | 'trips' | null>(null);
  const focused = useIsFocused();
  const [outsideServiceArea, setOutsideServiceArea] = useState(false);
  const [backgroundUnavailable, setBackgroundUnavailable] = useState(false);
  const outsideTransition = useRef(false);
  const availabilitySequence = useRef(0);
  const latestLocation = useRef<LiveCoordinate | null>(null);
  const latestLocationAt = useRef(0);
  const goingOffline = useRef(false);
  const [trainingComplete, setTrainingComplete] = useState<boolean | null>(null);
  useFocusEffect(useCallback(() => { let active = true; void getTrainingCompletion().then(rows => { if (active) setTrainingComplete(rows.length === 3); }).catch(() => { if (active) setTrainingComplete(null); }); return () => { active = false; }; }, []));
  useEffect(() => { if (trainingComplete === false && online) onToggle(); }, [trainingComplete, online, onToggle]);
  const [walletOpen, setWalletOpen] = useState(false);
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const walletTarget = useRef<View>(null);
  const fareMotion = useRef(new Animated.Value(0)).current;
  const walletPulse = useRef(new Animated.Value(1)).current;
  const [creditAnimation, setCreditAnimation] = useState<{ amount: number; x: number; y: number } | null>(null);
  const [creditLanded, setCreditLanded] = useState(false);
  const seenRide = useRef<string | null>(null);
  const player = useAudioPlayer(require('../../../assets/sounds/wallet-credit.wav'));

  const [wallet, setWallet] = useState<Array<{ id: string; ride_id: string; amount_paise: number; status: string; created_at: string; review_note: string | null; kind: 'bonus' | 'free_ride' }>>([]);
  const [walletError, setWalletError] = useState('');
  const [walletBusy, setWalletBusy] = useState(false);
  const refreshWallet = useCallback(async () => {
    if (!supabase) { setWalletError('captain.walletUnavailable'); return; }
    const [bonus, rides] = await Promise.all([supabase.rpc('captain_wallet_snapshot'), supabase.rpc('captain_free_ride_wallet')]);
    if (bonus.error || rides.error) { setWalletError('captain.walletUnavailable'); return; }
    setWalletError(''); setWallet([...(bonus.data ?? []).map((row: any) => ({ ...row, kind: 'bonus' as const })), ...(rides.data ?? []).map((row: any) => ({ ...row, kind: 'free_ride' as const }))].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)));
  }, []);
  useFocusEffect(useCallback(() => { void refreshWallet(); const timer = setInterval(() => void refreshWallet(), 30000); return () => clearInterval(timer); }, [refreshWallet]));
  useEffect(() => rideDispatchService.subscribeToCaptainRides(() => { void refreshWallet(); }), [refreshWallet]);
  const requestCashout = async (id: string) => {
    if (!supabase || walletBusy) return;
    setWalletBusy(true); setWalletError('');
    const { error } = await supabase.rpc('captain_wallet_request_cashout', { p_credit_id: id });
    await refreshWallet(); if (error) setWalletError('captain.walletCashoutError');
    setWalletBusy(false);
  };
  const walletBalance = wallet.filter((item) => ['pending', 'approved'].includes(item.status)).reduce((sum, item) => sum + item.amount_paise, 0) / 100;
  useEffect(() => {
    if (!completedRideId || seenRide.current === completedRideId || creditAnimation) return;
    const amount = wallet.filter((item) => item.ride_id === completedRideId && ['pending', 'approved'].includes(item.status) && item.amount_paise > 0).reduce((sum, item) => sum + item.amount_paise, 0) / 100;
    if (!amount || !walletTarget.current) return;
    seenRide.current = completedRideId;
    walletTarget.current.measureInWindow((x, y, width, height) => {
      setCreditLanded(false);
      setCreditAnimation({ amount, x: x + width / 2 - screenWidth / 2, y: y + height / 2 - screenHeight * 0.30 });
    });
  }, [completedRideId, wallet, creditAnimation, screenWidth, screenHeight]);
  useEffect(() => {
    if (!creditAnimation) return;
    fareMotion.setValue(0); walletPulse.setValue(1);
    const animation = Animated.sequence([
      Animated.timing(fareMotion, { toValue: 0.18, duration: 486, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      Animated.delay(1080),
      Animated.timing(fareMotion, { toValue: 0.58, duration: 0, useNativeDriver: true }),
      Animated.timing(fareMotion, { toValue: 1, duration: 1080, easing: Easing.in(Easing.cubic), useNativeDriver: true }),
    ]);
    const landing = setTimeout(() => {
      setCreditLanded(true);
      try { player.play(); } catch { /* Wallet updates must not depend on audio. */ }
      Animated.sequence([Animated.timing(walletPulse, { toValue: 1.045, duration: 180, useNativeDriver: true }), Animated.timing(walletPulse, { toValue: 1, duration: 370, useNativeDriver: true })]).start();
    }, 2350);
    const done = setTimeout(() => { setCreditAnimation(null); onCreditHandled?.(); }, 4100);
    animation.start();
    return () => { clearTimeout(landing); clearTimeout(done); animation.stop(); };
  }, [creditAnimation, fareMotion, walletPulse, player]);

  const freshLocationRequest = useRef<Promise<Location.LocationObject> | null>(null);
  const requestFreshLocation = () => {
    if (!freshLocationRequest.current) freshLocationRequest.current = Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).finally(() => { freshLocationRequest.current = null; });
    return freshLocationRequest.current;
  };
  const publishAvailability = (position: Location.LocationObject) => {
    if (goingOffline.current) return;
    // Android can deliver a cached fix immediately after returning to the app.
    // Do not send it as fresh presence; the next location fix will update it.
    if (!isUsablePresenceTimestamp(position.timestamp)) {
      void requestFreshLocation().then((fresh) => {
        if (!goingOffline.current && isUsablePresenceTimestamp(fresh.timestamp)) publishAvailability(fresh);
      }).catch(() => setLocationUnavailable(true));
      return;
    }
    const coordinate = { latitude: position.coords.latitude, longitude: position.coords.longitude };
    latestLocation.current = coordinate;
    latestLocationAt.current = position.timestamp;
    setLocation(coordinate);
    setLocationUnavailable(false);
    const sequence = ++availabilitySequence.current;
    void isInsideServiceArea(coordinate).then(async (inside) => {
      if (sequence !== availabilitySequence.current || goingOffline.current) return;
      if (!inside) {
        setOutsideServiceArea(true);
        await rideDispatchService.setCaptainAvailability(false, coordinate);
        await onlinePresence.stop().catch(() => undefined);
        if (!outsideTransition.current) { outsideTransition.current = true; onToggle(); }
      } else {
        setOutsideServiceArea(false);
        const stillOnline = await rideDispatchService.refreshCaptainLocation(coordinate, position.timestamp);
        if (!stillOnline && sequence === availabilitySequence.current && !goingOffline.current) {
          void onlinePresence.stop().catch(() => undefined);
          onToggle();
          return;
        }
        if (sequence === availabilitySequence.current && !goingOffline.current) setAvailabilityError(false);
      }
    }).catch(() => { if (sequence === availabilitySequence.current && !goingOffline.current) setAvailabilityError(true); });
    return coordinate;
  };
  useEffect(() => {
    if (!online || !focused) return;
    let active = true;
    let subscription: Location.LocationSubscription | null = null;
    const start = async () => {
      try {
        const existing = await Location.getForegroundPermissionsAsync();
        const permission = existing.status === 'granted' ? existing : await Location.requestForegroundPermissionsAsync();
        if (!active || permission.status !== 'granted') throw new Error('LOCATION_PERMISSION_DENIED');
        const cached = await Location.getLastKnownPositionAsync({ maxAge: 60_000, requiredAccuracy: 500 });
        if (cached) publishAvailability(cached);
        subscription = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.Balanced, distanceInterval: 10, timeInterval: 10_000 },
          (next) => { if (active) publishAvailability(next); },
          () => { if (active && !location) setLocationUnavailable(true); },
        );
        void requestFreshLocation().then((next) => { if (active) publishAvailability(next); }).catch(() => { if (active && !cached) setLocationUnavailable(true); });
      } catch { if (active) setLocationUnavailable(true); }
    };
    void start();
    return () => { active = false; availabilitySequence.current += 1; subscription?.remove(); };
  }, [online, focused]);
  useEffect(() => { void registerPushNotifications('captain').catch(() => undefined); }, []);
  useEffect(() => {
    if (!online) return;
    let active = true;
    const start = () => { if (AppState.currentState === 'active') void Promise.all([rideDispatchService.getCaptainAvailability(), rideDispatchService.getCaptainActiveRide()]).then(async ([available, ride]) => { if (!active || !available || ride || AppState.currentState !== 'active') return; if (!(await onlinePresence.ensurePermission(i18n.language))) { if (active) setBackgroundUnavailable(true); return; } if (!active) return; await onlinePresence.start(); if (active) setBackgroundUnavailable(false); }).catch(() => { if (active) setBackgroundUnavailable(true); }); };
    start();
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') start(); });
    return () => { active = false; subscription.remove(); };
  }, [online]);
  const initialCameraSet = useRef(false);
  useEffect(() => {
    if (!location || initialCameraSet.current) return;
    initialCameraSet.current = true;
    mapRef.current?.animateToRegion({ ...location, latitudeDelta: HOME_LOCATION_DELTA, longitudeDelta: HOME_LOCATION_DELTA }, 350);
  }, [location]);
  const refreshToday = useCallback(() => { const date = indiaCalendarDate(); void Promise.all([captainEarningsService.getToday(date), captainEarningsService.getDailyAnalytics(date)]).then(([overview, analytics]) => { setToday({ earnings: overview.totalEarnings, trips: overview.tripCount, bonuses: overview.bonuses ?? 0 }); setTodayAnalytics(analytics); }).catch(() => undefined); }, []);
  useFocusEffect(useCallback(() => { refreshToday(); const timer = setInterval(refreshToday, 30000); return () => clearInterval(timer); }, [refreshToday]));
  useEffect(() => rideDispatchService.subscribeToCaptainRides(refreshToday), [refreshToday]);
  useEffect(() => { void rideDispatchService.getCaptainActiveRide().then((ride) => { if (ride) onResumeRide?.(ride); }).catch(() => undefined); }, [onResumeRide]);
  useEffect(() => { if (!online) return; return rideDispatchService.subscribeToCaptainOffers(onRequest); }, [online, onRequest, requestCycle]);
  useEffect(() => {
    if (!online || !focused) return;
    let active = true;
    const refreshAvailability = () => {
      const coordinate = latestLocation.current;
      if (!coordinate || goingOffline.current) return;
      if (!isUsablePresenceTimestamp(latestLocationAt.current)) {
        void requestFreshLocation().then((position) => { if (active) publishAvailability(position); }).catch(() => { if (active) setLocationUnavailable(true); });
        return;
      }
      const sequence = availabilitySequence.current;
      void rideDispatchService.refreshCaptainLocation(coordinate, latestLocationAt.current).then((stillOnline) => {
        if (sequence !== availabilitySequence.current || goingOffline.current) return;
        if (!stillOnline) { void onlinePresence.stop().catch(() => undefined); onToggle(); return; }
        setAvailabilityError(false);
      }).catch(() => {
        if (sequence === availabilitySequence.current && !goingOffline.current) setAvailabilityError(true);
      });
    };
    const timer = setInterval(refreshAvailability, 60_000);
    const appState = AppState.addEventListener('change', (state) => { if (state === 'active') void requestFreshLocation().then((position) => { if (active) publishAvailability(position); }).catch(() => { if (active) setLocationUnavailable(true); }); });
    return () => { active = false; clearInterval(timer); appState.remove(); };
  }, [online, focused]);
  const toggleAvailability = async () => {
    if (availabilitySaving) return;
    setAvailabilitySaving(true);
    setAvailabilityError(false);
    setOutsideServiceArea(false);
    try {
      if (online) {
        goingOffline.current = true;
        availabilitySequence.current += 1;
        await rideDispatchService.setCaptainAvailability(false);
        await onlinePresence.stop().catch(() => undefined);
      } else {
        const existing = await Location.getForegroundPermissionsAsync();
        const permission = existing.status === 'granted' ? existing : await Location.requestForegroundPermissionsAsync();
        if (permission.status !== 'granted') throw new Error('LOCATION_PERMISSION_DENIED');
        if (!(await onlinePresence.ensurePermission(i18n.language))) { setBackgroundUnavailable(true); return; }
        const cached = await Location.getLastKnownPositionAsync({ maxAge: 60_000, requiredAccuracy: 500 });
        const initial = cached ?? await requestFreshLocation();
        const coordinate = { latitude: initial.coords.latitude, longitude: initial.coords.longitude };
        latestLocation.current = coordinate;
        latestLocationAt.current = initial.timestamp;
        setLocation(coordinate);
        if (!(await isInsideServiceArea(coordinate))) { setOutsideServiceArea(true); return; }
        outsideTransition.current = false;
        goingOffline.current = false;
        await rideDispatchService.setCaptainAvailability(true, coordinate);
        if (!(await rideDispatchService.getCaptainAvailability())) { setOutsideServiceArea(true); return; }
        try { await onlinePresence.start(); } catch (error) { await rideDispatchService.setCaptainAvailability(false); throw error; }
        setBackgroundUnavailable(false);
      }
      onToggle();
    } catch {
      goingOffline.current = false;
      setAvailabilityError(true);
    } finally {
      setAvailabilitySaving(false);
    }
  };
  const showBookings = () => onBookings?.();
  const showEarnings = () => onEarnings?.();
  const recenterOnLocation = () => { if (location) mapRef.current?.animateToRegion({ ...location, latitudeDelta: HOME_LOCATION_DELTA, longitudeDelta: HOME_LOCATION_DELTA }, 350); };
  const toggleMetric = (metric: 'earnings' | 'trips') => { selectionHaptic(); LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut); setExpandedMetric((current) => current === metric ? null : metric); };
  return <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
    <LiveLocationMap mapRef={mapRef} location={location} />
    <View style={styles.header}>
      <View style={[styles.badge, online ? styles.onlineBadge : styles.offlineBadge]}><Text style={styles.badgeText}>{online ? t('captain.onlineWaiting') : t('captain.offlineStatus')}</Text></View>
    </View>
    {!!timeoutNotice && <View style={[styles.locationNotice, shadows.card]}><Text style={styles.locationText}>{timeoutNotice}</Text></View>}
    <Pressable accessibilityRole="button" accessibilityLabel={t('home.recenter')} disabled={!location} onPress={() => { selectionHaptic(); recenterOnLocation(); }} style={[styles.recenterButton, shadows.card, !location && { opacity: 0.5 }]}><Crosshair color={colors.primary} size={25} /></Pressable>
    {outsideServiceArea && <View style={[styles.locationNotice, shadows.card]} accessibilityRole="alert"><Text style={styles.locationText}>{t('captain.serviceAreaUnavailable')}</Text></View>}
    {locationUnavailable && <View style={[styles.locationNotice, shadows.card]}><Text style={styles.locationText}>{t('home.locationUnavailable')}</Text></View>}
    {request ? <IncomingRideRequestSheet request={request} onAccept={onAccept} onReject={onReject} bottomOffset={tabBarHeight} /> : <DraggableMapSheet key={trainingComplete === false ? 'training' : 'regular'} bottom={tabBarHeight} collapsedHeight={trainingComplete === false ? 280 : 238} expandOnChange={expandedMetric} style={shadows.card} contentContainerStyle={[styles.sheetContent, { paddingBottom: 20 + bottomInset }]}>
        {trainingComplete === false ? <View><Text style={trainingMessageStyle}>{t('captain.trainingRequiredMessage')}</Text><Pressable accessibilityRole="button" onPress={onTraining} style={[styles.toggle, styles.toggleOffline]}><Text style={styles.toggleText}>{t('captain.trainingCompleteAction')}</Text></Pressable></View> : trainingComplete === null ? <Text style={styles.sheetHint}>{t('captain.trainingChecking')}</Text> : <Pressable accessibilityRole="switch" accessibilityState={{ checked: online, disabled: availabilitySaving }} disabled={availabilitySaving} onPress={() => { selectionHaptic(); void toggleAvailability(); }} style={[styles.toggle, online ? styles.toggleOnline : styles.toggleOffline, availabilitySaving && styles.toggleDisabled]}><View style={[styles.knob, online && styles.knobOnline]} /><Text style={styles.toggleText}>{t(availabilitySaving ? 'captain.updatingAvailability' : online ? 'captain.goOffline' : 'captain.goOnline')}</Text></Pressable>}
        {availabilityError && <Text accessibilityRole="alert" style={styles.availabilityError}>{t('captain.availabilityUpdateFailed')}</Text>}
        {backgroundUnavailable && <Text accessibilityRole="alert" style={styles.availabilityError}>{t('captain.backgroundAvailabilityUnavailable')}</Text>}
        <View key={expandedMetric ? 'expanded' : 'collapsed'} style={[styles.summaryRow, expandedMetric && { flexDirection: expandedMetric === 'trips' ? 'column-reverse' : 'column', flexWrap: 'nowrap' }]}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: expandedMetric === 'earnings' }} onPress={() => toggleMetric('earnings')} style={[analyticsStyles.metricTile, expandedMetric && { width: '100%', flexBasis: 'auto', flexGrow: 0, flexShrink: 0 }, expandedMetric === 'earnings' && analyticsStyles.metricTileExpanded]}><View style={cardValueStyles.row}><IndianRupee color={colors.primaryDark} size={19} strokeWidth={2.2} /><Text style={cardValueStyles.value} numberOfLines={1} adjustsFontSizeToFit>{formatFare(today.earnings)}</Text></View><Text style={styles.summaryLabel}>{t('captain.todayEarnings')}</Text>{expandedMetric === 'earnings' && <View style={analyticsStyles.metricDetails}><AnalyticsRow Icon={CarFront} label={t('captain.tripEarnings')} value={formatFare(todayAnalytics?.total_earnings ?? (today.earnings - today.bonuses))} /><AnalyticsRow Icon={Gift} label={t('captain.bonuses')} value={formatFare(today.bonuses)} /><AnalyticsRow Icon={IndianRupee} label={t('captain.totalToday')} value={formatFare(today.earnings)} /><AnalyticsRow Icon={ReceiptText} label={t('captain.lastRideEarning')} value={todayAnalytics?.last_ride_earnings == null ? '—' : formatFare(todayAnalytics.last_ride_earnings)} last /></View>}</Pressable>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: expandedMetric === 'trips' }} onPress={() => toggleMetric('trips')} style={[analyticsStyles.metricTile, expandedMetric && { width: '100%', flexBasis: 'auto', flexGrow: 0, flexShrink: 0 }, expandedMetric === 'trips' && analyticsStyles.metricTileExpanded]}><View style={cardValueStyles.row}><Route color={colors.primaryDark} size={19} strokeWidth={2.2} /><Text style={cardValueStyles.value} numberOfLines={1} adjustsFontSizeToFit>{today.trips}</Text></View><Text style={styles.summaryLabel}>{t('captain.todayTrips')}</Text>{expandedMetric === 'trips' && <View style={analyticsStyles.metricDetails}><AnalyticsRow Icon={CarFront} label={t('captain.todayTrips')} value={String(todayAnalytics?.completed_rides ?? today.trips)} /><AnalyticsRow Icon={Route} label={t('captain.kmsDriven')} value={`${Number(todayAnalytics?.ride_km ?? 0).toFixed(1)} km`} /><AnalyticsRow Icon={Route} label={t('captain.lastRideKm')} value={todayAnalytics?.last_ride_km == null ? '—' : `${Number(todayAnalytics.last_ride_km).toFixed(1)} km`} last /></View>}</Pressable>
          <Animated.View ref={walletTarget} collapsable={false} style={[analyticsStyles.metricTile, expandedMetric && { width: '100%', flexBasis: 'auto', flexGrow: 0, flexShrink: 0 }, { transform: [{ scale: walletPulse }] }]}><Pressable accessibilityRole="button" onPress={() => { setWalletOpen(true); void refreshWallet(); }}><View style={cardValueStyles.row}><Wallet color={colors.primaryDark} size={19} strokeWidth={2.2} /><Text style={cardValueStyles.value} numberOfLines={1} adjustsFontSizeToFit>{walletError ? '—' : formatFare(creditAnimation && !creditLanded ? Math.max(0, walletBalance - creditAnimation.amount) : walletBalance)}</Text></View><Text style={styles.summaryLabel}>{t('captain.wallet')}</Text></Pressable></Animated.View>
        </View>
        <Text style={styles.sheetHint}>{t('captain.homeSheetHint')}</Text>
    </DraggableMapSheet>}
    {creditAnimation && <Animated.View pointerEvents="none" style={[creditStyles.fare, { left: screenWidth / 2 - 74, top: screenHeight * 0.30, opacity: fareMotion.interpolate({ inputRange: [0, 0.1, 0.85, 1], outputRange: [0, 1, 1, 0] }), transform: [{ translateX: fareMotion.interpolate({ inputRange: [0, 0.58, 1], outputRange: [0, 0, creditAnimation.x] }) }, { translateY: fareMotion.interpolate({ inputRange: [0, 0.18, 0.58, 1], outputRange: [-30, 0, 0, creditAnimation.y] }) }, { scale: fareMotion.interpolate({ inputRange: [0, 0.18, 0.58, 1], outputRange: [0.8, 1.05, 1, 0.12] }) }] }]}><Text style={creditStyles.fareAmount}>+{formatFare(creditAnimation.amount)}</Text><Text style={creditStyles.fareLabel}>{t('captain.walletAnimationEarnings')}</Text></Animated.View>}
    {creditAnimation && creditLanded && <><Animated.Text pointerEvents="none" style={[creditStyles.spark, { left: screenWidth / 2 + creditAnimation.x - 48, top: screenHeight * 0.30 + creditAnimation.y - 35, opacity: walletPulse.interpolate({ inputRange: [1, 1.045], outputRange: [0, 1] }) }]}>✦</Animated.Text><Animated.Text pointerEvents="none" style={[creditStyles.spark, { left: screenWidth / 2 + creditAnimation.x + 28, top: screenHeight * 0.30 + creditAnimation.y - 38, opacity: walletPulse.interpolate({ inputRange: [1, 1.045], outputRange: [0, 1] }) }]}>✦</Animated.Text><View pointerEvents="none" style={creditStyles.notice}><Text style={creditStyles.noticeText}>{t('captain.walletAnimationAdded', { amount: formatFare(creditAnimation.amount) })}</Text></View></>}
    <Modal visible={walletOpen} animationType="slide" onRequestClose={() => setWalletOpen(false)}>
      <SafeAreaView style={styles.safe}><ScrollView contentContainerStyle={styles.bookings}>
        <Pressable accessibilityRole="button" onPress={() => setWalletOpen(false)}><Text style={styles.bookingAction}>‹ {t('captain.walletBack')}</Text></Pressable>
        <Text style={styles.bookingsTitle}>{t('captain.wallet')}</Text>
        <Text style={styles.bottomDetail}>{t('captain.walletApprovedOnly')}</Text>
        <Text style={styles.bottomDetail}>{t('captain.walletRidePaymentInfo')}</Text>
        <Text style={styles.bottomTitle}>{t('captain.walletBalance', { amount: formatFare(walletBalance) })}</Text>
        {!!walletError && <Text accessibilityRole="alert" style={styles.availabilityError}>{t(walletError)}</Text>}
        {wallet.length === 0 && !walletError ? <Text style={styles.bookingsEmpty}>{t('captain.walletEmpty')}</Text> : null}
        {wallet.map((item) => <View key={item.id} style={styles.booking}>
          <Text style={styles.summaryValue}>+{formatFare(item.amount_paise / 100)} · {t(item.kind === 'free_ride' ? 'captain.walletFreeRide' : 'captain.walletBonus')}</Text>
          <Text style={styles.bottomDetail}>{new Date(item.created_at).toLocaleDateString(i18n.resolvedLanguage === 'te' ? 'te-IN' : 'en-IN')} · {item.kind === 'free_ride' && item.status === 'approved' ? t('captain.walletRideApproved') : t(`captain.walletStatus.${item.status}`, { defaultValue: item.status })}</Text>
          {!!item.review_note && item.status === 'rejected' && <Text style={styles.bottomDetail}>{item.review_note}</Text>}
          {item.kind === 'bonus' && item.status === 'approved' && <Pressable accessibilityRole="button" disabled={walletBusy} onPress={() => void requestCashout(item.id)} style={styles.bookingDetailsButton}><Text style={styles.bookingDetailsButtonText}>{t(walletBusy ? 'captain.walletRequesting' : 'captain.walletCashout')}</Text></Pressable>}
        </View>)}
        <Text style={styles.bottomDetail}>{t('captain.walletManualPayout')}</Text>
      </ScrollView></SafeAreaView>
    </Modal>
    <View style={[styles.tabBar, { minHeight: tabBarHeight, paddingBottom: 11 + bottomInset }]}>
      <CaptainTab Icon={House} label={t('captain.tabHome')} active />
      <CaptainTab Icon={BookOpen} label={t('captain.tabBookings')} onPress={showBookings} />
      <CaptainTab Icon={IndianRupee} label={t('captain.tabEarnings')} onPress={showEarnings} />
      <CaptainTab Icon={UserRound} label={t('captain.tabProfile')} onPress={onSettings} />
    </View>
  </SafeAreaView>;
}
export function CaptainBookingsScreen({ onHome, onSettings, onEarnings, onResumeRide, onOpenRideDetails }: { onHome: () => void; onSettings: () => void; onEarnings: () => void; onResumeRide: (ride: CaptainActiveRide) => void; onOpenRideDetails: (rideId: string) => void }) {
  const { t, i18n } = useTranslation(); const { bottomInset, tabBarHeight } = useBottomTabBarMetrics(); const [rides, setRides] = useState<DispatchRide[]>([]); const [filter, setFilter] = useState<RideHistoryFilter>('all');
  useFocusEffect(React.useCallback(() => { void rideDispatchService.getCaptainRideHistory().then(setRides).catch(() => setRides([])); }, []));
  const resume = async () => { const current = await rideDispatchService.getCaptainActiveRide(); if (current) onResumeRide(current); };
  const filteredRides = filterAndSortRideHistory(rides, filter);
  return <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}><ScrollView contentContainerStyle={[styles.bookings, { paddingBottom: tabBarHeight + 24 }]}><Text style={styles.bookingsTitle}>{t('captain.bookingsTitle')}</Text><RideHistoryFilterControl value={filter} onChange={setFilter} />{filter !== 'all' && <Text style={styles.bookingsPeriod}>{t('history.showing')} {rideHistoryPeriodLabel(filter, new Date(), i18n.language)}</Text>}{filteredRides.length ? filteredRides.map((ride) => { const active = ['accepted', 'arrived', 'in_progress'].includes(ride.status); const completed = ride.status === 'completed'; return <Pressable key={ride.id} accessibilityRole="button" onPress={() => { if (active) void resume(); }} style={[styles.booking, shadows.card]}><Text style={styles.bookingStatus}>{t(`captain.status${ride.status}`)}</Text><Text style={styles.bookingRoute} numberOfLines={1}>{ride.pickup_address}</Text><Text style={styles.bookingArrow}>→</Text><Text style={styles.bookingRoute} numberOfLines={1}>{ride.drop_address}</Text>{active && <Text style={styles.bookingAction}>{t('captain.viewBooking')} ›</Text>}{completed && <Pressable accessibilityRole="button" onPress={() => onOpenRideDetails(ride.id)} style={styles.bookingDetailsButton}><Text style={styles.bookingDetailsButtonText}>{t('rides.rideDetails')}</Text></Pressable>}</Pressable>; }) : <Text style={styles.bookingsEmpty}>{filter === 'all' ? t('captain.bookingsEmpty') : t('history.empty')}</Text>}</ScrollView><View style={[styles.tabBar, { minHeight: tabBarHeight, paddingBottom: 11 + bottomInset }]}><CaptainTab Icon={House} label={t('captain.tabHome')} onPress={onHome} /><CaptainTab Icon={BookOpen} label={t('captain.tabBookings')} active /><CaptainTab Icon={IndianRupee} label={t('captain.tabEarnings')} onPress={onEarnings} /><CaptainTab Icon={UserRound} label={t('captain.tabProfile')} onPress={onSettings} /></View></SafeAreaView>;
}
function CaptainTab({ Icon, label, active, onPress }: { Icon: LucideIcon; label: string; active?: boolean; onPress?: () => void }) {
  const color = active ? colors.primary : colors.textMuted;
  return <Pressable disabled={!onPress} onPress={() => { if (onPress) { selectionHaptic(); onPress(); } }} accessibilityRole="button" accessibilityState={{ selected: active }} style={styles.tab}><Icon color={color} size={23} strokeWidth={active ? 2.5 : 2} /><Text style={[styles.tabLabel, active && styles.tabLabelActive]} numberOfLines={1}>{label}</Text></Pressable>;
}
const styles = StyleSheet.create({ safe: { backgroundColor: colors.bg, flex: 1 }, header: { padding: layout.screenHorizontalPadding }, badge: { alignSelf: 'flex-start', borderRadius: radii.pill, paddingHorizontal: 12, paddingVertical: 8 }, onlineBadge: { backgroundColor: colors.success }, offlineBadge: { backgroundColor: '#6B7280' }, badgeText: { color: colors.textOnPrimary, fontFamily: fontFamilySemiBold, fontSize: fontSize.sm, fontWeight: '800' }, locationNotice: { alignSelf: 'center', backgroundColor: colors.surface, borderRadius: radii.pill, marginTop: 6, paddingHorizontal: 16, paddingVertical: 10 }, locationText: { color: colors.textSecondary, fontFamily, fontSize: fontSize.sm }, sheet: { backgroundColor: colors.surface, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, left: 0, maxHeight: '70%', minHeight: 238, position: 'absolute', right: 0 }, handle: { alignSelf: 'center', backgroundColor: colors.border, borderRadius: 3, height: 5, marginTop: 10, width: 42 }, sheetContent: { flexGrow: 1, gap: layout.compactGap, padding: layout.screenHorizontalPadding }, bottomTitle: { color: colors.textPrimary, fontFamily: fontFamilyExtraBold, fontSize: fontSize.lg, fontWeight: '900' }, bottomDetail: { color: colors.textSecondary, fontFamily, fontSize: fontSize.sm }, toggle: { alignItems: 'center', borderRadius: radii.pill, flexDirection: 'row', gap: 10, justifyContent: 'center', marginTop: 4, minHeight: 56, paddingHorizontal: 18 }, toggleOnline: { backgroundColor: colors.primary }, toggleOffline: { backgroundColor: '#6B7280' }, toggleDisabled: { opacity: 0.65 }, knob: { backgroundColor: '#FFFFFF', borderRadius: 11, height: 22, width: 22 }, knobOnline: { backgroundColor: colors.surfaceMint }, toggleText: { color: colors.textOnPrimary, fontFamily: fontFamilyExtraBold, fontSize: fontSize.md, fontWeight: '900' }, availabilityError: { color: colors.accent, fontFamily, fontSize: fontSize.sm, fontWeight: '700', textAlign: 'center' }, summaryRow: { alignContent: 'flex-start', alignItems: 'flex-start', flexDirection: 'row', flexWrap: 'wrap', gap: layout.compactGap, marginTop: 2 }, summaryCard: { backgroundColor: colors.bg, borderColor: colors.border, borderRadius: radii.md, borderWidth: 1, flex: 1, padding: 11 }, summaryValue: { color: colors.primaryDark, fontFamily: fontFamilyExtraBold, fontSize: fontSize.md, fontWeight: '900' }, summaryLabel: { color: colors.textSecondary, fontFamily, fontSize: fontSize.xs, marginTop: 1 }, sheetHint: { color: colors.textMuted, fontFamily, fontSize: fontSize.xs, lineHeight: 18, marginTop: 0 }, bookings: { gap: 12, padding: layout.screenHorizontalPadding }, bookingsTitle: { color: colors.textPrimary, fontFamily: fontFamilyExtraBold, fontSize: fontSize['2xl'], fontWeight: '900' }, bookingsPeriod: { color: colors.primaryDark, fontFamily: fontFamilySemiBold, fontSize: fontSize.sm, fontWeight: '800', marginTop: -6 }, bookingsEmpty: { color: colors.textSecondary, fontFamily, fontSize: fontSize.md }, booking: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: radii.md, borderWidth: 1, gap: 5, padding: layout.cardPaddingVertical }, bookingStatus: { color: colors.primary, fontFamily: fontFamilyBold, fontSize: fontSize.sm, fontWeight: '900' }, bookingRoute: { color: colors.textPrimary, fontFamily: fontFamilySemiBold, fontSize: fontSize.sm, fontWeight: '800' }, bookingArrow: { color: colors.textMuted, fontSize: 18 }, bookingAction: { color: colors.primaryDark, fontFamily: fontFamilyBold, fontSize: fontSize.sm, fontWeight: '900', marginTop: 4 }, bookingDetailsButton: { alignItems: 'center', borderColor: colors.primary, borderRadius: radii.md, borderWidth: 1, marginTop: 6, minHeight: 44, justifyContent: 'center' }, bookingDetailsButtonText: { color: colors.primaryDark, fontFamily: fontFamilyBold, fontSize: fontSize.sm, fontWeight: '800' }, tabBar: { backgroundColor: colors.surface, borderColor: colors.border, borderTopWidth: 1, bottom: 0, elevation: 10, flexDirection: 'row', justifyContent: 'space-around', left: 0, paddingTop: 9, position: 'absolute', right: 0, zIndex: 10 }, tab: { alignItems: 'center', flex: 1, gap: 2, justifyContent: 'center', minWidth: 0 }, tabIcon: { color: colors.textMuted, fontSize: 23, lineHeight: 25 }, tabIconActive: { color: colors.primary }, tabLabel: { color: colors.textMuted, fontFamily, fontSize: 11 }, tabLabelActive: { color: colors.primaryDark, fontFamily: fontFamilySemiBold, fontWeight: '800' }, recenterButton: { alignItems: 'center', backgroundColor: colors.surface, borderColor: colors.border, borderRadius: radii.pill, borderWidth: 1, height: 50, justifyContent: 'center', position: 'absolute', right: 18, top: 76, width: 50, zIndex: 2 } });

const creditStyles = StyleSheet.create({ fare: { position: 'absolute', width: 148, alignItems: 'center', paddingVertical: 11, backgroundColor: '#E5F9E9', borderColor: '#B5E9C0', borderWidth: 1, borderRadius: 15, elevation: 12, zIndex: 50 }, fareAmount: { color: '#126A34', fontFamily: fontFamilyExtraBold, fontSize: 22, fontWeight: '900' }, fareLabel: { color: '#478657', fontFamily: fontFamilySemiBold, fontSize: 10, marginTop: 2 }, spark: { position: 'absolute', color: '#42BA65', fontSize: 19, zIndex: 51 }, notice: { position: 'absolute', bottom: 260, alignSelf: 'center', backgroundColor: '#E5F9E9', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, zIndex: 50 }, noticeText: { color: '#238B47', fontFamily: fontFamilySemiBold, fontSize: 11 } });

const cardValueStyles = StyleSheet.create({ row: { alignItems: 'center', flexDirection: 'row', gap: 5 }, value: { color: colors.textPrimary, flexShrink: 1, fontFamily: fontFamilyExtraBold, fontSize: fontSize.lg, fontWeight: '900' } });
