import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isUsablePresenceTimestamp } from '../apps/captain/src/services/presenceLocationAge.ts';

test('accepts a current fix and rejects stale, future and invalid fixes', () => {
  const now = 1_800_000_000_000;
  assert.equal(isUsablePresenceTimestamp(now, now), true);
  assert.equal(isUsablePresenceTimestamp(now - 80_000, now), true);
  assert.equal(isUsablePresenceTimestamp(now - 80_001, now), false);
  assert.equal(isUsablePresenceTimestamp(now + 120_001, now), false);
  assert.equal(isUsablePresenceTimestamp(Number.NaN, now), false);
});
