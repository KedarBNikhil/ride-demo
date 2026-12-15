// Leave a margin before the server's 90-second freshness limit for network delay.
export function isUsablePresenceTimestamp(timestamp: number, now = Date.now()): boolean {
  return Number.isFinite(timestamp) && timestamp >= now - 80_000 && timestamp <= now + 120_000;
}
