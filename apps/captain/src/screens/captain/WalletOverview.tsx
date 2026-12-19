import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronDown, CircleHelp, Wallet } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import { colors, fontFamily, fontFamilyBold, fontFamilyExtraBold, fontFamilySemiBold } from '../../theme';

export function WalletOverview({ balance, empty, children }: { balance: string; empty: boolean; children: React.ReactNode }) {
  const { t } = useTranslation();
  const [helpOpen, setHelpOpen] = useState(false);
  return <View style={s.content}>
    <View style={s.balanceCard}>
      <View style={s.iconColumn}><Wallet color={colors.primaryDark} size={42} strokeWidth={1.8} /></View>
      <View style={s.balanceText}><Text style={s.label}>{t('captain.walletDesignBalance')}</Text><Text style={s.amount}>{balance}</Text><Text style={s.detail}>{t('captain.walletDesignPending')}</Text></View>
    </View>
    {empty ? <View style={s.emptyCard}><View style={s.emptyIcon}><Wallet color={colors.primaryDark} size={38} strokeWidth={1.7} /></View><Text style={s.emptyTitle}>{t('captain.walletDesignEmpty')}</Text><Text style={s.emptyDetail}>{t('captain.walletDesignEmptyDetail')}</Text></View> : children}
    <View style={s.helpCard}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: helpOpen }} onPress={() => setHelpOpen(!helpOpen)} style={s.helpButton}>
        <CircleHelp color={colors.primaryDark} size={23} /><Text style={s.helpTitle}>{t('captain.walletDesignHelp')}</Text><ChevronDown color={colors.textSecondary} size={20} style={{ transform: [{ rotate: helpOpen ? '180deg' : '0deg' }] }} />
      </Pressable>
      {helpOpen && <View style={s.helpBody}><Text style={s.detail}>{t('captain.walletRidePaymentInfo')}</Text><Text style={s.detail}>{t('captain.walletDesignPayout')}</Text></View>}
    </View>
  </View>;
}
const s = StyleSheet.create({
  content: { gap: 16, paddingTop: 4 }, balanceCard: { alignItems: 'center', backgroundColor: '#DFF3E3', borderRadius: 20, flexDirection: 'row', minHeight: 150, padding: 22 }, iconColumn: { alignItems: 'center', borderRightColor: '#B9D9C0', borderRightWidth: 1, justifyContent: 'center', marginRight: 20, paddingRight: 20 }, balanceText: { flex: 1 }, label: { color: colors.textPrimary, fontFamily: fontFamilyBold, fontSize: 15 }, amount: { color: colors.textPrimary, fontFamily: fontFamilyExtraBold, fontSize: 36, marginVertical: 2 }, detail: { color: colors.textSecondary, fontFamily, fontSize: 13, lineHeight: 20 }, emptyCard: { alignItems: 'center', backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 20, borderWidth: 1, justifyContent: 'center', minHeight: 230, padding: 24 }, emptyIcon: { alignItems: 'center', backgroundColor: '#E7F5E9', borderRadius: 40, height: 76, justifyContent: 'center', marginBottom: 18, width: 76 }, emptyTitle: { color: colors.textPrimary, fontFamily: fontFamilyBold, fontSize: 17, textAlign: 'center' }, emptyDetail: { color: colors.textSecondary, fontFamily, fontSize: 13, lineHeight: 20, marginTop: 8, textAlign: 'center' }, helpCard: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 16, borderWidth: 1 }, helpButton: { alignItems: 'center', flexDirection: 'row', gap: 12, minHeight: 64, paddingHorizontal: 18 }, helpTitle: { color: colors.textPrimary, flex: 1, fontFamily: fontFamilySemiBold, fontSize: 14 }, helpBody: { gap: 10, paddingHorizontal: 18, paddingBottom: 18 },
});
