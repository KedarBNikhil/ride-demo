import { useRecordTrainingCompletion } from '../../services/captainTraining';
import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { ImageBackground, Pressable, StyleSheet, Text, useWindowDimensions, View, type ImageSourcePropType } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useTranslation } from 'react-i18next';
import { TrainingPlayerLayout } from './TrainingPlayerLayout';
import { colors, fontFamily, fontFamilyBold } from '../../theme';
import type { AppLanguage } from '../../i18n/createI18n';

const english = [0, 20.15, 20.65, 35.8, 40.0, 43.25, 63.55, 75.55, 89.7, 94.7, 100.0, 104.95, 112.3, 121.0, 129.0, 134.0];
const telugu = [0, 25.0, 25.5, 46.0, 51.0, 55.0, 83.0, 104.0, 118.0, 124.856, 132.123, 138.911, 148.989, 160.918, 171.888, 178.744];
const durations = { en: 144.35, te: 192.17 };
const starts = (lang: AppLanguage) => lang === 'en' ? english : telugu;
const clock = (value: number) => `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, '0')}`;
const images: Record<AppLanguage, ImageSourcePropType[]> = { en: [require('../../../assets/training/ride-earnings/en-00.png'), require('../../../assets/training/ride-earnings/en-01.png'), require('../../../assets/training/ride-earnings/en-02.png'), require('../../../assets/training/ride-earnings/en-03.png'), require('../../../assets/training/ride-earnings/en-04.png'), require('../../../assets/training/ride-earnings/en-05.png'), require('../../../assets/training/ride-earnings/en-06.png'), require('../../../assets/training/ride-earnings/en-07.png'), require('../../../assets/training/ride-earnings/en-08.png'), require('../../../assets/training/ride-earnings/en-09.png'), require('../../../assets/training/ride-earnings/en-10.png'), require('../../../assets/training/ride-earnings/en-11.png'), require('../../../assets/training/ride-earnings/en-12.png'), require('../../../assets/training/ride-earnings/en-13.png'), require('../../../assets/training/ride-earnings/en-14.png'), require('../../../assets/training/ride-earnings/en-15.png')], te: [require('../../../assets/training/ride-earnings/te-00.png'), require('../../../assets/training/ride-earnings/te-01.png'), require('../../../assets/training/ride-earnings/te-02.png'), require('../../../assets/training/ride-earnings/te-03.png'), require('../../../assets/training/ride-earnings/te-04.png'), require('../../../assets/training/ride-earnings/te-05.png'), require('../../../assets/training/ride-earnings/te-06.png'), require('../../../assets/training/ride-earnings/te-07.png'), require('../../../assets/training/ride-earnings/te-08.png'), require('../../../assets/training/ride-earnings/te-09.png'), require('../../../assets/training/ride-earnings/te-10.png'), require('../../../assets/training/ride-earnings/te-11.png'), require('../../../assets/training/ride-earnings/te-12.png'), require('../../../assets/training/ride-earnings/te-13.png'), require('../../../assets/training/ride-earnings/te-14.png'), require('../../../assets/training/ride-earnings/te-15.png')] };
export function RideEarningsTrainingScreen({ onBack }: { onBack: () => void }) {
  const { t, i18n } = useTranslation();
  const [language, setLanguage] = useState<AppLanguage>(i18n.language === 'te' ? 'te' : 'en');
  const [switching, setSwitching] = useState(false);
  const [fullScreen, setFullScreen] = useState(false);
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const scrubValue = useRef<number | null>(null);
  const progressWidth = useRef(0);
  const { width, height } = useWindowDimensions();
  const frameWidth = fullScreen ? Math.min(width, height * 9 / 16) : Math.min(width - 40, Math.max(200, (height - 310) * 9 / 16), 340);
  const imageWidth = frameWidth * 16 / 9 * 738 / 1600;
  const scale = imageWidth / 738;
  const en = useAudioPlayer(require('../../../assets/training/ride-earnings/en.mp3'), { updateInterval: 150 });
  const te = useAudioPlayer(require('../../../assets/training/ride-earnings/te.m4a'), { updateInterval: 150 });
  const enStatus = useAudioPlayerStatus(en); const teStatus = useAudioPlayerStatus(te);
  const player = language === 'en' ? en : te; const status = language === 'en' ? enStatus : teStatus;
  const recordCompletion = useRecordTrainingCompletion('ride_earnings', Boolean(status.didJustFinish), t('captain.trainingSaveFailed'));
  const alive = useRef(true);
  const focused = useRef(false);
  const pausePlayers = useCallback(() => {
    // A native player can already have been released during navigation or refresh.
    try { en.pause(); } catch { /* Already released. */ }
    try { te.pause(); } catch { /* Already released. */ }
  }, [en, te]);
  useLayoutEffect(() => {
    alive.current = true;
    return () => { alive.current = false; focused.current = false; pausePlayers(); };
  }, [pausePlayers]);
  useFocusEffect(useCallback(() => {
    focused.current = true;
    return () => { focused.current = false; if (alive.current) pausePlayers(); };
  }, [pausePlayers]));
  const time = scrubTime ?? status.currentTime ?? 0;
  const duration = status.duration || durations[language];
  const seekFromX = (x: number) => {
    if (!progressWidth.current) return;
    const target = Math.max(0, Math.min(1, x / progressWidth.current)) * duration;
    scrubValue.current = target; setScrubTime(target);
  };
  const finishScrub = () => {
    const target = scrubValue.current; scrubValue.current = null;
    if (target === null) return;
    if (target >= duration - 0.2) void recordCompletion();
    void player.seekTo(target).catch(() => undefined).finally(() => { if (alive.current) setScrubTime(null); });
  };
  const times = starts(language);
  let index = 0; times.forEach((start, i) => { if (time >= start) index = i; });
  const local = time - times[index];
  const switchLanguage = async (next: AppLanguage) => {
    if (next === language || switching || scrubTime !== null || !(next === 'en' ? enStatus.isLoaded : teStatus.isLoaded)) return;
    setSwitching(true);
    const oldEnd = times[index + 1] ?? durations[language];
    const progress = Math.max(0, Math.min(1, (time - times[index]) / (oldEnd - times[index])));
    const nextTimes = starts(next); const nextEnd = nextTimes[index + 1] ?? durations[next];
    const target = nextTimes[index] + progress * (nextEnd - nextTimes[index]);
    const wasPlaying = status.playing;
    const targetPlayer = next === 'en' ? en : te;
    try {
      player.pause();
      setLanguage(next);
      await targetPlayer.seekTo(target);
      if (wasPlaying && alive.current && focused.current) targetPlayer.play();
    } catch { /* Navigation can release the player during a seek. */ }
    finally { if (alive.current) setSwitching(false); }
  };
  const toggle = async () => { try { if (status.playing) player.pause(); else { if (status.didJustFinish || time >= durations[language] - 0.2) await player.seekTo(0); if (alive.current && focused.current) player.play(); } } catch { /* The screen may have closed during playback changes. */ } };
  const tap = (x: number, y: number, trigger: number) => { const age = time - trigger; if (age < 0 || age > 0.85) return null; const size = (28 + age * 75) * scale; return <View pointerEvents="none" style={{ position:'absolute', left:x*scale-size/2, top:y*scale-size/2, width:size, height:size, borderRadius:size/2, borderWidth:3*scale, borderColor:`rgba(15,105,50,${0.85*(1-age/0.85)})`, backgroundColor:'rgba(15,105,50,0.15)' }} />; };
  const points = [[540,1280],[0,0],[370,1370],[360,580],[370,750],[370,1410],[370,1390],[370,1500],[505,520],[370,870],[370,1065],[375,975],[460,1515],[270,650],[380,1100],[0,0]];
  const tapAt = index < 15 && index !== 1 ? (times[index + 1] ?? duration) - 1 : -10;
  return <TrainingPlayerLayout onBack={onBack} title={t('captain.trainingRideEarnings')} fullScreen={fullScreen} setFullScreen={setFullScreen}
    languages={<View style={styles.languages}>{(['en','te'] as const).map(lang => <Pressable key={lang} accessibilityRole="button" accessibilityState={{ selected: language === lang, disabled: switching || !(lang === 'en' ? enStatus.isLoaded : teStatus.isLoaded) }} disabled={switching || !(lang === 'en' ? enStatus.isLoaded : teStatus.isLoaded)} onPress={() => { void switchLanguage(lang); }} style={[styles.language, language === lang && styles.languageActive]}><Text style={[styles.languageText, language === lang && styles.languageTextActive]}>{lang === 'en' ? 'English' : 'తెలుగు'}</Text></Pressable>)}</View>}
    visual={<View style={[styles.preview, { width:frameWidth, height:frameWidth*16/9 }]}>
      <ImageBackground source={images[language][index]} resizeMode="stretch" style={{ width:imageWidth, height:imageWidth*1600/738, overflow:'hidden' }}>
        {tap(points[index][0], points[index][1], tapAt)}
      </ImageBackground>
    </View>}
    progress={<View accessibilityRole="adjustable" accessibilityLabel={t('captain.trainingProgress')} accessibilityValue={{ min: 0, max: Math.round(duration), now: Math.round(time), text: `${clock(time)} / ${clock(duration)}` }} accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]} onAccessibilityAction={event => { const delta = event.nativeEvent.actionName === 'increment' ? 10 : -10; if (time + delta >= duration - 0.2) void recordCompletion(); void player.seekTo(Math.max(0, Math.min(duration, time + delta))).catch(() => undefined); }} onLayout={event => { progressWidth.current = event.nativeEvent.layout.width; }} onStartShouldSetResponder={() => status.isLoaded && !switching} onMoveShouldSetResponder={() => status.isLoaded && !switching} onResponderGrant={event => seekFromX(event.nativeEvent.locationX)} onResponderMove={event => seekFromX(event.nativeEvent.locationX)} onResponderRelease={finishScrub} onResponderTerminate={() => { scrubValue.current = null; setScrubTime(null); }} style={styles.progressTouch}>
      <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${Math.max(0, Math.min(100, time / duration * 100))}%` }]} /><View style={[styles.progressThumb, { left: `${Math.max(0, Math.min(100, time / duration * 100))}%` }]} /></View>
    </View>}
    controls={<View style={styles.controls}><Pressable accessibilityRole="button" accessibilityLabel={status.playing ? t('captain.trainingPause') : t('captain.trainingPlay')} disabled={!status.isLoaded || switching} onPress={() => { void toggle(); }} style={styles.controlButton}><Text style={styles.controlText}>{status.playing ? t('captain.trainingPause') : t('captain.trainingPlay')}</Text></Pressable><Text style={styles.time}>{clock(time)} / {clock(duration)}</Text><Pressable accessibilityRole="button" onPress={() => { void player.seekTo(0).catch(() => undefined); }} style={styles.restart}><Text style={styles.restartText}>{t('captain.trainingRestart')}</Text></Pressable></View>}
  />;
}
const styles=StyleSheet.create({ listRow:{backgroundColor:colors.surface,borderColor:colors.border,borderWidth:1,borderRadius:16,padding:16,flexDirection:'row',alignItems:'center',gap:14},playIcon:{height:44,width:44,borderRadius:22,alignItems:'center',justifyContent:'center',backgroundColor:colors.primaryLight},playIconText:{color:colors.primary,fontSize:18},listTitle:{fontFamily:fontFamilyBold,fontSize:17,color:colors.textPrimary,flex:1},chevron:{fontSize:26,color:colors.textMuted},languages:{flexDirection:'row',gap:10},language:{flex:1,paddingVertical:10,alignItems:'center',borderRadius:24,borderColor:colors.primary,borderWidth:1,backgroundColor:colors.surface},languageActive:{backgroundColor:colors.primary},languageText:{fontFamily:fontFamilyBold,color:colors.primary,fontSize:15},languageTextActive:{color:colors.textOnPrimary},progressTouch:{height:36,justifyContent:'center'},progressTrack:{height:5,borderRadius:3,backgroundColor:colors.border},progressFill:{height:5,borderRadius:3,backgroundColor:colors.primary},progressThumb:{position:'absolute',top:-5,marginLeft:-7,width:15,height:15,borderRadius:8,backgroundColor:colors.primary},preview:{alignSelf:'center',alignItems:'center',justifyContent:'space-around',backgroundColor:'#eaf8ed',borderRadius:12,overflow:'hidden'},previewBrand:{color:'#208d4b',fontFamily:fontFamilyBold,textAlign:'center'},caption:{width:'87%',height:'9%',borderRadius:10,backgroundColor:'#164b30',alignItems:'center',justifyContent:'center',paddingHorizontal:8},captionTitle:{fontFamily:fontFamilyBold,color:'white',textAlign:'center'},captionSubtitle:{fontFamily,color:'#d6eddd',textAlign:'center',marginTop:3},controls:{flexDirection:'row',alignItems:'center',gap:12},controlButton:{backgroundColor:colors.primary,borderRadius:24,paddingHorizontal:22,paddingVertical:12},controlText:{fontFamily:fontFamilyBold,color:colors.textOnPrimary},time:{fontFamily,color:colors.textSecondary,flex:1,textAlign:'center'},restart:{padding:10},restartText:{fontFamily:fontFamilyBold,color:colors.primary} });
