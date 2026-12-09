import { useRecordTrainingCompletion } from '../../services/captainTraining';
import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { ImageBackground, Pressable, StyleSheet, Text, useWindowDimensions, View, type ImageSourcePropType } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useTranslation } from 'react-i18next';
import { TrainingPlayerLayout } from './TrainingPlayerLayout';
import { colors, fontFamily, fontFamilyBold } from '../../theme';
import type { AppLanguage } from '../../i18n/createI18n';

const english = [0, 5, 9, 14, 18, 23, 30, 39, 45, 49].map(x => x * 107.2326 / 52);
const telugu = [0, 10, 18, 35, 44, 52, 60, 73, 80, 97];
const durations = { en: 107.2326, te: 100.6759 };
const starts = (lang: AppLanguage) => lang === 'en' ? english : telugu;
const clock = (value: number) => `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, '0')}`;
const images: Record<AppLanguage, ImageSourcePropType[]> = {
  en: [require('../../../assets/training/go-online/en-offline.png'), require('../../../assets/training/go-online/settings-off.png'), require('../../../assets/training/go-online/settings-on.png'), require('../../../assets/training/go-online/en-offline.png'), require('../../../assets/training/go-online/accuracy.png'), require('../../../assets/training/go-online/en-online.png'), require('../../../assets/training/go-online/en-request.png'), require('../../../assets/training/go-online/en-request.png'), require('../../../assets/training/go-online/en-online.png'), require('../../../assets/training/go-online/en-offline.png')],
  te: [require('../../../assets/training/go-online/te-offline.png'), require('../../../assets/training/go-online/settings-off.png'), require('../../../assets/training/go-online/settings-on.png'), require('../../../assets/training/go-online/te-offline.png'), require('../../../assets/training/go-online/accuracy.png'), require('../../../assets/training/go-online/te-online.png'), require('../../../assets/training/go-online/te-request.png'), require('../../../assets/training/go-online/te-request.png'), require('../../../assets/training/go-online/te-online.png'), require('../../../assets/training/go-online/te-offline.png')],
};
const captions = {
  en: [['Get ready to receive ride requests','Start on your Captain home screen'],['Turn on mobile data','Keep a strong, stable internet connection'],["Turn on your phone’s location",'Follow any location permission prompts'],['Tap Go online','Return to the Sawaari Captain app'],['Turn on location accuracy if asked','Follow the instructions on your phone'],["You’re online and ready",'Keep internet and location switched on'],['Review the new ride request','Check fare, pickup, drop and distance'],['Tap Accept ride to take the trip','Respond before the timer runs out'],["Later, tap Go offline when you’re done",'Return to Home to stop new requests'],["You’re all set!",'Thank you for being a Sawaari Captain']],
  te: [['రైడ్ రిక్వెస్ట్‌లకు సిద్ధం అవ్వండి','కెప్టెన్ హోమ్ స్క్రీన్‌ను తెరవండి'],['మొబైల్ డేటా ఆన్ చేయండి','మంచి ఇంటర్నెట్ కనెక్షన్ ఉంచండి'],['ఫోన్‌లో లొకేషన్ ఆన్ చేయండి','లొకేషన్ అనుమతులు ఇవ్వండి'],['ఆన్‌లైన్‌కు వెళ్లండి నొక్కండి','సవారీ కెప్టెన్ యాప్‌కు తిరిగి రండి'],['అడిగితే లొకేషన్ అక్యూరసీ ఆన్ చేయండి','ఫోన్‌లో సూచనలను పాటించండి'],['మీరు ఆన్‌లైన్‌లో ఉన్నారు','ఇంటర్నెట్, లొకేషన్ ఆన్‌లో ఉంచండి'],['కొత్త రైడ్ వివరాలను చూసుకోండి','ఛార్జీ, పికప్, డ్రాప్, దూరం చూడండి'],['రైడ్ అంగీకరించండి నొక్కండి','టైమర్ పూర్తయ్యేలోపు స్పందించండి'],['పూర్తయిన తర్వాత ఆఫ్‌లైన్‌కు వెళ్లండి','హోమ్ స్క్రీన్‌లో బటన్ నొక్కండి'],['మీరు సిద్ధంగా ఉన్నారు!','సవారీ కెప్టెన్‌కు ధన్యవాదాలు']],
};

export function GoOnlineTrainingScreen({ onBack }: { onBack: () => void }) {
  const { t, i18n } = useTranslation();
  const [language, setLanguage] = useState<AppLanguage>(i18n.language === 'te' ? 'te' : 'en');
  const [switching, setSwitching] = useState(false);
  const [fullScreen, setFullScreen] = useState(false);
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const scrubValue = useRef<number | null>(null);
  const progressWidth = useRef(0);
  const { width, height } = useWindowDimensions();
  const frameWidth = fullScreen ? Math.min(width, height * 9 / 16) : Math.min(width - 40, Math.max(200, (height - 310) * 9 / 16), 340);
  const imageWidth = frameWidth * 0.661;
  const scale = imageWidth / 738;
  const en = useAudioPlayer(require('../../../assets/training/go-online/en.mp3'), { updateInterval: 150 });
  const te = useAudioPlayer(require('../../../assets/training/go-online/te.mp3'), { updateInterval: 150 });
  const enStatus = useAudioPlayerStatus(en); const teStatus = useAudioPlayerStatus(te);
  const player = language === 'en' ? en : te; const status = language === 'en' ? enStatus : teStatus;
  const recordCompletion = useRecordTrainingCompletion('go_online', Boolean(status.didJustFinish), t('captain.trainingSaveFailed'));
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
  const k = 107.2326 / 52;
  const taps = language === 'en' ? [7.5*k,10.2*k,16*k,20.3*k,41.5*k,47*k] : [14,21,38,47,76,93];
  const countdown = Math.max(1, 20 - Math.floor((time - times[6]) / (language === 'en' ? k : 1)));
  return <TrainingPlayerLayout onBack={onBack} title={t('captain.trainingGoOnline')} fullScreen={fullScreen} setFullScreen={setFullScreen}
    languages={<View style={styles.languages}>{(['en','te'] as const).map(lang => <Pressable key={lang} accessibilityRole="button" accessibilityState={{ selected: language === lang, disabled: switching || !(lang === 'en' ? enStatus.isLoaded : teStatus.isLoaded) }} disabled={switching || !(lang === 'en' ? enStatus.isLoaded : teStatus.isLoaded)} onPress={() => { void switchLanguage(lang); }} style={[styles.language, language === lang && styles.languageActive]}><Text style={[styles.languageText, language === lang && styles.languageTextActive]}>{lang === 'en' ? 'English' : 'తెలుగు'}</Text></Pressable>)}</View>}
    visual={<View style={[styles.preview, { width:frameWidth, height:frameWidth*16/9 }]}>
      <Text numberOfLines={1} style={[styles.previewBrand,{fontSize:frameWidth*0.024}]}>{language === 'en' ? 'SAWAARI CAPTAIN  •  TRAINING PREVIEW' : 'సవారీ కెప్టెన్  •  శిక్షణ వీడియో'}</Text>
      <ImageBackground source={images[language][index]} resizeMode="stretch" style={{ width:imageWidth, height:imageWidth*1600/738, overflow:'hidden' }}>
        {(index === 6 || index === 7) && <View style={{position:'absolute',left:596*scale,top:887*scale,width:100*scale,height:107*scale,borderRadius:18*scale,backgroundColor:'#ffe9dd',alignItems:'center',justifyContent:'center'}}><Text style={{color:'#b74816',fontWeight:'800',fontSize:32*scale}}>{countdown}</Text><Text style={{color:'#b74816',fontWeight:'700',fontSize:20*scale}}>{language === 'en' ? 'sec' : 'సె'}</Text></View>}
        {index===1 && tap(605,320,taps[0])}{index===2 && tap(448,445,taps[1])}{index===3 && tap(368,1200,taps[2])}{index===4 && tap(548,1114,taps[3])}{index===7 && tap(537,language === 'en' ? 1325 : 1340,taps[4])}{index===8 && tap(365,1200,taps[5])}
      </ImageBackground>
      <View style={styles.caption}><Text numberOfLines={2} adjustsFontSizeToFit style={[styles.captionTitle,{fontSize:frameWidth*0.032}]}>{captions[language][index][0]}</Text><Text numberOfLines={2} adjustsFontSizeToFit style={[styles.captionSubtitle,{fontSize:frameWidth*0.023}]}>{captions[language][index][1]}</Text></View>
    </View>}
    progress={<View accessibilityRole="adjustable" accessibilityLabel={t('captain.trainingProgress')} accessibilityValue={{ min: 0, max: Math.round(duration), now: Math.round(time), text: `${clock(time)} / ${clock(duration)}` }} accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]} onAccessibilityAction={event => { const delta = event.nativeEvent.actionName === 'increment' ? 10 : -10; if (time + delta >= duration - 0.2) void recordCompletion(); void player.seekTo(Math.max(0, Math.min(duration, time + delta))).catch(() => undefined); }} onLayout={event => { progressWidth.current = event.nativeEvent.layout.width; }} onStartShouldSetResponder={() => status.isLoaded && !switching} onMoveShouldSetResponder={() => status.isLoaded && !switching} onResponderGrant={event => seekFromX(event.nativeEvent.locationX)} onResponderMove={event => seekFromX(event.nativeEvent.locationX)} onResponderRelease={finishScrub} onResponderTerminate={() => { scrubValue.current = null; setScrubTime(null); }} style={styles.progressTouch}>
      <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${Math.max(0, Math.min(100, time / duration * 100))}%` }]} /><View style={[styles.progressThumb, { left: `${Math.max(0, Math.min(100, time / duration * 100))}%` }]} /></View>
    </View>}
    controls={<View style={styles.controls}><Pressable accessibilityRole="button" accessibilityLabel={status.playing ? t('captain.trainingPause') : t('captain.trainingPlay')} disabled={!status.isLoaded || switching} onPress={() => { void toggle(); }} style={styles.controlButton}><Text style={styles.controlText}>{status.playing ? t('captain.trainingPause') : t('captain.trainingPlay')}</Text></Pressable><Text style={styles.time}>{clock(time)} / {clock(duration)}</Text><Pressable accessibilityRole="button" onPress={() => { void player.seekTo(0).catch(() => undefined); }} style={styles.restart}><Text style={styles.restartText}>{t('captain.trainingRestart')}</Text></Pressable></View>}
  />;
}
const styles=StyleSheet.create({ listRow:{backgroundColor:colors.surface,borderColor:colors.border,borderWidth:1,borderRadius:16,padding:16,flexDirection:'row',alignItems:'center',gap:14},playIcon:{height:44,width:44,borderRadius:22,alignItems:'center',justifyContent:'center',backgroundColor:colors.primaryLight},playIconText:{color:colors.primary,fontSize:18},listTitle:{fontFamily:fontFamilyBold,fontSize:17,color:colors.textPrimary,flex:1},chevron:{fontSize:26,color:colors.textMuted},languages:{flexDirection:'row',gap:10},language:{flex:1,paddingVertical:10,alignItems:'center',borderRadius:24,borderColor:colors.primary,borderWidth:1,backgroundColor:colors.surface},languageActive:{backgroundColor:colors.primary},languageText:{fontFamily:fontFamilyBold,color:colors.primary,fontSize:15},languageTextActive:{color:colors.textOnPrimary},progressTouch:{height:36,justifyContent:'center'},progressTrack:{height:5,borderRadius:3,backgroundColor:colors.border},progressFill:{height:5,borderRadius:3,backgroundColor:colors.primary},progressThumb:{position:'absolute',top:-5,marginLeft:-7,width:15,height:15,borderRadius:8,backgroundColor:colors.primary},preview:{alignSelf:'center',alignItems:'center',justifyContent:'space-around',backgroundColor:'#eaf8ed',borderRadius:12,overflow:'hidden'},previewBrand:{color:'#208d4b',fontFamily:fontFamilyBold,textAlign:'center'},caption:{width:'87%',height:'9%',borderRadius:10,backgroundColor:'#164b30',alignItems:'center',justifyContent:'center',paddingHorizontal:8},captionTitle:{fontFamily:fontFamilyBold,color:'white',textAlign:'center'},captionSubtitle:{fontFamily,color:'#d6eddd',textAlign:'center',marginTop:3},controls:{flexDirection:'row',alignItems:'center',gap:12},controlButton:{backgroundColor:colors.primary,borderRadius:24,paddingHorizontal:22,paddingVertical:12},controlText:{fontFamily:fontFamilyBold,color:colors.textOnPrimary},time:{fontFamily,color:colors.textSecondary,flex:1,textAlign:'center'},restart:{padding:10},restartText:{fontFamily:fontFamilyBold,color:colors.primary} });
