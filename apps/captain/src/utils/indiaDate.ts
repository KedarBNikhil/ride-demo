// India observes a fixed UTC+05:30 offset. Return a local civil date for calendar selection.
export function indiaCalendarDate(now = new Date()): Date {
  const india = new Date(now.getTime() + 330 * 60_000);
  return new Date(india.getUTCFullYear(), india.getUTCMonth(), india.getUTCDate(), 12);
}
