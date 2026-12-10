// Preserve request order even if an earlier heartbeat fails.
export function createAvailabilityQueue() {
  let previous: Promise<void> = Promise.resolve();
  return (update: () => Promise<void>) => {
    const next = previous.catch(() => undefined).then(update);
    previous = next;
    return next;
  };
}
