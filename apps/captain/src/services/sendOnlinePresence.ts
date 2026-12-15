export type PresenceLocation = { latitude: number; longitude: number; recordedAt: string };

// The caller has just obtained a session. Reuse its access token directly so
// the background request does not re-enter the auth client a second time.
export async function sendOnlinePresence(
  url: string, publishableKey: string, accessToken: string, location: PresenceLocation,
  request: typeof fetch = fetch,
): Promise<boolean> {
  const response = await request(`${url.replace(/\/$/, '')}/rest/v1/rpc/captain_refresh_online_location`, {
    method: 'POST',
    headers: { apikey: publishableKey, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_latitude: location.latitude, p_longitude: location.longitude, p_recorded_at: location.recordedAt }),
  });
  if (!response.ok) {
    let message = `PRESENCE_HTTP_${response.status}`;
    try { const body = await response.json() as { message?: unknown }; if (typeof body.message === 'string') message = body.message; } catch { /* Keep the status when the response isn't JSON. */ }
    throw new Error(message);
  }
  const result: unknown = await response.json();
  if (typeof result !== 'boolean') throw new Error('INVALID_PRESENCE_RESPONSE');
  return result;
}
