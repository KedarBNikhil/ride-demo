import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronRight, Gift } from 'lucide-react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import { ScreenShell } from '../../components/ScreenShell';
import { supabase } from '../../lib/supabase';
import { colors, fontFamily, fontFamilyExtraBold, radii, shadows } from '../../theme';

type ReferralStatus = { code: string | null };
type Period = 'daily' | 'weekly' | 'monthly';
type Progress = {
  signup_eligible: boolean; signup_rides: number; signup_review_rides: number; signup_status: string | null;
  launch_eligible: boolean; launch_rides: number; launch_review_rides: number;
  launch_pending_paise: number; launch_approved_paise: number; launch_requested_paise: number; launch_paid_paise: number;
};

function ProgressBar({ value }: { value: number }) {
  return <View style={styles.track} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 10, now: Math.min(10, value) }}>
    <View style={[styles.fill, { width: `${Math.max(0, Math.min(10, value)) * 10}%` }]} />
  </View>;
}

export function CaptainIncentivesScreen({ onBack, onOpenReferral }: { onBack: () => void; onOpenReferral: () => void }) {
  const { t } = useTranslation();
  const [period, setPeriod] = useState<Period>('daily');
  const [progress, setProgress] = useState<Progress | null>(null);
  const [referrals, setReferrals] = useState<ReferralStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    if (!supabase) { setFailed(true); setLoading(false); return; }
    const [{ data, error }, referralResult] = await Promise.all([supabase.rpc('captain_offer_progress'), supabase.rpc('captain_referral_status')]);
    if (!referralResult.error) setReferrals(referralResult.data as ReferralStatus);
    if (error) { setFailed(true); setLoading(false); return; }
    setProgress(data as Progress); setFailed(false); setLoading(false);
  }, []);
  useFocusEffect(useCallback(() => { void load(); const timer = setInterval(() => void load(), 30000); return () => clearInterval(timer); }, [load]));
  const showSignup = !!progress?.signup_eligible;
  const showLaunch = period === 'daily' && !!progress?.launch_eligible;
  const signupStatus = progress?.signup_status;
  const rupees = (paise: number) => `₹${(Number(paise) || 0) / 100}`;
  return <ScreenShell back={onBack} title={t('captain.incentives.title')}>
    <View style={styles.content}>
      <Text style={styles.description}>{t('captain.incentives.description')}</Text>
      <View style={styles.filters}>
        {(['daily', 'weekly', 'monthly'] as const).map((value) => <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: period === value }} onPress={() => setPeriod(value)} style={[styles.filter, period === value && styles.selected]}>
          <Text style={[styles.filterText, period === value && styles.selectedText]}>{t(`captain.incentives.${value}`)}</Text>
        </Pressable>)}
      </View>
      {loading ? <ActivityIndicator color={colors.primaryDark} /> : failed ? <View style={styles.empty}><Text style={styles.emptyBody}>{t('captain.incentives.loadError')}</Text><Pressable accessibilityRole="button" onPress={() => { setLoading(true); void load(); }}><Text style={styles.link}>{t('captain.incentives.retry')}</Text></Pressable></View> : <>
        {referrals?.code && <Pressable accessibilityRole="button" accessibilityLabel={t('captain.incentives.referralTitle')} onPress={onOpenReferral} style={({ pressed }) => [styles.card, shadows.soft, pressed && styles.pressed]}>
          <View style={styles.row}><View style={styles.referralIcon}><Gift size={22} color={colors.primaryDark} /></View><View style={styles.referralHeading}><Text style={styles.title}>{t('captain.incentives.referralTitle')}</Text><Text style={styles.referralCaption}>{t('captain.incentives.referralCardCaption')}</Text></View><ChevronRight size={21} color={colors.textMuted} /></View>
          <Text style={styles.body}>{t('captain.incentives.referralDescription')}</Text>
        </Pressable>}
        {showSignup && progress && <View style={[styles.card, shadows.soft]}>
          <View style={styles.row}><Gift size={22} color={colors.primaryDark} /><Text style={styles.title}>{t('captain.incentives.signupTitle')}</Text><Text style={styles.tag}>{t('captain.incentives.ongoing')}</Text></View>
          <Text style={styles.body}>{t('captain.incentives.signupDescription')}</Text>
          <Text style={styles.value}>{t('captain.incentives.rideCount', { count: progress.signup_rides })}</Text>
          <ProgressBar value={progress.signup_rides} />
          <Text style={styles.note}>{signupStatus === 'under_review' ? t('captain.incentives.underReview') : signupStatus ? t(`captain.walletStatus.${signupStatus}`, { defaultValue: signupStatus }) : t('captain.incentives.notEarned')}</Text>
          {progress.signup_review_rides > 0 && <Text style={styles.note}>{t('captain.incentives.reviewRides', { count: progress.signup_review_rides })}</Text>}
        </View>}
        {showLaunch && progress && <View style={[styles.card, shadows.soft]}>
          <View style={styles.row}><Gift size={22} color={colors.primaryDark} /><Text style={styles.title}>{t('captain.incentives.launchTitle')}</Text></View>
          <Text style={styles.body}>{t('captain.incentives.launchDescription')}</Text>
          <Text style={styles.value}>{t('captain.incentives.rideCount', { count: progress.launch_rides })}</Text>
          <ProgressBar value={progress.launch_rides} />
          <Text style={styles.note}>{t('captain.incentives.pendingAmount', { amount: rupees(progress.launch_pending_paise) })}</Text>
          <Text style={styles.note}>{t('captain.incentives.availableAmount', { amount: rupees(progress.launch_approved_paise) })}</Text>
          {(progress.launch_requested_paise > 0 || progress.launch_paid_paise > 0) && <Text style={styles.note}>{t('captain.incentives.paidRequested', { amount: rupees(Number(progress.launch_requested_paise) + Number(progress.launch_paid_paise)) })}</Text>}
          {progress.launch_review_rides > 0 && <Text style={styles.note}>{t('captain.incentives.reviewRides', { count: progress.launch_review_rides })}</Text>}
        </View>}
        {!showSignup && !showLaunch && !referrals?.code && <View style={[styles.empty, shadows.soft]}><View style={styles.icon}><Gift size={26} color={colors.primaryDark} /></View><Text style={styles.emptyTitle}>{t('captain.incentives.noOffers')}</Text><Text style={styles.emptyBody}>{t('captain.incentives.noOffersBody')}</Text></View>}
      </>}
    </View>
  </ScreenShell>;
}

const styles = StyleSheet.create({
  content: { gap: 18, paddingTop: 10 }, description: { color: colors.textSecondary, fontFamily, fontSize: 14, lineHeight: 21 },
  filters: { flexDirection: 'row', backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radii.md, padding: 4 },
  filter: { flex: 1, minHeight: 42, alignItems: 'center', justifyContent: 'center', borderRadius: radii.md }, selected: { backgroundColor: colors.primaryDark },
  filterText: { color: colors.textSecondary, fontFamily, fontSize: 14, fontWeight: '700' }, selectedText: { color: colors.textOnPrimary },
  card: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radii.md, padding: 16, gap: 8 },
  pressed: { opacity: 0.75 }, referralIcon: { height: 42, width: 42, alignItems: 'center', justifyContent: 'center', borderRadius: radii.md, backgroundColor: colors.primaryLight }, referralHeading: { flex: 1, gap: 3 }, referralCaption: { color: colors.primaryDark, fontFamily, fontSize: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 }, title: { color: colors.textPrimary, fontFamily: fontFamilyExtraBold, fontSize: 16, flex: 1 },
  tag: { color: colors.primaryDark, fontFamily, fontSize: 12 }, body: { color: colors.textSecondary, fontFamily, fontSize: 14, lineHeight: 20 },
  value: { color: colors.textPrimary, fontFamily: fontFamilyExtraBold, fontSize: 18 }, track: { height: 8, borderRadius: 8, backgroundColor: colors.border, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 8, backgroundColor: colors.primaryDark }, note: { color: colors.textSecondary, fontFamily, fontSize: 13, lineHeight: 19 },
  empty: { alignItems: 'center', backgroundColor: colors.surface, borderRadius: radii.md, paddingHorizontal: 22, paddingVertical: 36, gap: 10 },
  icon: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg, borderRadius: radii.pill, height: 58, width: 58 },
  emptyTitle: { color: colors.textPrimary, fontFamily: fontFamilyExtraBold, fontSize: 17, textAlign: 'center' },
  emptyBody: { color: colors.textSecondary, fontFamily, fontSize: 14, lineHeight: 21, textAlign: 'center' }, link: { color: colors.primaryDark, fontFamily, fontSize: 14 },
});
