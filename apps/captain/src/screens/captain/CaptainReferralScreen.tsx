import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import Constants from 'expo-constants';
import { Gift, Share2, UsersRound } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import { ScreenShell } from '../../components/ScreenShell';
import { supabase } from '../../lib/supabase';
import { colors, fontFamily, fontFamilyExtraBold, radii, shadows } from '../../theme';

const CAPTAIN_PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.nandyalride.captain';

type Referral = { name: string | null; status: string; eligible_rides: number; review_rides: number; credit_status: string | null };
type ReferralStatus = { code: string | null; referrals: Referral[] };

export function CaptainReferralScreen({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();
  const [data, setData] = useState<ReferralStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    if (!supabase) { setFailed(true); setLoading(false); return; }
    const result = await supabase.rpc('captain_referral_status');
    if (result.error) setFailed(true);
    else { setData(result.data as ReferralStatus); setFailed(false); }
    setLoading(false);
  }, []);
  useFocusEffect(useCallback(() => { void load(); const timer = setInterval(() => void load(), 30000); return () => clearInterval(timer); }, [load]));

  return <ScreenShell back={onBack} title={t('captain.incentives.referralTitle')}>
    <View style={styles.content}>
      {loading ? <ActivityIndicator color={colors.primaryDark} /> : failed || !data ? <View style={styles.empty}>
        <Text style={styles.body}>{t('captain.incentives.loadError')}</Text>
        <Pressable accessibilityRole="button" onPress={() => { setLoading(true); void load(); }}><Text style={styles.link}>{t('captain.incentives.retry')}</Text></Pressable>
      </View> : <>
        <View style={[styles.hero, shadows.soft]}>
          <View style={styles.heroTop}><View style={styles.heroIcon}><Gift size={23} color={colors.primaryDark} /></View><View style={styles.heroHeading}><Text style={styles.heroTitle}>{t('captain.incentives.referralEarnTitle')}</Text><Text style={styles.body}>{t('captain.incentives.referralDescription')}</Text></View></View>
          {data.code && <View style={styles.codePanel}><View style={styles.codeContent}><Text style={styles.codeLabel}>{t('captain.incentives.referralYourCode')}</Text><Text selectable style={styles.code}>{data.code}</Text></View><Pressable accessibilityRole="button" onPress={() => void Share.share({ message: `${Constants.expoConfig?.extra?.appEnvironment === 'staging' ? `${t('captain.incentives.referralStagingNotice')}\n\n` : ''}${t('captain.incentives.referralShareMessage', { code: data.code })}\n\n${CAPTAIN_PLAY_STORE_URL}` })} style={styles.shareButton}><Share2 size={16} color={colors.textOnPrimary} /><Text style={styles.shareText}>{t('captain.incentives.referralShareShort')}</Text></Pressable></View>}
        </View>
        <View style={styles.sectionHeading}><UsersRound size={19} color={colors.primaryDark} /><Text style={styles.sectionTitle}>{t('captain.incentives.referralListTitle')}</Text><Text style={styles.count}>{data.referrals.length}</Text></View>
        {data.referrals.length === 0 ? <View style={[styles.empty, shadows.soft]}><Text style={styles.emptyTitle}>{t('captain.incentives.referralEmptyTitle')}</Text><Text style={styles.emptyBody}>{t('captain.incentives.referralEmptyBody')}</Text></View> : data.referrals.map((referral, index) => {
          const count = Math.max(0, Math.min(3, Number(referral.eligible_rides) || 0));
          const credited = ['approved', 'requested', 'paid'].includes(referral.credit_status ?? '');
          const held = referral.credit_status === 'pending';
          const rejected = referral.credit_status === 'rejected';
          const approved = referral.status === 'approved';
          const status = held ? t('captain.incentives.referralHeld') : rejected ? t('captain.incentives.referralBonusRejected') : credited ? t('captain.incentives.referralCredited') : approved ? t('captain.incentives.referralInProgress') : referral.status === 'rejected' ? t('captain.incentives.referralApplicationRejected') : t('captain.incentives.referralAwaitingApproval');
          return <View key={index} style={[styles.referralCard, shadows.soft]}>
            <View style={styles.referralHeader}><View style={styles.avatar}><Text style={styles.avatarText}>{(referral.name?.trim()?.[0] ?? 'C').toUpperCase()}</Text></View><View style={styles.person}><Text style={styles.personName}>{referral.name?.trim() || t('captain.incentives.referralUnnamed')}</Text><Text style={styles.personStatus}>{status}</Text></View>{credited && <View style={styles.creditedBadge}><Text style={styles.creditedText}>₹50</Text></View>}</View>
            {approved && <View style={styles.progressSection}><View style={styles.progressHeading}><Text style={styles.progressLabel}>{t('captain.incentives.referralEligibleRides')}</Text><Text style={styles.progressCount}>{count} / 3</Text></View><View style={styles.track} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 3, now: count }}><View style={[styles.fill, { width: `${count / 3 * 100}%` }]} /></View></View>}
            {Number(referral.review_rides) > 0 && !credited && <Text style={styles.reviewNote}>{t('captain.incentives.reviewRides', { count: referral.review_rides })}</Text>}
          </View>;
        })}
      </>}
    </View>
  </ScreenShell>;
}

const styles = StyleSheet.create({
  content: { gap: 16, paddingTop: 6 }, hero: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radii.lg, padding: 16, gap: 16 },
  heroTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 }, heroIcon: { width: 44, height: 44, borderRadius: radii.md, backgroundColor: colors.primaryLight, alignItems: 'center', justifyContent: 'center' }, heroHeading: { flex: 1, gap: 6 }, heroTitle: { fontFamily: fontFamilyExtraBold, color: colors.textPrimary, fontSize: 17 }, body: { fontFamily, color: colors.textSecondary, fontSize: 14, lineHeight: 21 },
  codePanel: { backgroundColor: colors.bg, borderRadius: radii.md, padding: 13, flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' }, codeContent: { flexGrow: 1, gap: 4 }, codeLabel: { fontFamily, color: colors.textSecondary, fontSize: 12 }, code: { fontFamily: fontFamilyExtraBold, color: colors.textPrimary, fontSize: 22, letterSpacing: 2 }, shareButton: { backgroundColor: colors.primaryDark, borderRadius: radii.md, minHeight: 44, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 }, shareText: { fontFamily: fontFamilyExtraBold, color: colors.textOnPrimary, fontSize: 14 },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 3 }, sectionTitle: { fontFamily: fontFamilyExtraBold, color: colors.textPrimary, fontSize: 16, flex: 1 }, count: { fontFamily: fontFamilyExtraBold, color: colors.primaryDark, fontSize: 13, backgroundColor: colors.primaryLight, paddingHorizontal: 10, paddingVertical: 5, borderRadius: radii.pill, overflow: 'hidden' },
  referralCard: { backgroundColor: colors.surface, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, padding: 16, gap: 14 }, referralHeader: { flexDirection: 'row', alignItems: 'center', gap: 11 }, avatar: { width: 42, height: 42, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primaryLight }, avatarText: { color: colors.primaryDark, fontFamily: fontFamilyExtraBold, fontSize: 17 }, person: { flex: 1, gap: 4 }, personName: { fontFamily: fontFamilyExtraBold, color: colors.textPrimary, fontSize: 15 }, personStatus: { fontFamily, color: colors.textSecondary, fontSize: 13, lineHeight: 19 }, creditedBadge: { backgroundColor: colors.primaryLight, borderRadius: radii.pill, paddingHorizontal: 10, paddingVertical: 6 }, creditedText: { color: colors.primaryDark, fontFamily: fontFamilyExtraBold, fontSize: 13 },
  progressSection: { gap: 8 }, progressHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }, progressLabel: { color: colors.textSecondary, fontFamily, fontSize: 13, flexShrink: 1 }, progressCount: { color: colors.textPrimary, fontFamily: fontFamilyExtraBold, fontSize: 13 }, track: { height: 7, borderRadius: 7, backgroundColor: colors.border, overflow: 'hidden' }, fill: { height: 7, borderRadius: 7, backgroundColor: colors.primaryDark }, reviewNote: { color: colors.accent, fontFamily, fontSize: 13, lineHeight: 19 },
  empty: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radii.lg, padding: 20, alignItems: 'center', gap: 8 }, emptyTitle: { fontFamily: fontFamilyExtraBold, color: colors.textPrimary, fontSize: 15, textAlign: 'center' }, emptyBody: { fontFamily, color: colors.textSecondary, fontSize: 14, lineHeight: 21, textAlign: 'center' }, link: { color: colors.primaryDark, fontFamily: fontFamilyExtraBold, fontSize: 14 },
});
