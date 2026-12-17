# Production ride load test — 16 December 2026

## Outcome

The 100-account ride workload did not pass. A production smoke test first completed one synthetic ride through booking, Captain acceptance, arrival, pickup OTP, start, one simulated location update, completion and payment-state confirmation. The run used a synthetic route quote and a co-located Captain; it did not test live Maps routing, SMS, real devices, Realtime delivery, a real payment or a realistic trip duration. The smoke ride and its linked compensation and earnings were subsequently deleted in the approved maintenance transaction; both immutability triggers were verified enabled afterward.

The larger attempt was configured with 50 k6 virtual users, each assigned one of 50 synthetic Customer accounts and one of 50 synthetic Captain accounts, to attempt a burst of up to 50 bookings. The automatic error threshold aborted the run after approximately four seconds. k6 registered 11 successful booking responses and five failed booking responses, all HTTP 502; the database contained 25 synthetic rides after in-flight requests settled, all still searching. This distinction matters because requests continued to complete on the server after the client began stopping. Zero completed rides were observed in this larger attempt. It does not prove that all 50 booking attempts were submitted or establish full-journey capacity for 100 users.

Production Postgres logs in the test window contain five SQLSTATE 23505 errors in `dispatch_ride_round`; their detail identifies a duplicate `captain_id`. The production `one_open_offer_per_captain_idx` permits only one open offer per Captain. Concurrent dispatch calls can select the same available Captain, while the insert's conflict handler covers the ride-and-Captain pair rather than the separate open-offer-per-Captain uniqueness rule. These observations support a dispatch concurrency defect that caused booking failures in this synthetic burst. The scale of impact on realistic geographical distributions has not been measured. No production implementation change was made.

The first attempt to prepare the larger run also hit an authentication rate limit from the load generator's single IP. Synthetic logins were subsequently paced and sessions refreshed through a local broker; this was not a test of real OTP sign-ins. The load test's combined HTTP timing includes localhost broker requests and is not a valid app latency measure.

## Cleanup and safety

The 25 synthetic rides, 50 synthetic route quotes and 35 synthetic Captain online-session records were removed. Post-cleanup checks found zero synthetic rides, route quotes, online-session records, online Captains, compensation or earnings for the retained identities; all 100 test accounts remain. The two financial immutability protections were enabled, and the production project reported healthy. No offers to real Captains were found for the synthetic rides. The online-activity guard polled and was not an atomic isolation boundary; it could not guarantee that a real user would not appear between checks. Supabase-managed audit logs, usage records and backups can retain historical activity.

The retained synthetic Captain fixtures include labeled, approved placeholder onboarding records and fictitious payout details; they are test data, not verified real people or usable payout details. Credentials are kept in a local git-ignored file with owner-only permissions. They must not be shared or committed.

The workload did not use real SMS, live Maps routing or real payments and did not resize compute. Supabase dashboard figures before the run showed considerable included quota remaining, but usage can lag; the final incremental bill and compliance with the ₹500 budget have not been confirmed from a settled invoice.

The concurrency defect should be addressed and the same workload rerun before drawing conclusions about complete-ride capacity. Any production change should be separately reviewed; this test did not authorize a backend change.
