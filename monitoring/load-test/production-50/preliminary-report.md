# Production load-test preliminary report — 13 December 2026

Status: stopped at the five-user safety stage; 50-user capacity is unknown.

Five labelled synthetic accounts (two Customers and three Captains) were created. Five authenticated Realtime subscriptions connected, and the three synthetic Captains were brought online. One synthetic booking request failed with HTTP 502 after approximately 955 ms. No test ride was created. Cleanup took all test Captains offline; a subsequent database check found zero online Captains. No production application code or database functions were changed.

The response body said `Google Maps request failed`. A diagnostic transaction, which rolled back without persisting a booking, showed that the actual cause was the existing production Customer launch gate: it rejects bookings for all phone numbers except the administrator's verified number. The synthetic Customer was rejected by that gate. The response therefore does not establish a Google Maps outage. The current Edge Function turns a database error that is not a JavaScript Error into this generic message.

The administrator's account was not used or modified. Five synthetic accounts and a synthetic route quote remain in production, labelled for identification. No real device token was used. The live launch gate was not changed.

No capacity, throughput, booking success rate, acceptance-race outcome, cancellation-race result, end-to-end Realtime delivery result, or meaningful CPU and memory behavior under load can be inferred from this stopped attempt. A Realtime connection is not proof of event delivery. Resource metrics were accessible, but only a baseline was captured.

The launch gate has a single hard-coded administrator exception and no test-user allowlist. The test cannot proceed through normal booking for distinct synthetic Customers while the gate is enabled without either changing launch-gate behavior, waiting for the normal launch, or using the administrator account (which the user has asked us not to disturb). Running staging would not establish production capacity. The prepared runner is preliminary and requires further verification before use; in particular, sampling and stop conditions need validation for a 50-user run.
