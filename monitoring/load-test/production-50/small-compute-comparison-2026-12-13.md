# Production load test after Small compute upgrade — 13 December 2026

The same 50-user mixed harness and workload used in the previous production test were rerun after the compute resize. Fifty synthetic users connected gradually, then six rounds each started ten bookings together. All 60 rides passed the harness checks and ended cancelled. The full run lasted approximately 5 minutes 26 seconds including sign-in and cleanup. It does not establish the result of 50 simultaneous bookings or sustained traffic.

The previous test was on the server reporting 436 MiB total memory, consistent with Nano; this run's server reported 1,932 MiB, consistent with Small. Conditions such as network and background activity can differ, so this is one before-and-after observation rather than proof that compute alone caused each timing change.

| Scenario | Attempts | Result |
| --- | ---: | --- |
| Competing Captain acceptances | 10 | Exactly one acceptance per ride. |
| Successful decline followed by acceptance | 10 | All ten declines succeeded; another Captain accepted each ride. |
| Decline races with acceptances | 10 | One acceptance per ride; each decline received an unavailable response. A decline winning this race was not observed. |
| Cancellation races with acceptances | 10 | One acceptance per ride and each final ride state cancelled. Cancellation did not win the simultaneous race. |
| Cancellation completes before acceptance | 10 | All 30 subsequent acceptance attempts were rejected. |
| Wrong Captain attempts acceptance | 10 | All ten incorrect attempts were rejected. |

The runner observed 630 Realtime events. It confirmed an offer event at each of the 180 offered Captain connections and a cancelled-ride event at each Customer connection. It did not verify every transition, event order, delivery latency or reconnect behavior.

## Timings

Client-observed numbers include the single load generator, network and service. Median means the middle sample; p95 is the nearest-rank 95th percentile. Acceptance calls include expected rejected, post-cancellation and wrong-Captain requests. Decline samples are the ten deliberately successful declines. Small sample sizes and environmental differences limit comparisons.

| Operation | Earlier 50-user median | Small median | Earlier p95 | Small p95 |
| --- | ---: | ---: | ---: | ---: |
| Book ride | 2.14 s | 1.80 s | 4.96 s | 3.57 s |
| Accept-offer calls | 2.85 s | 2.54 s | 5.21 s | 4.59 s |
| Successful decline | 4.84 s | 4.31 s | 5.79 s | 5.77 s |
| Cancel ride | 3.12 s | 2.40 s | 5.67 s | 5.61 s |

The 60 cancellation requests were recorded as successful in Supabase gateway logs; reported origin processing had median 33 ms, p95 116 ms and maximum 168 ms. Twenty decline RPCs included ten expected non-successes from races; reported origin times for the combined set had median 27 ms and maximum 32 ms. The database statement counter increased by 60 calls and approximately 503 ms of cumulative execution time, or about 8.4 ms on average. Counters are aggregate, not a per-request trace. The substantial difference between origin processing and load-generator timings still needs end-to-end investigation; it does not prove the latency experienced on phones.

## Memory, safety and costs

Available memory sampled just before the ride workload was approximately 1,381 MiB out of 1,932 MiB. The final workload sample was approximately 1,225 MiB available. The sampled swap free value stayed at 1,024 MiB out of 1,024 MiB, and reported swap-in and swap-out counters remained zero. Samples were sparse, can lag and do not establish resource peaks.

The Customer launch gate remained enabled. The 20 temporary synthetic exceptions were removed after the run. Final checks found zero online Captains, active synthetic rides, exceptions, or synthetic Captain launch-offer slots. Existing synthetic accounts, onboarding fixtures, quotes and cancelled rides remain in production and can affect analytics. The non-test activity guard polls and is not an atomic isolation boundary.

The workload uses synthetic route quotes, co-located pickups, existing synthetic accounts and no test device tokens. It does not test live Google Maps routing, SMS OTP delivery, push notifications, real phones or payments. Supabase compute is billed according to the selected size and running hours, independent of CPU load. Realtime messages, data transfer, functions and other usage can count towards plan allowances and may create charges beyond allowances depending on spend-cap settings. Actual billing impact was not verified from the usage page.
