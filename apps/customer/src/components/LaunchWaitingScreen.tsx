import { useEffect, useRef, useState } from 'react';
import { AppState, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import Svg, { Defs, FeColorMatrix, Filter, Image as SvgImage } from 'react-native-svg';
import { getLaunchCountdown } from './launchCountdown';
import { selectionHaptic } from '../utils/haptics';

const GREEN = '#45C96B';
const pad = (value: number) => String(value).padStart(2, '0');

export function LaunchWaitingScreen() {
  const { width, height } = useWindowDimensions();
  const [page, setPage] = useState(0);
  const [oWidth, setOWidth] = useState(0);
  const [endsWidth, setEndsWidth] = useState(0);
  const pageRef = useRef(0);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') setNow(Date.now()); });
    return () => { clearInterval(timer); subscription.remove(); };
  }, []);
  const countdown = getLaunchCountdown(now);
  const values = [pad(countdown.days), pad(countdown.hours), pad(countdown.minutes), pad(countdown.seconds)];
  const labels = ['DAYS', 'HOURS', 'MIN', 'SEC'];
  const headlineSize = Math.min(width * 0.31, 132);
  const rowTop = height * 0.42;
  const launchSize = Math.min(width * 0.13, 53);
  const availableWidth = width * 4 - 32;
  const oCount = oWidth > 0 && endsWidth > 0 ? Math.max(1, Math.floor((availableWidth - endsWidth - 12) / oWidth)) : 0;
  return <View style={styles.screen}>
    <StatusBar style="light" />
    <ScrollView horizontal pagingEnabled showsHorizontalScrollIndicator={false}
      onMomentumScrollEnd={event => { const next = Math.max(0, Math.min(3, Math.round(event.nativeEvent.contentOffset.x / width))); if (next !== pageRef.current) { pageRef.current = next; selectionHaptic(); setPage(next); } }}
      accessibilityLabel="Launch announcement. Swipe left to see the countdown.">
      <View style={{ width: width * 4, flexDirection: 'row', height: '100%', position: 'relative' }}>
      {[0, 1, 2, 3].map(index => <View key={index} style={[styles.page, { width }]}>
        {index === 0 && <Text style={[styles.launching, { top: rowTop - launchSize * 1.2, fontSize: launchSize, lineHeight: launchSize * 1.2 }]} numberOfLines={1}>LAUNCHING</Text>}
        {index === 3 && <>
          <View style={[styles.lastContent, { top: rowTop + headlineSize * 1.27 }]}>
            <View style={styles.countdown} accessibilityLabel={`${countdown.days} days, ${countdown.hours} hours, ${countdown.minutes} minutes and ${countdown.seconds} seconds until launch`}>
              {values.map((value, i) => <View key={labels[i]} style={styles.unit}>
                <Text style={[styles.number, { fontSize: Math.min(width * 0.092, 37) }]}>{value}</Text>
                <Text style={styles.label}>{labels[i]}</Text>
              </View>)}
            </View>
            <Text style={styles.date}>14 DEC • 9:00 AM</Text>
          </View>
          <View style={styles.offerBlock}>
          <View style={styles.offerRow}><Text style={styles.offer} numberOfLines={1} adjustsFontSizeToFit>FIRST SAWAARI FREE</Text><Text style={styles.asterisk}>*</Text></View>
          <Text style={styles.conditions}>*Conditions apply</Text>
            <Svg width={190} height={57} viewBox="200 425 690 205" accessibilityLabel="Sawaari logo">
              <Defs><Filter id="wordmarkWhite" x="0" y="0" width="100%" height="100%"><FeColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  -1.4 0 0 0 1.4" /></Filter></Defs>
              <SvgImage href={require('../../assets/images/sawaari-user-wordmark.png')} x={0} y={0} width={1080} height={1080} filter="url(#wordmarkWhite)" />
            </Svg>
          </View>
        </>}
        {index === 0 && <Text style={[styles.swipe, { bottom: height * 0.15 }]}>Swipe →</Text>}
      </View>)}
      <View pointerEvents="none" style={[styles.continuousLine, { top: rowTop, left: 16, width: availableWidth }]}>
        {oCount > 0 && <Text style={[styles.word, { fontSize: headlineSize, lineHeight: headlineSize * 1.12, textAlign: 'right' }]} numberOfLines={1}>{`S${'O'.repeat(oCount)}N!`}</Text>}
      </View>
      <View pointerEvents="none" style={{ position: 'absolute', top: -1000, opacity: 0, width: width * 4 }}>
        <Text style={[styles.word, { fontSize: headlineSize, lineHeight: headlineSize * 1.12 }]} numberOfLines={1} onTextLayout={event => { const measured = event.nativeEvent.lines[0]?.width; if (measured) setOWidth(measured / 10); }}>OOOOOOOOOO</Text>
        <Text style={[styles.word, { fontSize: headlineSize, lineHeight: headlineSize * 1.12 }]} numberOfLines={1} onTextLayout={event => { const measured = event.nativeEvent.lines[0]?.width; if (measured) setEndsWidth(measured); }}>SN!</Text>
      </View>
      </View>
    </ScrollView>
    <View style={styles.dots} accessibilityLabel={`Page ${page + 1} of 4`}>{[0, 1, 2, 3].map(index => <View key={index} style={[styles.dot, index === page && styles.activeDot]} />)}</View>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: GREEN },
  page: { flex: 1, overflow: 'hidden', position: 'relative' },
  launching: { position: 'absolute', left: 16, color: 'white', fontFamily: 'PlusJakartaSans-ExtraBold', fontWeight: '900', letterSpacing: -2 },
  word: { color: 'white', fontFamily: 'PlusJakartaSans-ExtraBold', fontWeight: '900', letterSpacing: -6 },
  continuousLine: { position: 'absolute', overflow: 'visible' },
  swipe: { position: 'absolute', alignSelf: 'center', color: 'white', fontFamily: 'PlusJakartaSans-Bold', fontSize: 22 },
  lastContent: { position: 'absolute', left: 20, right: 20, alignItems: 'center' },
  countdown: { borderColor: 'white', borderRadius: 14, borderWidth: 2, flexDirection: 'row', paddingVertical: 8, width: '100%' },
  unit: { flex: 1, alignItems: 'center' },
  number: { color: 'white', fontFamily: 'PlusJakartaSans-ExtraBold', fontWeight: '900', includeFontPadding: false },
  label: { color: 'white', fontFamily: 'PlusJakartaSans-Bold', fontSize: 10 },
  date: { color: 'white', fontFamily: 'PlusJakartaSans-Bold', fontSize: 20, marginTop: 12 },
  offerBlock: { position: 'absolute', bottom: 85, left: 20, right: 20, alignItems: 'center' },
  offerRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'center', maxWidth: '100%' },
  offer: { color: 'white', fontFamily: 'PlusJakartaSans-ExtraBold', fontSize: 25, textAlign: 'center', flexShrink: 1 },
  asterisk: { color: 'white', fontFamily: 'PlusJakartaSans-Bold', fontSize: 15, marginTop: -3 },
  conditions: { color: 'white', fontFamily: 'PlusJakartaSans', fontSize: 13, marginTop: 3, textAlign: 'center' },
  dots: { position: 'absolute', bottom: 35, alignSelf: 'center', flexDirection: 'row', gap: 12 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: 'rgba(255,255,255,0.4)' },
  activeDot: { backgroundColor: 'white' },
});
