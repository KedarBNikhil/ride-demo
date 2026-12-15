# Production 50-user mixed load test — 13 December 2026

## Result and workload

Fifty synthetic users (20 Customers and 30 Captains) connected. Sign-ins were spaced three seconds apart to avoid another burst of password sign-ins from a single network address. Six rounds each began ten simultaneous test bookings: 60 rides in total. The complete run took about 5 minutes 53 seconds including gradual sign-in and cleanup; the six workload rounds finished over approximately 2 minutes 30 seconds. All 60 bookings and scripted checks passed, and all test rides ended cancelled. This is evidence for the workload tested, not a guarantee for 50 simultaneous bookings, real-user sign-in bursts or sustained high traffic.

| Scenario | Rides | Observed result |
| --- | ---: | --- |
| Three Captains compete | 10 | Exactly one successful acceptance per ride. |
| Captain declines before other Captains accept | 10 | All ten declines succeeded; one of the remaining Captains accepted each ride. |
| Decline races with acceptances | 10 | One acceptance per ride; all ten decline attempts found the offer no longer available. A decline winning this simultaneous race was not observed. |
| Cancellation races with acceptance | 10 | One acceptance succeeded per ride and every ride ended cancelled. Cancellation did not win the simultaneous race in this run. |
| Cancellation completes before acceptance attempts | 10 | All rides cancelled; 30 subsequent Captain acceptance attempts were rejected. |
| Wrong Captain attempts to accept another's offer | 10 | All ten incorrect attempts were rejected; a legitimate Captain subsequently accepted each ride. |

The test recorded 630 Realtime events and checked at least one offer event for each of 180 offered Captain/ride pairs and a cancelled-ride event for each Customer. It did not verify every intermediate transition, message ordering, event latency or recovery after disconnect.

## Timings

Client-observed measurements include the load generator, network, Supabase and service processing. The nearest-rank p95 figures have small sample sizes. Acceptance calls include expected rejected and incorrect attempts, not only successful acceptance.

| Operation | Samples | Median | p95 | Slowest |
| --- | ---: | ---: | ---: | ---: |
| Booking | 60 | 2.14 s | 4.96 s | 5.41 s |
| Accept-offer calls | 170 | 2.85 s | 5.21 s | 6.26 s |
| Successful decline-first requests | 10 | 4.84 s | 5.79 s | 5.79 s |
| Cancellation | 60 | 3.12 s | 5.67 s | 6.09 s |

The preceding 25-user cancellation-focused run had booking median 1.24 s and p95 2.40 s, and cancellation median 1.13 s and p95 2.97 s. Workloads were similar but not identical: the 50-user run had twice as many simultaneous bookings and included the wrong-Captain scenario, so the comparison indicates increased delays but does not establish their cause.

Database statement counters rose by 60 calls and approximately 697 ms of cumulative execution time, averaging about 12 ms per recorded cancellation execution. The reset timestamp was unchanged; counters are aggregate and not per-request causal measurements. Supabase gateway logs showed 60 cancellation responses, all HTTP 200; reported origin processing was median 68 ms, p95 142 ms and maximum 164 ms. Because the load generator observed longer times, investigate client-side concurrency, request scheduling and network behavior as well as the server; these measurements do not establish a root cause or actual-phone performance.

## Memory and safety

The sample just before the workload showed approximately 135 MiB available out of 436 MiB, and the final workload sample showed 94 MiB available. Reported disk-based overflow memory in use rose from approximately 495 MiB to 513 MiB over those samples, and swap-in/out counters increased. Sampled pool waiters were zero. The samples are sparse, may lag and do not establish peaks or prove swapping caused delays. None of the runner's chosen conservative sampled-memory stop thresholds was crossed.

The public launch gate remained enabled. The 20 explicitly identified test Customer exceptions were removed after the run. Final checks showed zero exceptions, online Captains, active synthetic rides or synthetic Captain launch-offer slots. Test accounts, onboarding fixtures, quotes and cancelled ride records remain in production and can affect analytics. The guard polls for non-test activity; it is not an atomic dispatch isolation boundary.

The test used synthetic route quotes, co-located pickups, test sessions and no device tokens. Real Google routing, OTP, push notification, payment and actual-phone behavior were not tested end-to-end. Continue with phone-based latency tracing, a longer sustained workload and monitoring memory before assuming readiness for a larger surge.
