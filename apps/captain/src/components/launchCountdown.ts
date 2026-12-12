export const LAUNCH_AT_MS = Date.parse('2026-12-14T03:30:00Z'); // 9:00 AM IST

export function getLaunchCountdown(nowMs: number) {
  const total = Math.max(0, Math.ceil((LAUNCH_AT_MS - nowMs) / 1000));
  return {
    days: Math.floor(total / 86400),
    hours: Math.floor(total / 3600) % 24,
    minutes: Math.floor(total / 60) % 60,
    seconds: total % 60,
  };
}
