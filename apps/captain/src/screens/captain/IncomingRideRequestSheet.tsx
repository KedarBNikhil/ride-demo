import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useTranslation } from 'react-i18next';
import { rideDispatchService, type CaptainRideRequest } from '../../services/rideDispatch';
import { formatFare, formatNumber } from '../../utils/format';
import { colors, fontFamilyBold, fontFamilyExtraBold, fontSize, radii, shadows } from '../../theme';
import { DraggableMapSheet } from '../../components/DraggableMapSheet';

export function IncomingRideRequestSheet({ request, onAccept, onReject, bottomOffset = 0 }: { request: CaptainRideRequest; onAccept: (quoteId: string) => Promise<void>; onReject: () => void; bottomOffset?: number }) {
  const { t } = useTranslation();
  const { height } = useWindowDimensions();
  const [seconds, setSeconds] = useState(() => Math.max(0, Math.ceil((new Date(request.expiresAt).getTime() - Date.now()) / 1000)));
  const [accepting, setAccepting] = useState(false);
  const [quote, setQuote] = useState<{ quoteId: string; pickupCharge: number; tripFare: number; total: number; distanceMeters: number } | null>(null);
  const [quoteFailed, setQuoteFailed] = useState(false);
  const [quoteAttempt, setQuoteAttempt] = useState(0);
  useEffect(() => {
    let active = true; setQuote(null); setQuoteFailed(false);
    void rideDispatchService.previewCaptainPickup(request.offerId).then((value) => { if (active) setQuote(value); }).catch(() => { if (active) setQuoteFailed(true); });
    return () => { active = false; };
  }, [request.offerId, quoteAttempt]);
  const [tripDistance, setTripDistance] = useState<number | null>(request.tripDistanceMeters ?? null);
  const [nightFare, setNightFare] = useState<{ rideId: string; total: number; surcharge: number } | null>(null);
  useEffect(() => {
    setSeconds(Math.max(0, Math.ceil((new Date(request.expiresAt).getTime() - Date.now()) / 1000)));
    setAccepting(false);
  }, [request.expiresAt]);
  useEffect(() => {
    let active = true;
    setTripDistance(request.tripDistanceMeters ?? null);
    setNightFare(null);
    void rideDispatchService.getRide(request.rideId).then((ride) => {
      if (!active) return;
      if (request.tripDistanceMeters == null && ride.trip_distance_meters != null && Number.isFinite(Number(ride.trip_distance_meters))) setTripDistance(Number(ride.trip_distance_meters));
      const surcharge = Number(ride.night_surcharge);
      const total = Number(ride.estimated_fare);
      if (ride.customer_charge_type !== 'free' && Number.isFinite(surcharge) && surcharge > 0 && Number.isFinite(total) && total >= surcharge && total === request.fare) setNightFare({ rideId: request.rideId, total, surcharge });
    }).catch(() => undefined);
    return () => { active = false; };
  }, [request.rideId, request.tripDistanceMeters, request.fare]);
  useEffect(() => {
    if (seconds === 0) { if (!accepting) onReject(); return; }
    const timer = setTimeout(() => setSeconds((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [seconds, onReject, accepting]);
  const accept = async () => {
    if (accepting || !quote) return;
    setAccepting(true);
    try { await onAccept(quote.quoteId); } finally { setAccepting(false); }
  };
  const showNightFare = nightFare?.rideId === request.rideId ? nightFare : null;
  return <DraggableMapSheet key={showNightFare ? 'night' : 'standard'} bottom={bottomOffset} collapsedHeight={Math.min(showNightFare ? 500 : 440, height - bottomOffset - 64)} style={[shadows.card, styles.overlay]}>
    <View style={styles.heading}>
      <View style={styles.headingContent}><Text style={styles.title}>{t('captain.requestTitle')}</Text><Text style={styles.fare}>{quote ? formatFare(quote.total) : t('captain.calculatingPickup')}</Text></View>
      <View style={styles.timer}><Text style={styles.timerNumber}>{formatNumber(seconds)}</Text><Text style={styles.timerLabel}>{t('captain.seconds')}</Text></View>
    </View>
    {quote && <View style={styles.breakdown}><View style={styles.breakdownRow}><Text style={styles.breakdownText}>{t('captain.rideFare')}</Text><Text style={styles.breakdownText}>{formatFare(quote.tripFare)}</Text></View><View style={styles.breakdownRow}><Text style={styles.breakdownText}>{t('captain.pickupCharge')}</Text><Text style={styles.breakdownText}>+ {formatFare(quote.pickupCharge)}</Text></View>{showNightFare && <View style={styles.breakdownRow}><Text style={styles.surchargeText}>☾ {t('captain.nightSurcharge')}</Text><Text style={styles.surchargeText}>{t('captain.includedInRideFare', { amount: formatFare(showNightFare.surcharge) })}</Text></View>}</View>}
    {quoteFailed && <Pressable onPress={() => setQuoteAttempt((value) => value + 1)}><Text style={styles.surchargeText}>{t('captain.pickupQuoteRetry')}</Text></Pressable>}
    <View style={styles.route}>
      <View style={styles.rail}><View style={styles.dot} /><View style={styles.line} /><Text style={styles.arrow}>▼</Text></View>
      <View style={styles.stops}>
        <View><Text style={styles.distance}>{t('captain.pickup')} · {formatNumber(quote ? quote.distanceMeters / 1000 : request.distanceKm, { maximumFractionDigits: 2 })} km</Text><Text style={styles.address} numberOfLines={2}>{request.pickupArea}</Text></View>
        <View><Text style={styles.distance}>{t('captain.drop')} · {tripDistance == null ? t('captain.distanceUnavailable') : `${formatNumber(tripDistance / 1000, { maximumFractionDigits: 2 })} km`}</Text><Text style={styles.address} numberOfLines={2}>{request.destinationArea}</Text></View>
      </View>
    </View>
    <View style={styles.actions}><Pressable disabled={accepting} onPress={onReject} style={[styles.reject, accepting && styles.disabled]}><Text style={styles.rejectText}>{t('captain.rejectRide')}</Text></Pressable><Pressable disabled={accepting || !quote || seconds === 0} onPress={() => { void accept(); }} style={[styles.accept, (accepting || !quote || seconds === 0) && styles.disabled]}><Text style={styles.acceptText}>{accepting ? t('captain.acceptingRide') : t('captain.accept')}</Text></Pressable></View>
  </DraggableMapSheet>;
}
const styles = StyleSheet.create({
  overlay: { elevation: 100, zIndex: 100 }, heading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }, headingContent: { flex: 1 },
  title: { color: colors.textPrimary, fontFamily: fontFamilyBold, fontSize: fontSize.md }, fare: { color: colors.textPrimary, fontFamily: fontFamilyExtraBold, fontSize: 32, marginTop: 2 },
  timer: { alignItems: 'center', backgroundColor: colors.accentLight, borderRadius: radii.md, minWidth: 58, padding: 7 }, timerNumber: { color: colors.accent, fontFamily: fontFamilyExtraBold, fontSize: fontSize.xl }, timerLabel: { color: colors.accent, fontFamily: fontFamilyBold, fontSize: fontSize.xs },
  breakdown: { marginTop: 8, paddingVertical: 6, gap: 4 }, breakdownRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 }, breakdownText: { color: colors.textPrimary, fontFamily: fontFamilyBold, fontSize: fontSize.sm }, surchargeText: { color: colors.accent, fontFamily: fontFamilyExtraBold, fontSize: fontSize.sm },
  route: { flexDirection: 'row', marginTop: 10, marginBottom: 14 }, rail: { alignItems: 'center', width: 18, paddingTop: 7, paddingBottom: 29 }, dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: colors.textPrimary }, line: { width: 2, flex: 1, backgroundColor: colors.textPrimary }, arrow: { color: colors.textPrimary, fontSize: 12, lineHeight: 12 }, stops: { flex: 1, gap: 12, paddingLeft: 7 }, distance: { color: colors.textPrimary, fontFamily: fontFamilyExtraBold, fontSize: fontSize.md }, address: { color: colors.textPrimary, fontFamily: fontFamilyBold, fontSize: fontSize.sm, marginTop: 3 },
  actions: { flexDirection: 'row', gap: 10 }, reject: { alignItems: 'center', backgroundColor: colors.errorLight, borderRadius: radii.pill, flex: 1, justifyContent: 'center', minHeight: 54 }, rejectText: { color: colors.error, fontFamily: fontFamilyExtraBold, fontSize: fontSize.md }, accept: { alignItems: 'center', backgroundColor: colors.primary, borderRadius: radii.pill, flex: 1, justifyContent: 'center', minHeight: 54 }, acceptText: { color: colors.textOnPrimary, fontFamily: fontFamilyExtraBold, fontSize: fontSize.md }, disabled: { opacity: 0.6 },
});
