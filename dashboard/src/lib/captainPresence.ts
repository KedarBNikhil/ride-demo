// Match dispatch's 90-second availability freshness requirement.
export const PRESENCE_FRESHNESS_MS = 90_000;

export function captainPresence(online: boolean | null | undefined, updatedAt: string | null | undefined, now = Date.now()): 'offline' | 'online' | 'stale' {
  if (!online) return 'offline';
  const timestamp = updatedAt ? Date.parse(updatedAt) : NaN;
  return Number.isFinite(timestamp) && timestamp > now - PRESENCE_FRESHNESS_MS ? 'online' : 'stale';
}
