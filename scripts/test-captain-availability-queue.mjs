import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAvailabilityQueue } from '../apps/captain/src/services/availabilityQueue.ts';

test('offline waits for an in-flight heartbeat', async () => {
  const enqueue = createAvailabilityQueue();
  const events = [];
  let release;
  const heartbeat = enqueue(async () => {
    events.push('heartbeat started');
    await new Promise((resolve) => { release = resolve; });
    events.push('heartbeat finished');
  });
  await Promise.resolve();
  await Promise.resolve();
  const offline = enqueue(async () => { events.push('offline'); });
  assert.deepEqual(events, ['heartbeat started']);
  release();
  await Promise.all([heartbeat, offline]);
  assert.deepEqual(events, ['heartbeat started', 'heartbeat finished', 'offline']);
});

test('a failed heartbeat does not block going offline', async () => {
  const enqueue = createAvailabilityQueue();
  const failed = enqueue(async () => { throw new Error('network failure'); });
  let offline = false;
  const next = enqueue(async () => { offline = true; });
  await assert.rejects(failed);
  await next;
  assert.equal(offline, true);
});
