# Dispatch concurrency fix and production retest — 16 December 2026

## Fix

The original production test produced five unique-constraint errors when concurrent dispatch operations selected the same Captain. Two targeted database migrations were applied to production. The first makes conflicting offer inserts skip the conflicting row instead of rolling back the Customer's booking. The second, added after a retest exposed one database deadlock, reserves Captain availability rows using `FOR UPDATE SKIP LOCKED` and inserts candidates in a stable order. Both existing unique indexes and the existing function execution permissions remain in place. A searching ride with no immediately available candidate relies on the existing dispatch refresh and 15-second retry job.

An isolated local Postgres test reproduced the original unique conflict and verified that the revised insert does not raise it while maintaining both uniqueness rules. A second local test verified that competing candidate reservations skip locked Captains. The production definition and permissions were checked after each migration.

## Retest results

Two five-pair production checks each completed all five synthetic rides. An initial 50-pair run created 50 rides and completed 46, while four timed out. The initial harness stopped a simulated Captain when that Captain's paired Customer completed, potentially leaving other Customers without test Captains; this is a material limitation, not proof of a production matching failure. The simulator was changed to keep Captains available until the overall run finished, and the final run was repeated.

The final run assigned 50 synthetic Customer accounts and 50 synthetic Captain accounts to 50 k6 virtual users, with each virtual user acting for both roles. It created and completed all 50 rides in approximately 3 minutes 46 seconds. k6 recorded 4,396 successful checks and zero failed HTTP requests. The database confirmed 50 completed rides and no offers to non-test Captains. The 50 bookings were spread over time because synthetic sessions were refreshed at a controlled rate; the run does not establish that 50 bookings or 50 active rides were simultaneous, or that 100 independent mobile clients would behave identically.

The scripted journey covered booking, offer acceptance, arrival, pickup OTP, ride start, one simulated location update, completion and payment-state confirmation. It used synthetic route quotes and co-located Captains, with no actual Google route calculation, SMS, live payment, phone UI, Realtime delivery, realistic trip duration or promotion load. k6 aggregate request timing includes requests to a local session broker and must not be presented as app response time.

During the final run, database logs showed no repeat of the earlier unique-constraint error or deadlock. They contained 13 expected losing-offer exceptions and 50 invalid-UUID errors from a separate background route-call-log update: the at-pickup synthetic path produces an empty call ID, and the edge function attempts to use it as a UUID. The error was ignored by the edge function and all 50 scripted rides completed, but the logging defect remains for follow-up. Only three CPU samples were usable; the minimum available-memory reading across 24 samples was 1,054 MiB. These samples do not establish peak capacity or headroom.

## Cleanup and budget

The approved scoped maintenance cleanup removed the test rides, route quotes, compensation and earnings; test Captain online-session records were removed separately. Post-cleanup checks found zero synthetic rides, quotes, online sessions, compensation or earnings, zero online Captains, both financial protections enabled, no synthetic Captain promotion slots, and all 100 test accounts retained. Production reported healthy. Synthetic Captain accounts retain labeled placeholder onboarding records and fictitious payout details for future tests; these are not real verified documents or valid payout instructions.

No real SMS, live Maps routes, or real payments were used, and compute was not resized. Pre-test dashboard usage was within the included quota, but the final incremental charge and whether the total remained within ₹500 cannot be confirmed until usage and billing settle. Supabase-managed audit logs, provider logs and backups may retain test activity. The activity guard polled rather than enforcing an atomic separation, so it could not prevent a real user appearing between checks.
