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
  return <View style={styles.screen}>
    <StatusBar style="light" />
    <ScrollView horizontal pagingEnabled showsHorizontalScrollIndicator={false}
      onMomentumScrollEnd={event => { const next = Math.max(0, Math.min(3, Math.round(event.nativeEvent.contentOffset.x / width))); if (next !== pageRef.current) { pageRef.current = next; selectionHaptic(); setPage(next); } }}
      accessibilityLabel="Launch announcement. Swipe left to see the countdown.">
      {[0, 1, 2, 3].map(index => <View key={index} style={[styles.page, { width }]}>
        {index === 0 && <Text style={[styles.launching, { top: rowTop - launchSize * 1.2, fontSize: launchSize, lineHeight: launchSize * 1.2 }]} numberOfLines={1}>LAUNCHING</Text>}
        <View style={[styles.letters, { top: rowTop }]}>
          <Text style={[styles.word, { width: index === 3 ? width : width * 2, marginLeft: index === 0 ? 16 : index === 3 ? 0 : -32, fontSize: headlineSize, lineHeight: headlineSize * 1.12 }]} numberOfLines={1}>
            {index === 0 ? 'SOOOOOOOOOOO' : index === 3 ? 'OOOOON!' : 'OOOOOOOOOOOO'}
          </Text>
        </View>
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
          <Text style={styles.offer} numberOfLines={1} adjustsFontSizeToFit>0% COMMISSION</Text>
          <Text style={styles.conditions}>Earn up to ₹200 on launch day</Text>
            <Svg width={190} height={57} viewBox="200 425 690 205" accessibilityLabel="Sawaari logo">
              <Defs><Filter id="wordmarkWhite" x="0" y="0" width="100%" height="100%"><FeColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  -1.4 0 0 0 1.4" /></Filter></Defs>
              <SvgImage href={require('../../assets/images/sawaari-user-wordmark.png')} x={0} y={0} width={1080} height={1080} filter="url(#wordmarkWhite)" />
            </Svg>
          </View>
        </>}
        {index === 0 && <Text style={[styles.swipe, { bottom: height * 0.15 }]}>Swipe →</Text>}
      </View>)}
    </ScrollView>
    <View style={styles.dots} accessibilityLabel={`Page ${page + 1} of 4`}>{[0, 1, 2, 3].map(index => <View key={index} style={[styles.dot, index === page && styles.activeDot]} />)}</View>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: GREEN },
  page: { flex: 1, overflow: 'hidden', position: 'relative' },
  launching: { position: 'absolute', left: 16, color: 'white', fontFamily: 'PlusJakartaSans-ExtraBold', fontWeight: '900', letterSpacing: -2 },
  word: { color: 'white', fontFamily: 'PlusJakartaSans-ExtraBold', fontWeight: '900', letterSpacing: -6 },
  letters: { position: 'absolute', left: 0, right: 0, overflow: 'hidden' },
  swipe: { position: 'absolute', alignSelf: 'center', color: 'white', fontFamily: 'PlusJakartaSans-Bold', fontSize: 22 },
  lastContent: { position: 'absolute', left: 20, right: 20, alignItems: 'center' },
  countdown: { borderColor: 'white', borderRadius: 14, borderWidth: 2, flexDirection: 'row', paddingVertical: 8, width: '100%' },
  unit: { flex: 1, alignItems: 'center' },
  number: { color: 'white', fontFamily: 'PlusJakartaSans-ExtraBold', fontWeight: '900', includeFontPadding: false },
  label: { color: 'white', fontFamily: 'PlusJakartaSans-Bold', fontSize: 10 },
  date: { color: 'white', fontFamily: 'PlusJakartaSans-Bold', fontSize: 20, marginTop: 12 },
  offerBlock: { position: 'absolute', bottom: 85, left: 20, right: 20, alignItems: 'center' },
  offer: { color: 'white', fontFamily: 'PlusJakartaSans-ExtraBold', fontSize: 25, textAlign: 'center', width: '100%' },
  asterisk: { fontSize: 15, lineHeight: 18 },
  conditions: { color: 'white', fontFamily: 'PlusJakartaSans', fontSize: 13, marginTop: 3, textAlign: 'center' },
  dots: { position: 'absolute', bottom: 35, alignSelf: 'center', flexDirection: 'row', gap: 12 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: 'rgba(255,255,255,0.4)' },
  activeDot: { backgroundColor: 'white' },
});
