export function shouldAlertStalePresence(availability: { is_online: boolean; updated_at: string } | null, hasActiveRide: boolean, now = Date.now()): boolean {
  const updatedAt = Date.parse(availability?.updated_at ?? '');
  return Boolean(availability?.is_online && !hasActiveRide && Number.isFinite(updatedAt)
    && updatedAt <= now - 90_000 && updatedAt > now - 12 * 60 * 60_000);
}

export function stalePresenceMessage(language: string | null | undefined): { title: string; body: string } {
  return language?.startsWith('te')
    ? { title: 'Sawaari Captain యాప్ తెరవండి', body: 'మీ లొకేషన్ అప్‌డేట్ కావడం లేదు. రైడ్‌లు పొందడానికి యాప్ తెరిచి, ఇంటర్నెట్ మరియు లొకేషన్ సెట్టింగ్‌లను తనిఖీ చేయండి.' }
    : { title: 'Open Sawaari Captain', body: 'Your location is not updating. Open the app and check your connection and location settings to receive rides.' };
}
