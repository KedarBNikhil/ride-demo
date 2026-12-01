export const CUSTOMER_IDLE_REFRESH_MS = 10 * 60_000;

/** A renewed token for the same user is not a new customer session. */
export function customerSessionChanged(previousUserId: string | null | undefined, nextUserId: string | null): boolean {
  return previousUserId !== nextUserId;
}

/** Resume active rides immediately; otherwise wait for ten minutes away. */
export function shouldRefreshCustomerOnResume(backgroundAt: number | null, now: number, hasCurrentRide: boolean): boolean {
  return hasCurrentRide || (backgroundAt != null && now - backgroundAt >= CUSTOMER_IDLE_REFRESH_MS);
}
