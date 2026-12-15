import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sendOnlinePresence } from '../apps/captain/src/services/sendOnlinePresence.ts';

const loc = { latitude: 15.47, longitude: 78.48, recordedAt: '2026-12-14T00:00:00Z' };
test('sends the already obtained session token with the location', async () => {
  let captured;
  const result = await sendOnlinePresence('https://example.invalid/', 'public-key', 'session-token', loc, async (url, init) => {
    captured = { url, init };
    return new Response('true', { status: 200 });
  });
  assert.equal(result, true);
  assert.equal(captured.url, 'https://example.invalid/rest/v1/rpc/captain_refresh_online_location');
  assert.equal(captured.init.headers.Authorization, 'Bearer session-token');
  assert.deepEqual(JSON.parse(captured.init.body), { p_latitude: loc.latitude, p_longitude: loc.longitude, p_recorded_at: loc.recordedAt });
});
test('preserves offline and session-replaced responses', async () => {
  assert.equal(await sendOnlinePresence('https://example.invalid', 'key', 'token', loc, async () => new Response('false', { status: 200 })), false);
  await assert.rejects(sendOnlinePresence('https://example.invalid', 'key', 'token', loc, async () => new Response('{"message":"SESSION_REPLACED"}', { status: 401 })), /SESSION_REPLACED/);
});
