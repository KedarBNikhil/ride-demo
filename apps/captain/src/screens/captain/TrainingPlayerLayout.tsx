import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, Pressable, StatusBar, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Maximize, Minimize } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import { ScreenShell } from '../../components/ScreenShell';
import { colors } from '../../theme';

type Props = { title: string; onBack: () => void; fullScreen: boolean; setFullScreen: (value: boolean) => void; visual: React.ReactNode; languages: React.ReactNode; progress: React.ReactNode; controls: React.ReactNode };

export function TrainingPlayerLayout({ title, onBack, fullScreen, setFullScreen, visual, languages, progress, controls }: Props) {
  const { t } = useTranslation();
  const [showControls, setShowControls] = useState(true);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearTimer = useCallback(() => { if (hideTimer.current) clearTimeout(hideTimer.current); hideTimer.current = null; }, []);
  const scheduleHide = useCallback(() => { clearTimer(); hideTimer.current = setTimeout(() => setShowControls(false), 4000); }, [clearTimer]);
  useEffect(() => { if (fullScreen) { setShowControls(true); scheduleHide(); } else clearTimer(); return clearTimer; }, [fullScreen, scheduleHide, clearTimer]);
  const exit = () => { clearTimer(); setFullScreen(false); };
  const toggleControls = () => { if (showControls) { clearTimer(); setShowControls(false); } else { setShowControls(true); scheduleHide(); } };
  const icon = (active: boolean) => <Pressable accessibilityRole="button" accessibilityLabel={t(active ? 'captain.trainingExitFullScreen' : 'captain.trainingFullScreen')} onPress={active ? exit : () => setFullScreen(true)} hitSlop={10} style={styles.iconButton}>{active ? <Minimize size={24} color={colors.textPrimary} /> : <Maximize size={24} color={colors.textPrimary} />}</Pressable>;
  return <>
    <ScreenShell back={onBack} title={title}>{!fullScreen && <>{languages}{visual}{progress}<View style={styles.row}><View style={styles.controlArea}>{controls}</View>{icon(false)}</View></>}</ScreenShell>
    <Modal visible={fullScreen} animationType="fade" presentationStyle="fullScreen" statusBarTranslucent navigationBarTranslucent onRequestClose={exit}>
      {fullScreen && <StatusBar hidden />}
      <View style={styles.stage}>
        <View pointerEvents="none" style={styles.visual}>{fullScreen && visual}</View>
        <Pressable accessibilityRole="button" accessibilityLabel={t('captain.trainingShowControls')} onPress={toggleControls} style={StyleSheet.absoluteFill} />
        {showControls && <SafeAreaView pointerEvents="box-none" style={StyleSheet.absoluteFill} edges={['top', 'bottom', 'left', 'right']}>
          <View pointerEvents="box-none" style={styles.overlay}>
            <View style={styles.topControls} onTouchStart={clearTimer} onTouchEnd={scheduleHide}><View style={styles.controlArea}>{languages}</View>{icon(true)}</View>
            <View style={styles.bottomControls} onTouchStart={clearTimer} onTouchEnd={scheduleHide}>{progress}{controls}</View>
          </View>
        </SafeAreaView>}
      </View>
    </Modal>
  </>;
}
const styles = StyleSheet.create({
  stage: { flex: 1, backgroundColor: '#eaf8ed' },
  visual: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  overlay: { flex: 1, justifyContent: 'space-between' },
  topControls: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: 'rgba(255,255,255,0.93)' },
  bottomControls: { paddingHorizontal: 16, paddingBottom: 12, paddingTop: 4, backgroundColor: 'rgba(255,255,255,0.93)' },
  row: { flexDirection: 'row', alignItems: 'center' }, controlArea: { flex: 1 }, iconButton: { padding: 9 },
});
