import { useRecordTrainingCompletion, getTrainingCompletion, type TrainingVideo } from '../../services/captainTraining';
import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { ImageBackground, Pressable, StyleSheet, Text, useWindowDimensions, View, type ImageSourcePropType } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useTranslation } from 'react-i18next';
import { ScreenShell } from '../../components/ScreenShell';
import { TrainingPlayerLayout } from './TrainingPlayerLayout';
import { colors, fontFamily, fontFamilyBold } from '../../theme';
import type { AppLanguage } from '../../i18n/createI18n';

const scenes: { time: number; image: ImageSourcePropType }[] = [
  { time: 0, image: require('../../../assets/training/01-signup.png') },
  { time: 15, image: require('../../../assets/training/02-otp.png') },
  { time: 26, image: require('../../../assets/training/03-profile.png') },
  { time: 43, image: require('../../../assets/training/05-documents.png') },
  { time: 59, image: require('../../../assets/training/06-upload-choice.png') },
  { time: 68, image: require('../../../assets/training/07-documents-complete.png') },
  { time: 71, image: require('../../../assets/training/08-payout.png') },
  { time: 92, image: require('../../../assets/training/09-upi.png') },
  { time: 106, image: require('../../../assets/training/10-review.png') },
];
const durations = { en: 124.212, te: 120.529 };
const starts = (lang: AppLanguage) => scenes.map(s => lang === 'en' ? s.time : Math.round(s.time * durations.te / durations.en));
const clock = (value: number) => `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, '0')}`;

export function TrainingVideosScreen({ onBack, onOpen, onOpenGoOnline, onOpenRideEarnings }: { onBack: () => void; onOpen: () => void; onOpenGoOnline: () => void; onOpenRideEarnings: () => void }) {
  const { t } = useTranslation();
  const [completed, setCompleted] = useState<TrainingVideo[]>([]);
  useFocusEffect(useCallback(() => { let active = true; void getTrainingCompletion().then(rows => { if (active) setCompleted(rows); }).catch(() => undefined); return () => { active = false; }; }, []));
  return <ScreenShell back={onBack} title={t('captain.trainingVideos')}><Text style={styles.listTitle}>{t('captain.trainingRequiredMessage')}</Text><Pressable accessibilityRole="button" onPress={onOpen} style={styles.listRow}><View style={styles.playIcon}><Text style={styles.playIconText}>▶</Text></View><Text style={styles.listTitle}>{t('captain.trainingOnboarding')}</Text><Text style={styles.chevron}>{completed.includes('onboarding') ? '✓' : '›'}</Text></Pressable><Pressable accessibilityRole="button" onPress={onOpenGoOnline} style={styles.listRow}><View style={styles.playIcon}><Text style={styles.playIconText}>▶</Text></View><Text style={styles.listTitle}>{t('captain.trainingGoOnline')}</Text><Text style={styles.chevron}>{completed.includes('go_online') ? '✓' : '›'}</Text></Pressable><Pressable accessibilityRole="button" onPress={onOpenRideEarnings} style={styles.listRow}><View style={styles.playIcon}><Text style={styles.playIconText}>▶</Text></View><Text style={styles.listTitle}>{t('captain.trainingRideEarnings')}</Text><Text style={styles.chevron}>{completed.includes('ride_earnings') ? '✓' : '›'}</Text></Pressable></ScreenShell>;
}

export function OnboardingTrainingScreen({ onBack }: { onBack: () => void }) {
  const { t, i18n } = useTranslation();
  const [language, setLanguage] = useState<AppLanguage>(i18n.language === 'te' ? 'te' : 'en');
  const [switching, setSwitching] = useState(false);
  const [fullScreen, setFullScreen] = useState(false);
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const scrubValue = useRef<number | null>(null);
  const progressWidth = useRef(0);
  const { width, height } = useWindowDimensions();
  const imageWidth = fullScreen ? Math.min(width, height * 738 / 1600) : Math.min(width - 40, Math.max(200, (height - 310) * 738 / 1600), 340);
  const scale = imageWidth / 738;
  const en = useAudioPlayer(require('../../../assets/training/onboarding-en.mp3'), { updateInterval: 150 });
  const te = useAudioPlayer(require('../../../assets/training/onboarding-te.mp3'), { updateInterval: 150 });
  const enStatus = useAudioPlayerStatus(en); const teStatus = useAudioPlayerStatus(te);
  const player = language === 'en' ? en : te; const status = language === 'en' ? enStatus : teStatus;
  const recordCompletion = useRecordTrainingCompletion('onboarding', Boolean(status.didJustFinish), t('captain.trainingSaveFailed'));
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
  const at = (x: number, y: number, w: number, h: number) => ({ position: 'absolute' as const, left: x * scale, top: y * scale, width: w * scale, height: h * scale });
  const field = (x: number, y: number, w: number, h: number, value: string, start: number, center = false, background = '#f0faf4') => local >= start ? <View style={[at(x,y,w,h), { backgroundColor: background, borderRadius: 16 * scale, justifyContent: 'center', paddingHorizontal: 24 * scale }]}><Text numberOfLines={1} style={{ color: '#202b25', fontSize: 33 * scale, textAlign: center ? 'center' : 'left' }}>{value.slice(0, Math.max(0, Math.floor((local-start)*22)))}</Text></View> : null;
  const tap = (x: number, y: number, start: number) => { const age = local-start; if (age < 0 || age > 0.6) return null; const size = (28+age*100)*scale; return <View pointerEvents="none" style={{ position:'absolute', left: x*scale-size/2, top:y*scale-size/2, width:size, height:size, borderRadius:size/2, borderWidth:3*scale, borderColor:`rgba(15,105,50,${0.85*(1-age/0.6)})`, backgroundColor:'rgba(15,105,50,0.15)' }} />; };
  return <TrainingPlayerLayout onBack={onBack} title={t('captain.trainingOnboarding')} fullScreen={fullScreen} setFullScreen={setFullScreen}
    languages={<View style={styles.languages}>{(['en','te'] as const).map(lang => <Pressable key={lang} accessibilityRole="button" accessibilityState={{ selected: language === lang, disabled: switching || !(lang === 'en' ? enStatus.isLoaded : teStatus.isLoaded) }} disabled={switching || !(lang === 'en' ? enStatus.isLoaded : teStatus.isLoaded)} onPress={() => { void switchLanguage(lang); }} style={[styles.language, language === lang && styles.languageActive]}><Text style={[styles.languageText, language === lang && styles.languageTextActive]}>{lang === 'en' ? 'English' : 'తెలుగు'}</Text></Pressable>)}</View>}
    visual={<ImageBackground source={scenes[index].image} resizeMode="stretch" style={{ width:imageWidth, height:imageWidth*1600/738, alignSelf:'center', overflow:'hidden', borderRadius:12 }}>
      {index === 0 && <>{field(66,501,604,93,'9000000000',4.3)}{local > 4.8 && <View style={[at(29,660,680,103), { borderRadius:52*scale, backgroundColor:'#43c76d', alignItems:'center', justifyContent:'center' }]}><Text style={{ color:'white', fontSize:29*scale, fontWeight:'700' }}>Get OTP</Text></View>}{tap(535,270,2)}{tap(260,550,4)}{tap(368,715,6)}</>}
      {index === 1 && <><View style={[at(64,347,607,95), { backgroundColor:'#f0faf4', borderRadius:18*scale }]} />{field(64,347,607,95,'1 2 3 4 5 6',1.3,true)}{tap(365,395,1)}{tap(368,560,3)}</>}
      {index === 2 && <>{field(69,451,600,80,'Demo Captain',1.3,false,'white')}{local > 4.7 && <View style={[at(66,773,292,147), { borderRadius:20*scale, backgroundColor:'#e5f6ea', borderWidth:2*scale, borderColor:'#55bb79', alignItems:'center', justifyContent:'center' }]}><Text style={{fontSize:36*scale}}>🏍️</Text><Text style={{fontSize:25*scale,color:'#50b875'}}>Bike</Text></View>}{field(69,1007,600,80,'AP00AB1234',6.3,false,'white')}{tap(180,490,1)}{tap(520,650,3)}{tap(210,840,4.5)}{tap(180,1045,6)}{tap(370,1205,8)}</>}
      {index === 3 && tap(170,503,5)}{index === 4 && tap(370,787,2)}{index === 5 && tap(370,1125,2)}{index === 6 && tap(525,465,2)}{index === 7 && tap(368,790,3)}{index === 8 && tap(368,738,4)}
    </ImageBackground>}
    progress={<View accessibilityRole="adjustable" accessibilityLabel={t('captain.trainingProgress')} accessibilityValue={{ min: 0, max: Math.round(duration), now: Math.round(time), text: `${clock(time)} / ${clock(duration)}` }} accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]} onAccessibilityAction={event => { const delta = event.nativeEvent.actionName === 'increment' ? 10 : -10; if (time + delta >= duration - 0.2) void recordCompletion(); void player.seekTo(Math.max(0, Math.min(duration, time + delta))).catch(() => undefined); }} onLayout={event => { progressWidth.current = event.nativeEvent.layout.width; }} onStartShouldSetResponder={() => status.isLoaded && !switching} onMoveShouldSetResponder={() => status.isLoaded && !switching} onResponderGrant={event => seekFromX(event.nativeEvent.locationX)} onResponderMove={event => seekFromX(event.nativeEvent.locationX)} onResponderRelease={finishScrub} onResponderTerminate={() => { scrubValue.current = null; setScrubTime(null); }} style={styles.progressTouch}>
      <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${Math.max(0, Math.min(100, time / duration * 100))}%` }]} /><View style={[styles.progressThumb, { left: `${Math.max(0, Math.min(100, time / duration * 100))}%` }]} /></View>
    </View>}
    controls={<View style={styles.controls}><Pressable accessibilityRole="button" accessibilityLabel={status.playing ? t('captain.trainingPause') : t('captain.trainingPlay')} disabled={!status.isLoaded || switching} onPress={() => { void toggle(); }} style={styles.controlButton}><Text style={styles.controlText}>{status.playing ? t('captain.trainingPause') : t('captain.trainingPlay')}</Text></Pressable><Text style={styles.time}>{clock(time)} / {clock(duration)}</Text><Pressable accessibilityRole="button" onPress={() => { void player.seekTo(0).catch(() => undefined); }} style={styles.restart}><Text style={styles.restartText}>{t('captain.trainingRestart')}</Text></Pressable></View>}
  />;
}
const styles=StyleSheet.create({ listRow:{backgroundColor:colors.surface,borderColor:colors.border,borderWidth:1,borderRadius:16,padding:16,flexDirection:'row',alignItems:'center',gap:14},playIcon:{height:44,width:44,borderRadius:22,alignItems:'center',justifyContent:'center',backgroundColor:colors.primaryLight},playIconText:{color:colors.primary,fontSize:18},listTitle:{fontFamily:fontFamilyBold,fontSize:17,color:colors.textPrimary,flex:1},chevron:{fontSize:26,color:colors.textMuted},languages:{flexDirection:'row',gap:10},language:{flex:1,paddingVertical:10,alignItems:'center',borderRadius:24,borderColor:colors.primary,borderWidth:1,backgroundColor:colors.surface},languageActive:{backgroundColor:colors.primary},languageText:{fontFamily:fontFamilyBold,color:colors.primary,fontSize:15},languageTextActive:{color:colors.textOnPrimary},progressTouch:{height:36,justifyContent:'center'},progressTrack:{height:5,borderRadius:3,backgroundColor:colors.border},progressFill:{height:5,borderRadius:3,backgroundColor:colors.primary},progressThumb:{position:'absolute',top:-5,marginLeft:-7,width:15,height:15,borderRadius:8,backgroundColor:colors.primary},controls:{flexDirection:'row',alignItems:'center',gap:12},controlButton:{backgroundColor:colors.primary,borderRadius:24,paddingHorizontal:22,paddingVertical:12},controlText:{fontFamily:fontFamilyBold,color:colors.textOnPrimary},time:{fontFamily,color:colors.textSecondary,flex:1,textAlign:'center'},restart:{padding:10},restartText:{fontFamily:fontFamilyBold,color:colors.primary} });
