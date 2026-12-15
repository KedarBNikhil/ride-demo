# Production cancellation and memory investigation — 13 December 2026

Twenty-five synthetic users (10 Customers and 15 Captains) participated in six rounds of five concurrent bookings. The run lasted about 1 minute 51 seconds including setup and cleanup. All 30 rides ended cancelled and the harness reported no errors. The public Customer launch gate remained enabled; the ten temporary synthetic exceptions were removed after the run. Final checks found no online Captains and no active synthetic rides.

## Scenarios

| Scenario | Count | Outcome |
| --- | ---: | --- |
| Three Captains compete, then Customer cancels | 6 | One successful acceptance per ride; all subsequently cancelled. |
| Captain declines before other Captains accept | 6 | All six declines succeeded and their offers were verified rejected; one of the other Captains accepted each ride and each was cancelled. |
| Decline races with other acceptances | 6 | One successful acceptance per ride; declines received an expected unavailable result. |
| Cancellation races with acceptance | 6 | One acceptance succeeded in each race; all rides ultimately cancelled. This did not demonstrate a cancellation-first race win. |
| Cancellation finishes before three acceptance attempts | 6 | Every ride cancelled; all 18 later acceptance attempts were rejected. This establishes the ordered cancellation-first case, not a simultaneous race win. |

The harness recorded 312 Realtime events, at least one offer event for each of 90 offered Captain/ride pairs, and a cancelled ride event for each Customer. It did not measure every transition, latency, ordering or reconnect recovery.

## Cancellation timing investigation

Thirty client-observed cancellations had median 1.13 seconds, nearest-rank 95th percentile 2.97 seconds, and maximum 3.07 seconds. The comparable prior run had median 2.72 seconds, 95th percentile 6.10 seconds and maximum 6.26 seconds. These are small mixed-workload samples and are not an apples-to-apples causal comparison.

Database statement counters increased by 30 cancellation calls and approximately 404 ms total execution time during the interval, averaging about 13.5 ms per recorded database execution. Counters had the same reset time before and after; they are cumulative, and cannot identify the exact delay of each request or rule out unrelated calls. Supabase gateway logs captured 27 of the requests, all successful: reported origin processing was median 73 ms, 95th percentile 135 ms and maximum 170 ms. Log coverage was incomplete. The difference from client-observed times suggests the bulk of the observed delay may be elsewhere in the request path or load generator, but the measurements do not identify the cause or prove actual phone performance. Further timestamp correlation, network investigation, client concurrency and a phone test are needed before a fix is chosen.

## Memory behavior

Available memory fell from 156 MiB to 105 MiB out of 436 MiB between the first two recorded samples. Used swap rose from approximately 471 MiB to 516 MiB out of 1,024 MiB, and swap-in and swap-out counters increased. A later check reported 113 MiB available and 532 MiB swap used. The metrics were sampled sparsely and may lag; these values are neither peak readings nor proof that swapping caused the observed cancellation delays. Increased swap activity under this small but bursty workload warrants monitoring and investigation before a larger test or launch.

## Limits

The workload used synthetic route quotes and co-located pickups; it did not test real Maps routing, OTP, notifications, real phones or payment. Twenty-five users were connected, but only five bookings were started simultaneously per round. This short test does not establish capacity at 50 users or under sustained traffic. Synthetic accounts and test data remain in production and can affect analytics. The non-test activity guard polls and is not an atomic isolation boundary.
