import { ScheduledMap } from '../components/ScheduledMap';
import { HapticPressable as Pressable } from '../components/HapticPressable';
import { useCustomerText } from '../utils/customerText';
import * as Location from 'expo-location';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import MapView, { PROVIDER_GOOGLE } from 'react-native-maps';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { LiveLocationMarker } from '../components/LiveLocationMap';
import { PrimaryButton } from '../components/PrimaryButton';
import { useDialog } from '../components/ThemedDialog';
import { customerSavedAddressesService, type SavedAddress } from '../services/customerSavedAddresses';
import { googleMapsService, type PlaceSuggestion } from '../services/googleMaps';
import { colors, fontFamily, fontFamilyExtraBold, fontFamilySemiBold, fontSize, radii } from '../theme';
import type { Coordinate } from './CustomerScreens';

const labels = ['Home', 'Work', 'College', 'School'];
const region = { latitude: 15.4889, longitude: 78.4836, latitudeDelta: 0.03, longitudeDelta: 0.03 };
const provider = PROVIDER_GOOGLE;

export function SavedAddressesScreen({ onBack, onAdd }: { onBack: () => void; onAdd: (address?: SavedAddress) => void }) {
  const tr = useCustomerText();
  const [addresses, setAddresses] = useState<SavedAddress[]>([]); const [loading, setLoading] = useState(true);
  const dialog = useDialog();
  const refresh = useCallback(() => { setLoading(true); void customerSavedAddressesService.list().then(setAddresses).catch(() => setAddresses([])).finally(() => setLoading(false)); }, []);
  useFocusEffect(refresh);
  const remove = (item: SavedAddress) => dialog({ title: tr("Remove saved address?"), message: tr('Remove') + ' ' + tr(item.label) + '?', buttons: [{ text: tr("Keep address"), style: 'cancel' }, { text: tr("Remove"), style: 'destructive', onPress: () => { void customerSavedAddressesService.remove(item.id).then(refresh).catch(() => undefined); } }] });
  return <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}><View style={styles.header}><Pressable onPress={onBack} hitSlop={12}><Text style={styles.back}>‹</Text></Pressable><Text style={styles.title}>{tr("Saved addresses")}</Text></View><ScrollView contentContainerStyle={styles.list}>{loading ? <ActivityIndicator color={colors.primaryDark} /> : addresses.map((item) => <View key={item.id} style={styles.addressRow}><Text style={styles.placeIcon}>{item.label === 'Home' ? '⌂' : item.label === 'Work' ? '▣' : '●'}</Text><View style={styles.addressText}><Text style={styles.addressLabel}>{tr(item.label)}</Text><Text style={styles.addressValue} numberOfLines={2}>{item.address}</Text></View><Pressable accessibilityRole="button" accessibilityLabel={tr("Edit saved address")} onPress={() => onAdd(item)} hitSlop={10}><Text style={styles.edit}>✎</Text></Pressable><Pressable accessibilityRole="button" accessibilityLabel={tr("Remove saved address")} onPress={() => remove(item)} hitSlop={10}><Text style={styles.remove}>🗑</Text></Pressable></View>)}{!loading && !addresses.length && <Text style={styles.empty}>{tr("Save frequent destinations for quicker booking.")}</Text>}<Pressable accessibilityRole="button" onPress={() => onAdd()} style={styles.addRow}><Text style={styles.addIcon}>＋</Text><Text style={styles.addText}>{tr("Add address")}</Text></Pressable></ScrollView></SafeAreaView>;
}

export function SaveAddressPickerScreen({ initial, onBack, onSaved }: { initial?: { address: string; coordinate: Coordinate; label?: string }; onBack: () => void; onSaved: () => void }) {
  const tr = useCustomerText();
  const { bottom } = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const [liveLocation, setLiveLocation] = useState<Coordinate | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [previewBottom, setPreviewBottom] = useState(0);
  const sheetHeight = Math.round(windowHeight * 0.72);
  const collapsedOffset = Math.max(0, sheetHeight - Math.min(previewBottom || windowHeight * 0.3, sheetHeight));
  const sheetOffset = useSharedValue(collapsedOffset);
  const dragStart = useSharedValue(0);
  const scrollOffset = useSharedValue(0);
  const canDrag = useSharedValue(false);
  useEffect(() => { if (!expanded) sheetOffset.value = collapsedOffset; }, [collapsedOffset, expanded, sheetOffset]);
  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: sheetOffset.value }] }));
  const locationButtonStyle = useAnimatedStyle(() => ({ bottom: sheetHeight - sheetOffset.value + 12 }));
  const scrollHandler = useAnimatedScrollHandler({ onScroll: event => { scrollOffset.value = Math.max(0, event.contentOffset.y); } });
  const nativeGesture = useMemo(() => Gesture.Native(), []);
  const panGesture = useMemo(() => Gesture.Pan().activeOffsetY([-8, 8]).failOffsetX([-24, 24])
    .onBegin(() => { canDrag.value = scrollOffset.value <= 1; dragStart.value = sheetOffset.value; })
    .onUpdate(event => { if (canDrag.value) sheetOffset.value = Math.max(0, Math.min(collapsedOffset, dragStart.value + event.translationY)); })
    .onEnd(event => {
      if (!canDrag.value) return;
      const nextExpanded = event.velocityY < -350 || (event.velocityY <= 350 && sheetOffset.value < collapsedOffset / 2);
      sheetOffset.value = withSpring(nextExpanded ? 0 : collapsedOffset, { damping: 24, stiffness: 260, mass: 0.7 });
      runOnJS(setExpanded)(nextExpanded);
    }), [canDrag, collapsedOffset, dragStart, scrollOffset, sheetOffset]);
  const expandSheet = () => { setExpanded(true); sheetOffset.value = withSpring(0, { damping: 24, stiffness: 260, mass: 0.7 }); };
  useEffect(() => {
    let active = true; let subscription: Location.LocationSubscription | undefined;
    void (async () => {
      try {
        const permission = await Location.getForegroundPermissionsAsync();
        if (permission.status !== 'granted') return;
        const cached = await Location.getLastKnownPositionAsync({ maxAge: 60000, requiredAccuracy: 500 });
        if (active && cached) setLiveLocation({ latitude: cached.coords.latitude, longitude: cached.coords.longitude });
        subscription = await Location.watchPositionAsync({ accuracy: Location.Accuracy.Balanced, distanceInterval: 10, timeInterval: 10000 }, position => { if (active) setLiveLocation({ latitude: position.coords.latitude, longitude: position.coords.longitude }); });
        if (!active) subscription.remove();
      } catch { /* Location remains unavailable until permission is granted. */ }
    })();
    return () => { active = false; subscription?.remove(); };
  }, []);
  const [coordinate, setCoordinate] = useState<Coordinate>(initial?.coordinate ?? { latitude: region.latitude, longitude: region.longitude }); const [address, setAddress] = useState(initial?.address ?? ''); const [label, setLabel] = useState(initial?.label ?? ''); const [custom, setCustom] = useState(Boolean(initial?.label && !labels.includes(initial.label))); const [saving, setSaving] = useState(false);
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]); const [suggestionStatus, setSuggestionStatus] = useState<'idle' | 'loading' | 'ready'>('idle'); const [addressFocused, setAddressFocused] = useState(false);
  const mapRef = useRef<MapView>(null); const addressInputRef = useRef<TextInput>(null); const placesSessionToken = useRef(`${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`); const autocompleteSeq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null); const lastResolved = useRef<Coordinate | null>(null); const skipInitial = useRef(Boolean(initial?.address));
  const resolve = useCallback((next: Coordinate) => { setCoordinate(next); const previous = lastResolved.current; if (previous && Math.abs(previous.latitude - next.latitude) < 0.0002 && Math.abs(previous.longitude - next.longitude) < 0.0002) return; if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => { lastResolved.current = next; void googleMapsService.reverseGeocode(next).then(({ address: value }) => { if (value) setAddress(value); }).catch(() => undefined); }, 650); }, []);
  useEffect(() => { if (initial) return; void Location.getLastKnownPositionAsync({ maxAge: 120000, requiredAccuracy: 1000 }).then((result) => { if (result) { const next = { latitude: result.coords.latitude, longitude: result.coords.longitude }; resolve(next); mapRef.current?.animateToRegion({ ...next, latitudeDelta: 0.018, longitudeDelta: 0.018 }, 350); } }).catch(() => undefined); }, [initial, resolve]);
  const dialog = useDialog(); const save = async () => { const finalLabel = label.trim(); if (!finalLabel || !address.trim()) return; setSaving(true); try { await customerSavedAddressesService.save({ label: finalLabel, address, latitude: coordinate.latitude, longitude: coordinate.longitude }); onSaved(); } catch { dialog({ title: tr("Could not save address"), message: tr("Try a different label or try again.") }); } finally { setSaving(false); } };
  const recenterOnLiveLocation = async () => {
    try {
      const existing = await Location.getForegroundPermissionsAsync();
      const permission = existing.status === 'granted' ? existing : await Location.requestForegroundPermissionsAsync();
      if (permission.status !== 'granted') throw new Error('LOCATION_PERMISSION_DENIED');
      const position = (await Location.getLastKnownPositionAsync({ maxAge: 60_000, requiredAccuracy: 500 })) ?? await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const next = { latitude: position.coords.latitude, longitude: position.coords.longitude };
      setLiveLocation(next);
      resolve(next);
      mapRef.current?.animateToRegion({ ...next, latitudeDelta: 0.018, longitudeDelta: 0.018 }, 350);
    } catch { dialog({ title: tr("Location unavailable"), message: tr("Allow location access to recenter the pin.") }); }
  };
  const selectSuggestion = async (suggestion: PlaceSuggestion) => {
    const sessionToken = placesSessionToken.current;
    placesSessionToken.current = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    setSuggestions([]); setSuggestionStatus('idle'); setAddressFocused(false);
    try {
      const details = await googleMapsService.placeDetails(suggestion.placeId, sessionToken);
      setAddress(details.address || suggestion.text); resolve(details.coordinate);
      mapRef.current?.animateToRegion({ ...details.coordinate, latitudeDelta: 0.018, longitudeDelta: 0.018 }, 350);
      addressInputRef.current?.blur();
    } catch { dialog({ title: tr("Address unavailable"), message: tr("Choose another suggestion or move the map to place the pin.") }); }
  };
  useEffect(() => {
    const query = address.trim();
    if (!addressFocused || query.length < 3) { autocompleteSeq.current += 1; setSuggestions([]); setSuggestionStatus('idle'); return; }
    const seq = ++autocompleteSeq.current;
    const timeout = setTimeout(() => {
      setSuggestionStatus('loading');
      googleMapsService.autocomplete(query, placesSessionToken.current)
        .then((results) => { if (autocompleteSeq.current === seq) { setSuggestions(results); setSuggestionStatus('ready'); } })
        .catch(() => { if (autocompleteSeq.current === seq) { setSuggestions([]); setSuggestionStatus('ready'); } });
    }, 300);
    return () => clearTimeout(timeout);
  }, [address, addressFocused]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return <SafeAreaView style={styles.mapSafe} edges={['top', 'left', 'right']}><ScheduledMap ref={mapRef} provider={provider} initialRegion={{ ...coordinate, latitudeDelta: 0.018, longitudeDelta: 0.018 }} onRegionChangeComplete={(next) => { const center = { latitude: next.latitude, longitude: next.longitude }; if (skipInitial.current) { skipInitial.current = false; return; } resolve(center); }} style={StyleSheet.absoluteFill}>{liveLocation && <LiveLocationMarker coordinate={liveLocation} />}</ScheduledMap><View pointerEvents="none" style={styles.fixedPin}><Text style={styles.fixedPinText}>●</Text><View style={styles.fixedPinStem} /></View><Pressable onPress={onBack} style={styles.mapBack}><Text style={styles.mapBackText}>‹</Text></Pressable><Animated.View style={[styles.liveLocationPosition, locationButtonStyle]}><Pressable accessibilityRole="button" accessibilityLabel={tr("Recenter on live location")} onPress={() => void recenterOnLiveLocation()} style={styles.liveLocationButton}><Text style={styles.liveLocationIcon}>⌖</Text></Pressable></Animated.View><KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} pointerEvents="box-none" style={styles.keyboardAvoider}><GestureDetector gesture={Gesture.Simultaneous(panGesture, nativeGesture)}><Animated.View style={[styles.pickerSheet, { height: sheetHeight }, sheetStyle]}><Animated.ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} scrollEnabled={expanded} onScroll={scrollHandler} scrollEventThrottle={16} contentContainerStyle={styles.pickerScrollContent}><View style={[styles.picker, { paddingBottom: Math.max(20, bottom + 16) }]}><View style={styles.handle} /><Text style={styles.pickerTitle}>{tr("Save this address")}</Text><Text style={styles.pickerHint}>{tr("Move the map to place the pin precisely.")}</Text><View style={styles.preview} onLayout={(event) => setPreviewBottom(event.nativeEvent.layout.y + event.nativeEvent.layout.height + 20)}><Text style={styles.previewDot}>●</Text><TextInput ref={addressInputRef} value={address} onChangeText={setAddress} onFocus={() => { setAddressFocused(true); expandSheet(); }} onBlur={() => setAddressFocused(false)} multiline style={styles.previewText} placeholder={tr("Address")} /></View>{addressFocused && (suggestions.length > 0 || suggestionStatus === 'loading') && <View style={styles.suggestions}>{suggestionStatus === 'loading' && <ActivityIndicator color={colors.primaryDark} />}<ScrollView keyboardShouldPersistTaps="handled" style={styles.suggestionsScroll}>{suggestions.map((suggestion) => <Pressable key={suggestion.placeId} accessibilityRole="button" onPress={() => void selectSuggestion(suggestion)} style={styles.suggestionRow}><Text style={styles.suggestionIcon}>📍</Text><Text numberOfLines={2} style={styles.suggestionText}>{suggestion.text}</Text></Pressable>)}</ScrollView></View>}<Text style={styles.saveAs}>{tr("SAVE ADDRESS AS")}</Text><View style={styles.labelGrid}>{labels.map((item) => <Pressable key={item} onPress={() => { setCustom(false); setLabel(item); }} style={[styles.labelChip, label === item && styles.labelChipActive]}><Text style={[styles.labelChipText, label === item && styles.labelChipTextActive]}>{tr(item)}</Text></Pressable>)}<Pressable onPress={() => { setCustom(true); setLabel(''); }} style={[styles.labelChip, custom && styles.labelChipActive]}><Text style={[styles.labelChipText, custom && styles.labelChipTextActive]}>{tr("＋ Add own")}</Text></Pressable></View>{custom && <TextInput autoFocus value={label} onChangeText={setLabel} placeholder={tr("e.g. Gym")} maxLength={40} style={styles.customInput} />}<PrimaryButton label={saving ? tr("Saving…") : tr("Add to saved addresses")} onPress={() => void save()} disabled={!label.trim() || !address.trim() || saving} /></View></Animated.ScrollView></Animated.View></GestureDetector></KeyboardAvoidingView></SafeAreaView>;
}

const styles = StyleSheet.create({ safe: { backgroundColor: colors.bg, flex: 1 }, header: { alignItems: 'center', flexDirection: 'row', gap: 16, padding: 20 }, back: { color: colors.textPrimary, fontSize: 40, lineHeight: 32 }, title: { color: colors.textPrimary, fontFamily: fontFamilyExtraBold, fontSize: fontSize.xl }, list: { gap: 12, padding: 20, paddingTop: 10 }, addressRow: { alignItems: 'center', flexDirection: 'row', gap: 14, minHeight: 74 }, placeIcon: { color: colors.textPrimary, fontSize: 30, width: 42, textAlign: 'center' }, addressText: { flex: 1, gap: 3 }, addressLabel: { color: colors.textPrimary, fontFamily: fontFamilySemiBold, fontSize: fontSize.md }, addressValue: { color: colors.textSecondary, fontFamily, fontSize: fontSize.sm, lineHeight: 19 }, edit: { color: colors.primaryDark, fontSize: 29 }, remove: { fontSize: 19 }, empty: { color: colors.textSecondary, fontFamily, fontSize: fontSize.md, paddingVertical: 18, textAlign: 'center' }, addRow: { alignItems: 'center', flexDirection: 'row', gap: 14, marginTop: 8, minHeight: 62 }, addIcon: { color: colors.textPrimary, fontSize: 34, width: 42, textAlign: 'center' }, addText: { color: colors.textPrimary, fontFamily: fontFamilySemiBold, fontSize: fontSize.md }, mapSafe: { backgroundColor: colors.bg, flex: 1 }, mapBack: { alignItems: 'center', backgroundColor: colors.surface, borderRadius: 30, height: 56, justifyContent: 'center', left: 22, position: 'absolute', top: 20, width: 56, zIndex: 2 }, mapBackText: { color: colors.textPrimary, fontSize: 40, lineHeight: 35 }, liveLocationPosition: { position: 'absolute', right: 22, zIndex: 2 }, liveLocationButton: { alignItems: 'center', backgroundColor: colors.surface, borderRadius: 28, height: 56, justifyContent: 'center', width: 56 }, liveLocationIcon: { color: colors.primaryDark, fontSize: 30, lineHeight: 34 }, fixedPin: { alignItems: 'center', left: '50%', marginLeft: -18, marginTop: -55, position: 'absolute', top: '50%' }, fixedPinText: { color: colors.primaryDark, fontSize: 48, lineHeight: 45, textShadowColor: 'rgba(0,0,0,0.2)', textShadowRadius: 3 }, fixedPinStem: { backgroundColor: colors.primaryDark, height: 22, marginTop: -12, width: 4 }, keyboardAvoider: { bottom: 0, justifyContent: 'flex-end', left: 0, position: 'absolute', right: 0, top: 0 }, pickerSheet: { bottom: 0, left: 0, position: 'absolute', right: 0, backgroundColor: colors.bg, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, overflow: 'hidden' }, pickerScrollContent: { flexGrow: 1 }, picker: { backgroundColor: colors.bg, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, gap: 12, padding: 20 }, handle: { alignSelf: 'center', backgroundColor: colors.border, borderRadius: 4, height: 5, width: 45 }, pickerTitle: { color: colors.textPrimary, fontFamily: fontFamilyExtraBold, fontSize: fontSize.lg }, pickerHint: { color: colors.textSecondary, fontFamily, fontSize: fontSize.sm }, preview: { alignItems: 'flex-start', backgroundColor: colors.surface, borderColor: colors.border, borderRadius: radii.md, borderWidth: 1, flexDirection: 'row', gap: 10, padding: 12 }, previewDot: { color: colors.primaryDark, fontSize: 18 }, previewText: { color: colors.textPrimary, flex: 1, fontFamily, fontSize: fontSize.sm, minHeight: 42 }, suggestions: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: radii.md, borderWidth: 1, maxHeight: 166 }, suggestionsScroll: { maxHeight: 166 }, suggestionRow: { alignItems: 'center', borderBottomColor: colors.border, borderBottomWidth: 1, flexDirection: 'row', gap: 9, minHeight: 50, paddingHorizontal: 12, paddingVertical: 8 }, suggestionIcon: { fontSize: 18 }, suggestionText: { color: colors.textPrimary, flex: 1, fontFamily, fontSize: fontSize.sm, lineHeight: 19 }, saveAs: { color: colors.textSecondary, fontFamily: fontFamilyExtraBold, fontSize: fontSize.xs, marginTop: 2 }, labelGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, labelChip: { borderColor: colors.border, borderRadius: radii.pill, borderWidth: 1, paddingHorizontal: 13, paddingVertical: 9 }, labelChipActive: { backgroundColor: colors.primaryLight, borderColor: colors.primary }, labelChipText: { color: colors.textSecondary, fontFamily: fontFamilySemiBold, fontSize: fontSize.sm }, labelChipTextActive: { color: colors.primaryDark }, customInput: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: radii.sm, borderWidth: 1, color: colors.textPrimary, fontFamily, minHeight: 44, paddingHorizontal: 12 } });
