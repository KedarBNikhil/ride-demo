# Production mixed-scenario load test — 13 December 2026

## Scope and outcome

The run connected 25 synthetic accounts (10 Customers and 15 Captains) and executed six rounds. Each round made five simultaneous bookings, for 30 synthetic rides in all. The run lasted approximately 2 minutes 8 seconds including sign-in, Realtime subscriptions, workload and cleanup. All six rounds completed their scripted checks with no harness-reported errors. This does not establish capacity for 25 simultaneous bookings or long-running sustained traffic.

| Scenario | Attempts | Observed result |
| --- | ---: | --- |
| Three Captains compete | 6 rides | Exactly one accepted each ride. |
| One decline races with two accepts | 6 rides | Exactly one acceptance per ride. All six decline attempts reported the offer was already unavailable; successful decline processing was not demonstrated. The recorded 409 is a harness classification of the RPC error, not necessarily the underlying HTTP status. |
| Customer cancellation races with accepts | 6 rides | One acceptance succeeded in each race, and every ride ended cancelled with no active or accepted offer. A cancellation-first win was not demonstrated in these races. |
| Wrong Captain tries to accept another Captain's offer | 6 attempts | All six were rejected; each ride later had one legitimate acceptance and was cancelled. |
| Cancellation while offers pending | 6 rides | Each was cancelled, and a subsequent acceptance attempt was rejected. |

All 30 rides ended cancelled. Across the workload 90 test offers were generated, and the harness observed an event for each offer at the corresponding Captain connection and a cancelled-ride event at each Customer connection. In total 312 Realtime events were recorded. The harness did not verify every intermediate state, every event's latency or ordering, reconnection recovery or background push delivery.

## Response times and resources

Client-observed times include network, Supabase and application-service time. Percentiles use the nearest-rank method on small samples; they are useful signals, not production guarantees.

| Operation | Samples | Median | 95th percentile | Maximum |
| --- | ---: | ---: | ---: | ---: |
| Create booking | 30 | 1.32 s | 2.14 s | 2.73 s |
| Accept-offer API calls | 78 | 1.81 s | 3.43 s | 5.85 s |
| Cancel ride | 30 | 2.72 s | 6.10 s | 6.26 s |
| Set Captain availability | 90 | 0.78 s | 1.56 s | 1.83 s |

Accept-offer timings include expected rejections, wrong-Captain and post-cancellation checks; they are not solely successful-acceptance latency. Decline RPC timings were not captured separately. Cancellation times warrant investigation before assuming the user experience will be responsive under a heavier mix; this run cannot isolate the cause.

Metrics samples reported available memory decreasing from approximately 138 MiB to 101 MiB, out of approximately 436 MiB total, and sampled pool waiters were zero. CPU counter deltas between the first two samples imply roughly 29% average busy time over the sampled interval, not peak CPU. Sampling was sparse, and the run does not prove that memory, CPU, connections or disk I/O have enough headroom for a larger or longer surge.

## Safety and limitations

The existing private exception was temporarily populated with only the 10 synthetic Customers in the run and then removed. A final production check showed zero test exceptions, the public launch gate still enabled, zero online Captains, zero active synthetic rides and zero synthetic Captains occupying launch-offer slots. No application code or other database functionality was changed for this run.

The test used synthetic Google route quotes and co-located Captain/pickup coordinates; it did not exercise real route calculation, OTP delivery, device push notifications, payment, real mobile devices or mixed vehicle types. Test identities and ride records remain in production and can distort analytics. The dispatch safety guard polls for non-test activity; it is not an atomic isolation boundary. Real-user activity during a future test would require stopping the run.

For stronger assurance, repeat with a deliberately successful decline and cancellation-first interleavings, measure Realtime latency and every expected transition, hold realistic sustained workloads and continuously collect resource metrics. The earlier 50-user attempt hit the password-auth rate limit, so authentication and already-signed-in workload tests should be planned separately. Do not claim support for 50 users or a larger booking burst based on this run.
