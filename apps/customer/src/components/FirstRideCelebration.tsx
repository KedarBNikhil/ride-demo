import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, useWindowDimensions, Vibration, View } from 'react-native';

const confettiColors = ['#ffcb47', '#32bf68', '#ff7c65', '#74c9ee', '#ee88bc'];
const durationMs = 6800;

export function FirstRideCelebration({ onStarted }: { onStarted: () => void }) {
  const progress = useRef(new Animated.Value(0)).current;
  const [visible, setVisible] = useState(true);
  const { width, height } = useWindowDimensions();
  const displayScale = Math.min(1, width / 230, height / 260);

  useEffect(() => {
    const animation = Animated.timing(progress, { toValue: 1, duration: durationMs, easing: Easing.linear, useNativeDriver: true });
    const start = setTimeout(() => { onStarted(); animation.start(({ finished }) => { if (finished) setVisible(false); }); }, 2000);
    const vibration = setTimeout(() => Vibration.vibrate(45), 2350);
    return () => { clearTimeout(start); clearTimeout(vibration); animation.stop(); Vibration.cancel(); };
  }, [onStarted, progress]);

  if (!visible) return null;
  const opacity = progress.interpolate({ inputRange: [0, 240, 768, 5456, 6080, durationMs].map((time) => time / durationMs), outputRange: [0, 0, 1, 1, 0, 0] });
  const scale = progress.interpolate({ inputRange: [0, 240, 768, 1104, 5456, 6080, durationMs].map((time) => time / durationMs), outputRange: [0.55, 0.55, 1.05, 1, 1, 0.92, 0.92] });
  const shadeOpacity = progress.interpolate({ inputRange: [0, 576, 5744, durationMs].map((time) => time / durationMs), outputRange: [0, 0.5, 0.5, 0] });
  return <View pointerEvents="none" style={styles.overlay} accessibilityLabel="First ride free. Conditions apply.">
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: '#071a14', opacity: shadeOpacity }]} />
    {Array.from({ length: 42 }, (_, i) => {
      const angle = i / 42 * Math.PI * 2;
      const distance = 95 + (i % 5) * 17;
      const start = (350 + (i % 5) * 45) / durationMs;
      const end = start + 2400 / durationMs;
      const travel = progress.interpolate({ inputRange: [0, start, end, 1], outputRange: [0, 0, 1, 1], extrapolate: 'clamp' });
      const alpha = progress.interpolate({ inputRange: [0, start, start + 192 / durationMs, end - 576 / durationMs, end, 1], outputRange: [0, 0, 1, 1, 0, 0], extrapolate: 'clamp' });
      return <Animated.View key={i} style={[styles.piece, { backgroundColor: confettiColors[i % confettiColors.length], opacity: alpha, transform: [{ translateX: Animated.multiply(travel, Math.cos(angle) * distance) }, { translateY: Animated.multiply(travel, Math.sin(angle) * distance + 60) }, { rotate: travel.interpolate({ inputRange: [0, 1], outputRange: ['0deg', `${(i % 2 ? 1 : -1) * (220 + i * 31)}deg`] }) }] }]} />;
    })}
    <Animated.View style={[styles.ticket, { opacity, transform: [{ scale: Animated.multiply(scale, displayScale) }] }]}>
      <Text style={styles.label}>A GIFT FOR YOU</Text>
      <View style={styles.titleRow}><Text style={styles.first}>1st</Text><View><Text style={styles.ride}>RIDE</Text><Text style={styles.free}>FREE*</Text></View></View>
      <View style={styles.divider} />
      <Text style={styles.terms}>*Conditions Apply</Text>
    </Animated.View>
  </View>;
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFillObject, justifyContent: 'center', alignItems: 'center', zIndex: 100, elevation: 20 },
  ticket: { width: 198, height: 198, borderRadius: 21, borderWidth: 2, borderColor: '#258b4b', backgroundColor: '#fffdf6', justifyContent: 'center', alignItems: 'center', padding: 14, elevation: 10 },
  label: { color: '#258b4b', fontSize: 10, fontWeight: '800', letterSpacing: 1.5, textAlign: 'center', alignSelf: 'stretch' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 10, marginBottom: 8 },
  first: { color: '#208a4b', fontSize: 60, lineHeight: 68, fontWeight: '800', letterSpacing: -4 },
  ride: { color: '#17291c', fontSize: 21, fontWeight: '800', lineHeight: 24 },
  free: { color: '#17291c', fontSize: 29, fontWeight: '800', lineHeight: 33, letterSpacing: -1 },
  divider: { alignSelf: 'stretch', borderTopWidth: 1, borderStyle: 'dashed', borderColor: '#a4b8a8' },
  terms: { color: '#596b5e', marginTop: 9, fontSize: 11, fontWeight: '500' },
  piece: { position: 'absolute', width: 7, height: 13, borderRadius: 2 },
});
