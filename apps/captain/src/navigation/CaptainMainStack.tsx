import { ImportantUpdatePrompt } from '../components/ImportantUpdatePrompt';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { BookOpen, House, IndianRupee, UserRound, type LucideIcon } from 'lucide-react-native';
import type { AppLanguage } from '../i18n/createI18n';
import { CaptainBookingsScreen, CaptainDashboardScreen } from '../screens/captain/CaptainDashboardScreen';
import { CaptainEarningsScreen } from '../screens/captain/CaptainEarningsScreen';
import { CaptainIncentivesScreen } from '../screens/captain/CaptainIncentivesScreen';
import { CaptainReferralScreen } from '../screens/captain/CaptainReferralScreen';
import { ToPickupScreen } from '../screens/captain/ToPickupScreen';
import { StartRideScreen } from '../screens/captain/StartRideScreen';
import { TripInProgressScreen } from '../screens/captain/TripInProgressScreen';
import { EndRideScreen } from '../screens/captain/EndRideScreen';
import { CaptainRideDetailsScreen } from '../screens/captain/CaptainRideDetailsScreen';
import { CaptainPaymentIssueSupportScreen } from '../screens/captain/CaptainPaymentIssueSupportScreen';
import { CaptainIssueDetailsScreen, CaptainIssueHistoryScreen } from '../screens/captain/CaptainIssueHistoryScreens';
import { YourDocumentsScreen } from '../screens/captain/YourDocumentsScreen';
import { EditPayoutDetailsScreen, EditPayoutFormScreen } from '../screens/captain/EditPayoutDetailsScreen';
import { RateCustomerScreen } from '../screens/captain/RateCustomerScreen';
import { CaptainRideChat } from '../components/CaptainRideChat';
import type { CaptainRideRequest, DispatchRide } from '../services/rideDispatch';
import { rideDispatchService } from '../services/rideDispatch';
import { dismissCaptainOfferNotification, subscribeToCaptainOfferNotificationResponses } from '../services/pushNotifications';
import { incomingRideAlertService } from '../services/incomingRideAlert';
import { subscribeToDirectCaptainOfferResponses } from '../services/directCaptainRideOffers';
import { SettingsScreen } from '../screens/SettingsScreen';
import { TrainingVideosScreen, OnboardingTrainingScreen } from '../screens/captain/TrainingVideosScreen';
import { GoOnlineTrainingScreen } from '../screens/captain/GoOnlineTrainingScreen';
import { RideEarningsTrainingScreen } from '../screens/captain/RideEarningsTrainingScreen';
import { AboutScreen } from '../screens/AboutScreen';
import { useDialog } from '../components/ThemedDialog';
import { useTranslation } from 'react-i18next';
import { colors, fontFamily, radii } from '../theme';
import { selectionHaptic } from '../utils/haptics';
import { useBottomTabBarMetrics } from '../utils/safeAreaLayout';
import { activeRideGpsTracking } from '../services/activeRideGpsTracking';
import { onlinePresence } from '../services/onlinePresence';
import { captainNavigationRef } from './captainNavigationRef';
import { IncomingRideRequestSheet } from '../screens/captain/IncomingRideRequestSheet';

const Stack = createNativeStackNavigator();

const cancellationReasonKeys: Record<string, string> = {
  change_plans: 'rides.cancelReasonChangePlans',
  another_ride: 'rides.cancelReasonAnotherRide',
  wait_time: 'rides.cancelReasonWaitTime',
  fare_concern: 'rides.cancelReasonFare',
  captain_unreachable: 'rides.cancelReasonCaptain',
  other: 'rides.cancelReasonOther',
};

function CaptainRideCancellationGuard({ rideId, onCancelled, onReleased, children }: { rideId: string; onCancelled: (ride: DispatchRide) => void; onReleased: () => void; children: React.ReactNode }) {
  useEffect(() => rideDispatchService.subscribeToRide(rideId, (ride) => {
    if (ride.status === 'cancelled' && ride.cancellation_actor === 'captain') onReleased();
    else if (ride.status === 'cancelled') onCancelled(ride);
    else if (ride.status === 'searching') onReleased();
  }), [onCancelled, onReleased, rideId]);
  return <>{children}</>;
}

function CaptainRideCancelledSheet({ ride, onDone }: { ride: DispatchRide; onDone: () => void }) {
  const { t } = useTranslation();
  const reasonKey = ride.cancellation_reason_code ? cancellationReasonKeys[ride.cancellation_reason_code] : undefined;
  const reason = reasonKey ? t(reasonKey) : ride.cancellation_reason_detail || t('captain.customerCancelledRide');
  return <View style={cancellationStyles.overlay}>
    <View style={cancellationStyles.sheet}>
      <View style={cancellationStyles.handle} />
      <Text style={cancellationStyles.icon}>✕</Text>
      <Text style={cancellationStyles.title}>{t('captain.rideCancelledTitle')}</Text>
      <Text style={cancellationStyles.message}>{t('captain.customerCancelledRide')}</Text>
      <View style={cancellationStyles.reasonCard}><Text style={cancellationStyles.reasonLabel}>{t('captain.cancellationReason')}</Text><Text style={cancellationStyles.reasonText}>{reason}</Text></View>
      {Number(ride.cancellation_charge ?? 0) > 0 && <Text style={cancellationStyles.charge}>{t('captain.cancellationCharge', { charge: `₹${Number(ride.cancellation_charge).toFixed(2)}` })}</Text>}
      <Pressable onPress={onDone} accessibilityRole="button" style={cancellationStyles.doneButton}><Text style={cancellationStyles.doneButtonText}>{t('actions.done')}</Text></Pressable>
    </View>
  </View>;
}

function CaptainRideCancellationFlow({ rideId, onDone, children }: { rideId: string; onDone: () => void; children: React.ReactNode }) {
  const [cancelledRide, setCancelledRide] = useState<DispatchRide | null>(null);
  const endTracking = useCallback(() => { void activeRideGpsTracking.stop({ flush: false }).catch(() => undefined); }, []);
  return <CaptainRideCancellationGuard rideId={rideId} onCancelled={(ride) => { endTracking(); setCancelledRide(ride); }} onReleased={() => { endTracking(); onDone(); }}><View style={{ flex: 1 }}>{children}{cancelledRide && <CaptainRideCancelledSheet ride={cancelledRide} onDone={onDone} />}</View></CaptainRideCancellationGuard>;
}

function CaptainActiveTabBar({ onHome, onBookings, onEarnings, onSettings }: { onHome: () => void; onBookings: () => void; onEarnings: () => void; onSettings: () => void }) {
  const { t } = useTranslation();
  const { bottomInset, tabBarHeight } = useBottomTabBarMetrics();
  return <View style={[activeTabStyles.bar, { minHeight: tabBarHeight, paddingBottom: 11 + bottomInset }]}><CaptainActiveTab Icon={House} label={t('captain.tabHome')} onPress={onHome} /><CaptainActiveTab Icon={BookOpen} label={t('captain.tabBookings')} active onPress={onBookings} /><CaptainActiveTab Icon={IndianRupee} label={t('captain.tabEarnings')} onPress={onEarnings} /><CaptainActiveTab Icon={UserRound} label={t('captain.tabProfile')} onPress={onSettings} /></View>;
}
function CaptainActiveTab({ Icon, label, active, onPress }: { Icon: LucideIcon; label: string; active?: boolean; onPress: () => void }) {
  return <Pressable onPress={() => { selectionHaptic(); onPress(); }} accessibilityRole="button" accessibilityState={{ selected: active }} style={activeTabStyles.tab}><Icon color={active ? colors.primary : colors.textMuted} size={23} strokeWidth={active ? 2.5 : 2} /><Text style={[activeTabStyles.label, active && activeTabStyles.activeLabel]} numberOfLines={1}>{label}</Text></Pressable>;
}
const activeTabStyles = StyleSheet.create({ bar: { backgroundColor: colors.surface, borderColor: colors.border, borderTopWidth: 1, bottom: 0, flexDirection: 'row', justifyContent: 'space-around', left: 0, paddingTop: 9, position: 'absolute', right: 0, zIndex: 30 }, tab: { alignItems: 'center', flex: 1, gap: 2, justifyContent: 'center', minWidth: 0 }, icon: { color: colors.textMuted, fontSize: 23, lineHeight: 25 }, active: { color: colors.primary }, label: { color: colors.textMuted, fontFamily, fontSize: 11 }, activeLabel: { color: colors.primaryDark, fontWeight: '800' } });
const cancellationStyles = StyleSheet.create({ overlay: { alignItems: 'center', backgroundColor: 'rgba(23, 26, 24, 0.52)', bottom: 0, justifyContent: 'flex-end', left: 0, position: 'absolute', right: 0, top: 0, zIndex: 60 }, sheet: { backgroundColor: colors.bg, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, gap: 14, padding: 22, paddingBottom: 34, width: '100%' }, handle: { alignSelf: 'center', backgroundColor: colors.border, borderRadius: radii.pill, height: 5, marginBottom: 4, width: 46 }, icon: { alignSelf: 'center', backgroundColor: colors.errorLight, borderRadius: radii.pill, color: colors.error, fontSize: 25, fontWeight: '900', height: 52, lineHeight: 52, overflow: 'hidden', textAlign: 'center', width: 52 }, title: { color: colors.textPrimary, fontFamily, fontSize: 22, fontWeight: '800', textAlign: 'center' }, message: { color: colors.textSecondary, fontFamily, fontSize: 15, lineHeight: 22, textAlign: 'center' }, reasonCard: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: radii.md, borderWidth: 1, gap: 4, padding: 14 }, reasonLabel: { color: colors.textSecondary, fontFamily, fontSize: 12, fontWeight: '700' }, reasonText: { color: colors.textPrimary, fontFamily, fontSize: 16, fontWeight: '800' }, charge: { color: colors.accent, fontFamily, fontSize: 14, fontWeight: '700', textAlign: 'center' }, doneButton: { alignItems: 'center', backgroundColor: colors.primaryDark, borderRadius: radii.md, minHeight: 52, justifyContent: 'center', marginTop: 4 }, doneButtonText: { color: colors.textOnPrimary, fontFamily, fontSize: 16, fontWeight: '800' } });

export function CaptainMainStack({ online, onToggle, onAvailabilityRestored, onLanguageChange, onTripComplete, onAccountDeleted, onLoggedOut }: { online: boolean; onToggle: () => void; onAvailabilityRestored: (online: boolean) => void; onLanguageChange: (language: AppLanguage) => Promise<void>; onTripComplete: () => void; onAccountDeleted: () => void; onLoggedOut: () => void }) {
  const { t, i18n } = useTranslation();
  const dialog = useDialog();
  const [request, setRequest] = useState<CaptainRideRequest | null>(null);
  const [requestCycle, setRequestCycle] = useState(0);
  const acceptingOfferId = useRef<string | null>(null);
  const suppressedOfferIds = useRef(new Set<string>());
  const resolvingOfferIds = useRef(new Set<string>());
  const requestRef = useRef<CaptainRideRequest | null>(request);
  requestRef.current = request;
  useEffect(() => { void rideDispatchService.getCaptainActiveRide().then(async (ride) => { if (ride) await onlinePresence.stop().catch(() => undefined); await activeRideGpsTracking.reconcile(ride ? { id: ride.rideId, status: ride.status } : null); }).catch(() => undefined); }, []);
  const dismissRequest = useCallback((offer = request) => {
    if (offer) {
      suppressedOfferIds.current.add(offer.offerId);
      incomingRideAlertService.stop(offer.offerId);
      void dismissCaptainOfferNotification({ rideId: offer.rideId, offerId: offer.offerId }).catch(() => undefined);
    }
    if (!offer || requestRef.current?.offerId === offer.offerId) requestRef.current = null;
    setRequest((current) => !offer || current?.offerId === offer.offerId ? null : current);
    setRequestCycle((cycle) => cycle + 1);
  }, [request]);
  const showAcceptedByOther = useCallback((offer: CaptainRideRequest) => {
    if (suppressedOfferIds.current.has(offer.offerId)) return;
    dismissRequest(offer);
    dialog({ title: t('captain.rideAlreadyAcceptedTitle'), message: t('captain.rideAlreadyAcceptedMessage') });
  }, [dialog, dismissRequest, t]);
  const presentRequest = useCallback((next: CaptainRideRequest | null) => {
    if (!next) {
      const active = requestRef.current;
      if (!active || suppressedOfferIds.current.has(active.offerId) || resolvingOfferIds.current.has(active.offerId)) return;
      resolvingOfferIds.current.add(active.offerId);
      void rideDispatchService.getCaptainOfferResolution(active.offerId).then((outcome) => {
        if (suppressedOfferIds.current.has(active.offerId) || requestRef.current?.offerId !== active.offerId) return;
        if (outcome === 'accepted_by_other') showAcceptedByOther(active);
        else if (outcome !== 'pending' && acceptingOfferId.current !== active.offerId) dismissRequest(active);
      }).catch(() => {
        if (acceptingOfferId.current !== active.offerId && requestRef.current?.offerId === active.offerId) dismissRequest(active);
      }).finally(() => resolvingOfferIds.current.delete(active.offerId));
      return;
    }
    if (suppressedOfferIds.current.has(next.offerId)) return;
    if (new Date(next.expiresAt).getTime() <= Date.now()) {
      dismissRequest(next);
      return;
    }
    setRequest((current) => current?.offerId === next.offerId ? current : next);
  }, [dismissRequest, showAcceptedByOther]);
  useEffect(() => subscribeToCaptainOfferNotificationResponses(({ rideId, offerId }) => {
    void rideDispatchService.getCaptainPendingOffer(rideId, offerId).then((offer) => {
      if (offer) presentRequest(offer);
      else void dismissCaptainOfferNotification({ rideId, offerId }).catch(() => undefined);
    }).catch(() => undefined);
  }), [presentRequest]);
  useEffect(() => subscribeToDirectCaptainOfferResponses(({ rideId, offerId, action }) => {
    void rideDispatchService.getCaptainPendingOffer(rideId, offerId).then((offer) => {
      if (!offer) { incomingRideAlertService.stop(offerId); return; }
      if (action === 'reject') {
        dismissRequest(offer);
        void rideDispatchService.respondToOffer(offerId, false).catch(() => undefined);
        return;
      }
      if (action === 'accept') {
        if (acceptingOfferId.current === offerId) return;
        acceptingOfferId.current = offerId;
        incomingRideAlertService.stop(offerId);
        void dismissCaptainOfferNotification({ rideId, offerId }).catch(() => undefined);
        void rideDispatchService.respondToOffer(offerId, true).then(async () => {
          await onlinePresence.stop().catch(() => undefined);
          dismissRequest(offer);
          if (captainNavigationRef.isReady()) captainNavigationRef.navigate('CaptainMain', { screen: 'ToPickup', params: { request: offer } });
        }).catch(() => undefined).finally(() => { acceptingOfferId.current = null; });
        return;
      }
      presentRequest(offer);
    }).catch(() => undefined);
  }), [dismissRequest, presentRequest]);
  useEffect(() => {
    if (request && online && AppState.currentState === 'active') incomingRideAlertService.start(request.offerId);
    else incomingRideAlertService.stop();
    return () => incomingRideAlertService.stop(request?.offerId);
  }, [online, request]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      incomingRideAlertService.onAppStateChange(nextState);
      if (nextState === 'active' && request) {
        void rideDispatchService.getCaptainPendingOffer(request.rideId, request.offerId).then(presentRequest).catch(() => presentRequest(null));
      }
    });
    return () => subscription.remove();
  }, [presentRequest, request]);
  useEffect(() => () => incomingRideAlertService.stop(), []);
  useEffect(() => {
    if (!online && request) dismissRequest(request);
  }, [dismissRequest, online, request]);
  const canRestartForUpdate = useCallback(async () => {
    if (online || requestRef.current || captainNavigationRef.getCurrentRoute()?.name !== 'CaptainHome') return false;
    const [availability, ride] = await Promise.all([rideDispatchService.getCaptainAvailability(), rideDispatchService.hasCaptainUpdateBlockingRide()]);
    return !availability && !ride && !requestRef.current && captainNavigationRef.getCurrentRoute()?.name === 'CaptainHome';
  }, [online]);
  const rejectRequest = () => { const active = request; dismissRequest(active); if (active) void rideDispatchService.respondToOffer(active.offerId, false); };
  const acceptRequest = async () => {
    const active = request;
    if (!active || acceptingOfferId.current) return;
    acceptingOfferId.current = active.offerId;
    incomingRideAlertService.stop(active.offerId);
    void dismissCaptainOfferNotification({ rideId: active.rideId, offerId: active.offerId }).catch(() => undefined);
    try {
      await rideDispatchService.respondToOffer(active.offerId, true);
      await onlinePresence.stop().catch(() => undefined);
      dismissRequest(active);
      if (captainNavigationRef.isReady()) captainNavigationRef.navigate('CaptainMain', { screen: 'ToPickup', params: { request: active } });
    } catch (error) {
      if (suppressedOfferIds.current.has(active.offerId)) return;
      const message = error instanceof Error ? error.message : '';
      if (message.includes('RIDE_ALREADY_ACCEPTED_BY_ANOTHER_CAPTAIN')) { showAcceptedByOther(active); return; }
      const unavailable = message.includes('Ride was already accepted') || message.includes('Offer is no longer available');
      const resolution = unavailable ? rideDispatchService.getCaptainOfferResolution(active.offerId).catch(() => null) : Promise.resolve(null);
      const recovery = rideDispatchService.getCaptainActiveRide().catch(() => null);
      if (await resolution === 'accepted_by_other') { showAcceptedByOther(active); return; }
      if (suppressedOfferIds.current.has(active.offerId)) return;
      const recoveredRide = await recovery;
      if (recoveredRide?.rideId === active.rideId) {
        await onlinePresence.stop().catch(() => undefined);
        dismissRequest(active);
        if (captainNavigationRef.isReady()) captainNavigationRef.navigate('CaptainMain', { screen: 'ToPickup', params: { request: recoveredRide } });
        return;
      }
      if (unavailable) { dismissRequest(active); dialog({ title: t('captain.rideUnavailableTitle'), message: t('captain.rideUnavailableMessage') }); }
      else if (message.includes('CAPTAIN_TOO_CLOSE_TO_PICKUP')) dialog({ title: t('captain.pickupTooCloseTitle'), message: t('captain.pickupTooCloseMessage') });
      else dialog({ title: t('login.tryAgain') });
    } finally { acceptingOfferId.current = null; }
  };
  // Android's slide transition can briefly expose a blank surface when popping a screen.
  return <View style={{ flex: 1 }}><Stack.Navigator screenOptions={{ headerShown: false, animation: Platform.OS === 'android' ? 'none' : 'slide_from_right', animationDuration: 260 }}>
    <Stack.Screen name="CaptainHome">{({ navigation, route }) => <><ImportantUpdatePrompt language={i18n.language === 'te' ? 'te' : 'en'} eligible={!online && !request} canRestart={canRestartForUpdate} /><CaptainDashboardScreen onTraining={() => navigation.navigate('TrainingVideos')} completedRideId={(route.params as { completedRideId?: string } | undefined)?.completedRideId} onCreditHandled={() => navigation.setParams({ completedRideId: undefined } as never)} online={online} onToggle={onToggle} onSettings={() => navigation.navigate('Settings')} onBookings={() => navigation.navigate('CaptainBookings')} onEarnings={() => navigation.navigate('CaptainEarnings')} onRequest={presentRequest} request={null} requestCycle={requestCycle} onResumeRide={(ride) => { if (ride.status === 'accepted') navigation.navigate('ToPickup', { request: ride }); else if (ride.status === 'arrived') navigation.navigate('StartRide', { request: ride }); else navigation.navigate('TripInProgress', { request: ride }); }} onReject={rejectRequest} onAccept={acceptRequest} /></>}</Stack.Screen>
    <Stack.Screen name="CaptainBookings">{({ navigation }) => <CaptainBookingsScreen onHome={() => navigation.navigate('CaptainHome')} onSettings={() => navigation.navigate('Settings')} onEarnings={() => navigation.navigate('CaptainEarnings')} onOpenRideDetails={(rideId) => navigation.navigate('CaptainRideDetails', { rideId })} onResumeRide={(ride) => { if (ride.status === 'accepted') navigation.navigate('ToPickup', { request: ride }); else if (ride.status === 'arrived') navigation.navigate('StartRide', { request: ride }); else navigation.navigate('TripInProgress', { request: ride }); }} />}</Stack.Screen>
    <Stack.Screen name="CaptainRideDetails">{({ navigation, route }) => { const { rideId } = route.params as { rideId: string }; return <CaptainRideDetailsScreen rideId={rideId} onBack={() => navigation.goBack()} onOpenSupportChat={() => navigation.navigate('CaptainPaymentIssueSupport', { rideId })} />; }}</Stack.Screen>
    <Stack.Screen name="CaptainPaymentIssueSupport">{({ navigation, route }) => <CaptainPaymentIssueSupportScreen rideId={(route.params as { rideId: string }).rideId} onBack={() => navigation.goBack()} />}</Stack.Screen>
    <Stack.Screen name="CaptainIssueHistory">{({ navigation }) => <CaptainIssueHistoryScreen onBack={() => navigation.goBack()} onOpenIssue={(id) => navigation.navigate('CaptainIssueDetails', { issueId: id })} />}</Stack.Screen>
    <Stack.Screen name="CaptainIssueDetails">{({ navigation, route }) => <CaptainIssueDetailsScreen issueId={(route.params as { issueId: string }).issueId} onBack={() => navigation.goBack()} />}</Stack.Screen>
    <Stack.Screen name="CaptainEarnings">{({ navigation }) => <CaptainEarningsScreen onHome={() => navigation.navigate('CaptainHome')} onBookings={() => navigation.navigate('CaptainBookings')} onSettings={() => navigation.navigate('Settings')} />}</Stack.Screen>
    <Stack.Screen name="ToPickup">{({ navigation, route }) => { const params = route.params as { request: CaptainRideRequest; arrived?: boolean }; const active = params.request; const goHome = () => navigation.reset({ index: 0, routes: [{ name: 'CaptainHome' }] }); return <CaptainRideCancellationFlow rideId={active.rideId} onDone={goHome}><ToPickupScreen request={active} arrived={params.arrived} onBack={() => navigation.goBack()} onOpenChat={() => navigation.navigate('CaptainRideChat', { rideId: active.rideId, customerName: active.customerName })} onCancel={() => dialog({ title: t('rides.cancelTitle'), message: t('rides.cancelConfirmMessage'), buttons: [{ text: t('actions.back'), style: 'cancel' }, { text: t('rides.confirmCancel'), style: 'destructive', onPress: () => { void rideDispatchService.cancelBeforePickup(active.rideId).then(async () => { const available = await rideDispatchService.getCaptainAvailability().catch(() => false); onAvailabilityRestored(available); goHome(); }).catch(() => dialog({ title: t('login.tryAgain') })); } }] })} onPrimaryAction={() => { if (params.arrived) navigation.navigate('StartRide', { request: active }); else void rideDispatchService.transitionRide(active.rideId, 'arrived').then((ride) => { if (ride.status === 'arrived') navigation.replace('StartRide', { request: active }); else dialog({ title: t('login.tryAgain') }); }).catch(() => dialog({ title: t('login.tryAgain') })); }} /><CaptainActiveTabBar onHome={goHome} onBookings={() => navigation.navigate('CaptainBookings')} onEarnings={() => navigation.navigate('CaptainEarnings')} onSettings={() => navigation.navigate('Settings')} /></CaptainRideCancellationFlow>; }}</Stack.Screen>
    <Stack.Screen name="StartRide">{({ navigation, route }) => { const active = (route.params as { request: CaptainRideRequest }).request; const goHome = () => navigation.reset({ index: 0, routes: [{ name: 'CaptainHome' }] }); return <CaptainRideCancellationFlow rideId={active.rideId} onDone={goHome}><StartRideScreen onBack={() => navigation.replace('ToPickup', { request: active, arrived: true })} onVerified={async (otp) => { const ride = await rideDispatchService.startRide(active.rideId, otp); navigation.replace('TripInProgress', { request: active }); void activeRideGpsTracking.start(ride.id).catch((error) => { if (error instanceof Error && error.message === 'ACTIVE_RIDE_BACKGROUND_LOCATION_REQUIRED') return; dialog({ title: 'Ride started', message: 'Ride tracking could not start. Please try again from the active ride screen.' }); }); }} /><CaptainActiveTabBar onHome={goHome} onBookings={() => navigation.navigate('CaptainBookings')} onEarnings={() => navigation.navigate('CaptainEarnings')} onSettings={() => navigation.navigate('Settings')} /></CaptainRideCancellationFlow>; }}</Stack.Screen>
    <Stack.Screen name="TripInProgress">{({ navigation, route }) => { const active = (route.params as { request: CaptainRideRequest }).request; const goHome = () => navigation.reset({ index: 0, routes: [{ name: 'CaptainHome' }] }); return <CaptainRideCancellationFlow rideId={active.rideId} onDone={goHome}><TripInProgressScreen request={active} onBack={() => navigation.goBack()} onOpenChat={() => navigation.navigate('CaptainRideChat', { rideId: active.rideId, customerName: active.customerName })} onEndRide={() => { void activeRideGpsTracking.stop({ flush: true }).catch(() => undefined).then(() => rideDispatchService.transitionRide(active.rideId, 'completed')).then(() => navigation.reset({ index: 0, routes: [{ name: 'EndRide', params: { rideId: active.rideId } }] })); }} /><CaptainActiveTabBar onHome={goHome} onBookings={() => navigation.navigate('CaptainBookings')} onEarnings={() => navigation.navigate('CaptainEarnings')} onSettings={() => navigation.navigate('Settings')} /></CaptainRideCancellationFlow>; }}</Stack.Screen>
    <Stack.Screen name="CaptainRideChat">{({ navigation, route }) => { const { rideId, customerName } = route.params as { rideId: string; customerName: string }; return <CaptainRideChat rideId={rideId} customerName={customerName} onBack={() => navigation.goBack()} />; }}</Stack.Screen>
    <Stack.Screen name="EndRide" options={{ gestureEnabled: false }}>{({ navigation, route }) => { const params = route.params as { rideId: string }; return <EndRideScreen rideId={params.rideId} onConfirmed={() => navigation.replace('RateCustomer', { rideId: params.rideId })} onIssueDone={() => { onTripComplete(); navigation.reset({ index: 0, routes: [{ name: 'CaptainHome', params: { completedRideId: params.rideId } }] }); }} />; }}</Stack.Screen>
    <Stack.Screen name="RateCustomer" options={{ gestureEnabled: false }}>{({ navigation, route }) => <RateCustomerScreen rideId={(route.params as { rideId: string }).rideId} onDone={() => { onTripComplete(); navigation.reset({ index: 0, routes: [{ name: 'CaptainHome', params: { completedRideId: (route.params as { rideId: string }).rideId } }] }); }} />}</Stack.Screen>
    <Stack.Screen name="TrainingVideos">{({ navigation }) => <TrainingVideosScreen onBack={() => navigation.goBack()} onOpen={() => navigation.navigate('OnboardingTraining')} onOpenGoOnline={() => navigation.navigate('GoOnlineTraining')} onOpenRideEarnings={() => navigation.navigate('RideEarningsTraining')} />}</Stack.Screen>
    <Stack.Screen name="RideEarningsTraining">{({ navigation }) => <RideEarningsTrainingScreen onBack={() => navigation.goBack()} />}</Stack.Screen>
    <Stack.Screen name="GoOnlineTraining">{({ navigation }) => <GoOnlineTrainingScreen onBack={() => navigation.goBack()} />}</Stack.Screen>
    <Stack.Screen name="OnboardingTraining">{({ navigation }) => <OnboardingTrainingScreen onBack={() => navigation.goBack()} />}</Stack.Screen>
    <Stack.Screen name="CaptainIncentives">{({ navigation }) => <CaptainIncentivesScreen onBack={() => navigation.goBack()} onOpenReferral={() => navigation.navigate('CaptainReferral')} />}</Stack.Screen>
    <Stack.Screen name="CaptainReferral">{({ navigation }) => <CaptainReferralScreen onBack={() => navigation.goBack()} />}</Stack.Screen>
    <Stack.Screen name="Settings">{({ navigation }) => <SettingsScreen profile ratingRole="captain" onBack={() => navigation.goBack()} onLanguageChange={(language) => { void onLanguageChange(language).then(() => navigation.goBack()); }} onAbout={() => navigation.navigate('About')} onDocuments={() => navigation.navigate('YourDocuments')} onPayoutDetails={() => navigation.navigate('EditPayoutDetails')} onHelp={() => navigation.navigate('CaptainIssueHistory')} onTrainingVideos={() => navigation.navigate('TrainingVideos')} onIncentives={() => navigation.navigate('CaptainIncentives')} onAccountDeleted={onAccountDeleted} onLoggedOut={onLoggedOut} />}</Stack.Screen>
    <Stack.Screen name="YourDocuments">{({ navigation }) => <YourDocumentsScreen onBack={() => navigation.goBack()} />}</Stack.Screen>
    <Stack.Screen name="EditPayoutDetails">{({ navigation }) => <EditPayoutDetailsScreen onBack={() => navigation.goBack()} onEdit={(method) => navigation.navigate('EditPayoutForm', { method })} />}</Stack.Screen>
    <Stack.Screen name="EditPayoutForm">{({ navigation, route }) => <EditPayoutFormScreen method={(route.params as { method: 'bank' | 'upi' }).method} onBack={() => navigation.goBack()} />}</Stack.Screen>
    <Stack.Screen name="About">{({ navigation }) => <AboutScreen onBack={() => navigation.goBack()} />}</Stack.Screen>
  </Stack.Navigator>{request && <IncomingRideRequestSheet request={request} onAccept={acceptRequest} onReject={rejectRequest} />}</View>;
}
