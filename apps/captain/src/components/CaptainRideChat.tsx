import React, { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { PrimaryButton } from './PrimaryButton';
import { rideDispatchService, type RideMessage } from '../services/rideDispatch';
import { supabase } from '../lib/supabase';
import { colors, fontFamily, fontSize, radii, shadows } from '../theme';

export function CaptainRideChat({ rideId, customerName, onBack }: { rideId: string; customerName: string; onBack: () => void }) {
  const { t } = useTranslation();
  const inputRef = useRef<TextInput>(null);
  const [messages, setMessages] = useState<RideMessage[]>([]);
  const [body, setBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [quickChatOpen, setQuickChatOpen] = useState(true);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  useEffect(() => { let active = true; void supabase?.auth.getSession().then(({ data: { session } }) => { if (active) setCurrentUserId(session?.user.id ?? null); }); return () => { active = false; }; }, []);
  useEffect(() => rideDispatchService.subscribeToRideMessages(rideId, (nextMessages) => {
    setMessages(nextMessages);
    void rideDispatchService.markRideMessagesRead(rideId).catch(() => undefined);
    setError('');
  }, () => setError(t('rides.chatLoadFailed'))), [rideId, t]);
  const send = async (messageToSend = body) => {
    const message = messageToSend.trim();
    if (!message || saving) return;
    setSaving(true);
    setError('');
    try {
      await rideDispatchService.sendRideMessage(rideId, message);
      setBody('');
      void rideDispatchService.getRideMessages(rideId).then(setMessages).catch(() => undefined);
      requestAnimationFrame(() => inputRef.current?.focus());
    } catch {
      setError(t('rides.chatSendFailed'));
    } finally {
      setSaving(false);
    }
  };
  const quickMessages = [
    { label: t('rides.captainQuickOnMyWay'), customerMessage: t('rides.captainQuickOnMyWayCustomer') },
    { label: t('rides.captainQuickReachedPickup'), customerMessage: t('rides.captainQuickReachedPickupCustomer') },
    { label: t('rides.captainQuickPleaseBeReady'), customerMessage: t('rides.captainQuickPleaseBeReadyCustomer') },
    { label: t('rides.captainQuickCallIfNeeded'), customerMessage: t('rides.captainQuickCallIfNeededCustomer') },
  ];
  return <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}><KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.screen}><View style={[styles.header, shadows.soft]}><Pressable accessibilityRole="button" accessibilityLabel={t('rides.closeChat')} onPress={onBack} hitSlop={12}><Text style={styles.back}>‹</Text></Pressable><View style={styles.avatar}><Text style={styles.avatarText}>👤</Text></View><Text style={styles.title} numberOfLines={1}>{customerName}</Text></View><ScrollView style={styles.messages} contentContainerStyle={styles.messagesContent} keyboardShouldPersistTaps="handled">{messages.length ? messages.map((message) => <View key={message.id} style={[styles.message, (message.sender_role ?? (message.sender_id === currentUserId ? 'captain' : 'customer')) === 'captain' ? styles.ownMessage : styles.otherMessage]}><Text style={styles.messageText}>{message.body}</Text></View>) : <Text style={styles.empty}>{t('rides.noMessages')}</Text>}</ScrollView><View style={styles.quickChat}><Pressable accessibilityRole="button" accessibilityState={{ expanded: quickChatOpen }} onPress={() => setQuickChatOpen((open) => !open)} style={styles.quickChatHeader}><Text style={styles.quickChatTitle}>{t('rides.quickChat')}</Text><Text style={styles.quickChatToggle}>{quickChatOpen ? '⌃' : '⌄'}</Text></Pressable>{quickChatOpen && quickMessages.map((message) => <Pressable key={message.customerMessage} accessibilityRole="button" disabled={saving} onPress={() => { void send(message.customerMessage); }} style={styles.quickMessage}><Text style={styles.quickMessageText}>{message.label}</Text></Pressable>)}</View><View style={styles.composer}><TextInput ref={inputRef} value={body} onChangeText={setBody} onFocus={() => setQuickChatOpen(false)} placeholder={t('rides.chatPlaceholder')} placeholderTextColor={colors.textMuted} maxLength={500} multiline style={styles.input} returnKeyType="send" blurOnSubmit={false} onSubmitEditing={() => { void send(); }} /><PrimaryButton label={saving ? t('login.pleaseWait') : t('rides.sendMessage')} onPress={() => { void send(); }} disabled={saving || !body.trim()} small /></View>{!!error && <Text style={styles.error}>{error}</Text>}</KeyboardAvoidingView></SafeAreaView>;
}

const styles = StyleSheet.create({ safe: { backgroundColor: colors.surface, flex: 1 }, screen: { flex: 1 }, header: { alignItems: 'center', backgroundColor: colors.surface, flexDirection: 'row', gap: 12, minHeight: 76, paddingHorizontal: 20 }, back: { color: colors.textPrimary, fontSize: 42, lineHeight: 42 }, avatar: { alignItems: 'center', backgroundColor: colors.primaryLight, borderRadius: radii.pill, height: 42, justifyContent: 'center', width: 42 }, avatarText: { fontSize: 23 }, title: { color: colors.textPrimary, flex: 1, fontFamily, fontSize: fontSize.lg, fontWeight: '900' }, messages: { flex: 1 }, messagesContent: { gap: 8, padding: 20 }, message: { borderRadius: radii.md, maxWidth: '82%', padding: 10 }, ownMessage: { alignSelf: 'flex-end', backgroundColor: colors.primary }, otherMessage: { alignSelf: 'flex-start', backgroundColor: colors.primaryLight }, messageText: { color: colors.textPrimary, fontFamily, fontSize: fontSize.sm, lineHeight: 20 }, empty: { color: colors.textMuted, fontFamily, marginTop: 32, textAlign: 'center' }, quickChat: { borderColor: colors.border, borderRadius: radii.xl, borderWidth: 1, gap: 10, marginHorizontal: 20, padding: 14 }, quickChatHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' }, quickChatTitle: { color: colors.textPrimary, fontFamily, fontSize: fontSize.md, fontWeight: '900' }, quickChatToggle: { color: colors.textSecondary, fontSize: 22 }, quickMessage: { borderColor: colors.border, borderRadius: radii.md, borderWidth: 1, justifyContent: 'center', minHeight: 46, paddingHorizontal: 12 }, quickMessageText: { color: colors.textPrimary, fontFamily, fontSize: fontSize.sm }, composer: { alignItems: 'center', flexDirection: 'row', gap: 10, padding: 20 }, input: { borderColor: colors.border, borderRadius: radii.pill, borderWidth: 1, color: colors.textPrimary, flex: 1, fontFamily, maxHeight: 96, minHeight: 46, paddingHorizontal: 14, paddingVertical: 11, textAlignVertical: 'top' }, error: { color: colors.error, fontFamily, fontSize: fontSize.sm, paddingBottom: 10, paddingHorizontal: 20 } });
