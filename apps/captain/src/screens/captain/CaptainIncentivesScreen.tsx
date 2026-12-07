import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Gift } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import { ScreenShell } from '../../components/ScreenShell';
import { colors, fontFamily, fontFamilyExtraBold, radii, shadows } from '../../theme';

type Period = 'daily' | 'weekly' | 'monthly';

export function CaptainIncentivesScreen({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();
  const [period, setPeriod] = useState<Period>('daily');
  return <ScreenShell back={onBack} title={t('captain.incentives.title')}>
    <View style={styles.content}>
      <Text style={styles.description}>{t('captain.incentives.description')}</Text>
      <View style={styles.filters}>
        {(['daily', 'weekly', 'monthly'] as const).map((value) => <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: period === value }} onPress={() => setPeriod(value)} style={[styles.filter, period === value && styles.selected]}>
          <Text style={[styles.filterText, period === value && styles.selectedText]}>{t(`captain.incentives.${value}`)}</Text>
        </Pressable>)}
      </View>
      <View style={[styles.empty, shadows.soft]}><View style={styles.icon}><Gift size={26} color={colors.primaryDark} /></View><Text style={styles.emptyTitle}>{t('captain.incentives.comingSoon')}</Text><Text style={styles.emptyBody}>{t('captain.incentives.comingSoonBody')}</Text></View>
    </View>
  </ScreenShell>;
}

const styles = StyleSheet.create({
  content: { gap: 18, paddingTop: 10 },
  description: { color: colors.textSecondary, fontFamily, fontSize: 14, lineHeight: 21 },
  filters: { flexDirection: 'row', backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radii.md, padding: 4 },
  filter: { flex: 1, minHeight: 42, alignItems: 'center', justifyContent: 'center', borderRadius: radii.md },
  selected: { backgroundColor: colors.primaryDark },
  filterText: { color: colors.textSecondary, fontFamily, fontSize: 14, fontWeight: '700' },
  selectedText: { color: colors.textOnPrimary },
  empty: { alignItems: 'center', backgroundColor: colors.surface, borderRadius: radii.md, paddingHorizontal: 22, paddingVertical: 36, gap: 10 },
  icon: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg, borderRadius: radii.pill, height: 58, width: 58 },
  emptyTitle: { color: colors.textPrimary, fontFamily: fontFamilyExtraBold, fontSize: 17, textAlign: 'center' },
  emptyBody: { color: colors.textSecondary, fontFamily, fontSize: 14, lineHeight: 21, textAlign: 'center' },
});
