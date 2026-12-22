import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shouldAlertStalePresence, stalePresenceMessage } from '../supabase/functions/send-ride-notification/stalePresence.ts';

test('alerts only for online, recently stale captains without an active ride', () => {
  const now = Date.parse('2026-12-21T14:00:00Z');
  const item = (age, is_online = true) => ({ is_online, updated_at: new Date(now - age).toISOString() });
  assert.equal(shouldAlertStalePresence(item(89_999), false, now), false);
  assert.equal(shouldAlertStalePresence(item(90_000), false, now), true);
  assert.equal(shouldAlertStalePresence(item(90_000, false), false, now), false);
  assert.equal(shouldAlertStalePresence(item(90_000), true, now), false);
  assert.equal(shouldAlertStalePresence(item(12 * 60 * 60_000), false, now), false);
  assert.equal(shouldAlertStalePresence({ is_online: true, updated_at: 'invalid' }, false, now), false);
  assert.equal(shouldAlertStalePresence(null, false, now), false);
});

test('alerts use the captain’s preferred language', () => {
  assert.match(stalePresenceMessage('te').body, /లొకేషన్/);
  assert.match(stalePresenceMessage('en').body, /location/);
});
