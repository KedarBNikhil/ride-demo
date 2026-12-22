import assert from 'node:assert/strict';
import { test } from 'node:test';
import { captainPresence } from '../dashboard/src/lib/captainPresence.ts';

test('online status requires a location newer than dispatch’s 90-second cutoff', () => {
  const now = Date.parse('2026-12-21T08:43:00Z');
  assert.equal(captainPresence(true, new Date(now - 89_999).toISOString(), now), 'online');
  assert.equal(captainPresence(true, new Date(now - 90_000).toISOString(), now), 'stale');
  assert.equal(captainPresence(true, null, now), 'stale');
  assert.equal(captainPresence(true, 'invalid', now), 'stale');
  assert.equal(captainPresence(false, new Date(now).toISOString(), now), 'offline');
});
