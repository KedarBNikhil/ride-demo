import * as Location from 'expo-location';
import MapView, { Marker, Polyline } from 'react-native-maps';
import React, { useEffect, useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { LiveLocationMap, type LiveCoordinate } from '../../components/LiveLocationMap';
import { MessageCircle, Navigation, Phone, X } from 'lucide-react-native';
import { rideDispatchService, type CaptainRideRequest } from '../../services/rideDispatch';
import { googleMapsService } from '../../services/googleMaps';
import { decodeGooglePolyline } from '../../utils/polyline';
import { colors, fontFamily, fontSize, radii, shadows } from '../../theme';
import { openGoogleMapsNavigation } from '../../utils/googleNavigation';
import { hasMovedSignificantly } from '../../utils/location';
import { selectionHaptic } from '../../utils/haptics';
import { useBottomTabBarMetrics } from '../../utils/safeAreaLayout';
import { DraggableMapSheet } from '../../components/DraggableMapSheet';
import { fitRouteInVisibleViewport, getVisibleMapPadding } from '../../utils/mapCamera';

const routeFallback: LiveCoordinate = { latitude: 15.4889, longitude: 78.4836 };

export function ToPickupScreen({ request, arrived, onPrimaryAction, onBack, onOpenChat, onCancel }: { request: CaptainRideRequest; arrived?: boolean; onPrimaryAction: () => void; onBack: () => void; onOpenChat: () => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const { tabBarHeight } = useBottomTabBarMetrics();
  const mapRef = useRef<MapView>(null);
  const [location, setLocation] = useState<LiveCoordinate | null>(null);
  const lastPublishedLocation = useRef<LiveCoordinate | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [storedRoute, setStoredRoute] = useState<LiveCoordinate[]>([]);
  const [unreadMessageCount, setUnreadMessageCount] = useState(0);
  const hasFramedRoute = useRef(false);
  const routeStart = location ?? routeFallback;

  useEffect(() => {
    let active = true;
    let subscription: Location.LocationSubscription | null = null;
    const publish = (next: Location.LocationObject) => {
      const coordinate = { latitude: next.coords.latitude, longitude: next.coords.longitude };
      if (!hasMovedSignificantly(lastPublishedLocation.current, coordinate)) return;
      lastPublishedLocation.current = coordinate;
      setLocation(coordinate);
      void rideDispatchService.updateCaptainLocation(request.rideId, coordinate);
    };
    const start = async () => {
      const permission = await Location.getForegroundPermissionsAsync();
      if (permission.status !== 'granted') return;
      try {
        const current = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        if (!active) return;
        publish(current);
        subscription = await Location.watchPositionAsync({ accuracy: Location.Accuracy.Balanced, distanceInterval: 25, timeInterval: 10_000 }, (next) => { if (active) publish(next); });
      } catch { /* The lifecycle remains usable if a foreground fix is temporarily unavailable. */ }
    };
    void start();
    return () => { active = false; subscription?.remove(); };
  }, [request.rideId]);

  useEffect(() => {
    let active = true;
    void googleMapsService.rideRoute(request.rideId, 'captain_to_pickup')
      .then((route) => { if (active) setStoredRoute(decodeGooglePolyline(route.encoded_polyline)); })
      .catch(() => { if (active) setStoredRoute([]); });
    return () => { active = false; };
  }, [request.rideId]);

  useEffect(() => {
    if (!mapReady || hasFramedRoute.current || (!location && storedRoute.length < 2)) return;
    hasFramedRoute.current = fitRouteInVisibleViewport(mapRef.current, storedRoute.length > 1 ? storedRoute : [routeStart, request.pickup], getVisibleMapPadding({ top: 72, bottomSheetHeight: 380, bottomInset: tabBarHeight }));
  }, [location, mapReady, request.pickup, routeStart, storedRoute, tabBarHeight]);
  useEffect(() => {
    let active = true;
    const refreshUnreadCount = () => {
      void rideDispatchService.unreadRideMessageCount(request.rideId)
        .then((count) => { if (active) setUnreadMessageCount(count); })
        .catch(() => { if (active) setUnreadMessageCount(0); });
    };
    refreshUnreadCount();
    return rideDispatchService.subscribeToRideMessages(request.rideId, refreshUnreadCount);
  }, [request.rideId]);

  const canContactCustomer = Boolean(request.maskedCustomerNumber);
  const callCustomer = () => { if (canContactCustomer) void Linking.openURL(`tel:${request.maskedCustomerNumber}`); };
  return <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
    <LiveLocationMap mapRef={mapRef} location={location} onMapReady={() => setMapReady(true)}>
      <Marker coordinate={request.pickup} pinColor={colors.accent} title={t('captain.pickup')} description={request.pickupArea} />
      <Polyline coordinates={storedRoute.length > 1 ? storedRoute : [routeStart, request.pickup]} strokeColor={colors.primary} strokeWidth={5} />
    </LiveLocationMap>
    <Pressable onPress={onBack} style={[styles.back, shadows.card]}><Text style={styles.backText}>‹</Text></Pressable>
    <DraggableMapSheet bottom={tabBarHeight} collapsedHeight={380} style={shadows.card}>
      <Text style={styles.eyebrow}>{t(arrived ? 'captain.startRideTitle' : 'captain.toPickup')}</Text>
      <Text style={styles.name}>{request.customerName}</Text>
      <Text style={styles.area}>{request.pickupArea}</Text>
      <View style={styles.actionRow}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('captain.call')} accessibilityState={{ disabled: !canContactCustomer }} disabled={!canContactCustomer} onPress={() => { selectionHaptic(); callCustomer(); }} style={[styles.actionTile, !canContactCustomer && styles.contactDisabled]}>
          <Phone color={colors.primaryDark} size={25} strokeWidth={2.4} /><Text style={styles.actionLabel}>{t('captain.call')}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={t('captain.message')} onPress={() => { selectionHaptic(); onOpenChat(); }} style={styles.actionTile}>
          <MessageCircle color={colors.primaryDark} size={25} strokeWidth={2.4} /><Text style={styles.actionLabel}>{t('captain.message')}</Text>
          {unreadMessageCount > 0 && <View style={styles.messageUnreadBadge}><Text style={styles.messageUnreadBadgeText}>{unreadMessageCount > 9 ? '9+' : unreadMessageCount}</Text></View>}
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={t('captain.navigate')} onPress={() => { selectionHaptic(); openGoogleMapsNavigation(request.pickup); }} style={styles.actionTile}>
          <Navigation color={colors.primaryDark} size={25} strokeWidth={2.4} /><Text style={styles.actionLabel}>{t('captain.navigate').replace(/^⌖\s*/, '')}</Text>
        </Pressable>
      </View>
      <View style={styles.primaryRow}>
        {!arrived && <Pressable accessibilityRole="button" onPress={() => { selectionHaptic(); onCancel(); }} style={styles.cancelButton}><X color={colors.error} size={21} /><Text style={styles.cancelText}>{t('rides.cancelRide').replace(/^✕\s*/, '')}</Text></Pressable>}
        <Pressable accessibilityRole="button" onPress={() => { selectionHaptic(); onPrimaryAction(); }} style={styles.arrivedButton}><Text style={styles.arrivedText}>{t(arrived ? 'captain.startRideTitle' : 'captain.arrivedAtPickup')}</Text></Pressable>
      </View>
    </DraggableMapSheet>
  </SafeAreaView>;
}
const styles = StyleSheet.create({
  safe: { backgroundColor: colors.bg, flex: 1 },
  back: { alignItems: 'center', backgroundColor: colors.surface, borderRadius: radii.pill, height: 44, justifyContent: 'center', left: 16, position: 'absolute', top: 12, width: 44 },
  backText: { color: colors.primary, fontSize: 32, lineHeight: 34 },
  eyebrow: { color: colors.primary, fontFamily, fontSize: fontSize.sm, fontWeight: '900', textTransform: 'uppercase' },
  name: { color: colors.textPrimary, fontFamily, fontSize: fontSize['2xl'], fontWeight: '900' },
  area: { color: colors.textSecondary, fontFamily, fontSize: fontSize.md },
  actionRow: { flexDirection: 'row', gap: 8, marginTop: 16 },
  actionTile: { alignItems: 'center', backgroundColor: colors.primaryLight, borderColor: colors.primary, borderRadius: radii.md, borderWidth: 1, flex: 1, gap: 7, justifyContent: 'center', minHeight: 96, minWidth: 0, paddingHorizontal: 4, paddingVertical: 10, position: 'relative' },
  actionLabel: { color: colors.primaryDark, fontFamily, fontSize: fontSize.xs, fontWeight: '800', textAlign: 'center' },
  contactDisabled: { opacity: 0.45 },
  primaryRow: { flexDirection: 'row', gap: 10, marginTop: 16 },
  cancelButton: { alignItems: 'center', backgroundColor: colors.errorLight, borderColor: colors.error, borderRadius: radii.md, borderWidth: 1.5, flex: 1, flexDirection: 'row', gap: 4, justifyContent: 'center', minHeight: 58, minWidth: 0, paddingHorizontal: 6, paddingVertical: 8 },
  cancelText: { color: colors.error, flexShrink: 1, fontFamily, fontSize: fontSize.sm, fontWeight: '800', textAlign: 'center' },
  arrivedButton: { alignItems: 'center', backgroundColor: colors.primary, borderRadius: radii.md, flex: 1, justifyContent: 'center', minHeight: 58, minWidth: 0, paddingHorizontal: 8, paddingVertical: 8 },
  arrivedText: { color: colors.textOnPrimary, fontFamily, fontSize: fontSize.sm, fontWeight: '900', textAlign: 'center' },
  messageUnreadBadge: { alignItems: 'center', backgroundColor: colors.error, borderColor: colors.surface, borderRadius: 9, borderWidth: 1, justifyContent: 'center', minWidth: 17, paddingHorizontal: 3, position: 'absolute', right: 4, top: 4 },
  messageUnreadBadgeText: { color: colors.surface, fontFamily, fontSize: 10, fontWeight: '900', lineHeight: 15 },
});
