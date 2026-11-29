# Staging ride acceptance test — 29 November 2026

The test used two dedicated synthetic Customers and three dedicated synthetic Captains on `Sawaari_staging/test`. A staging-only dispatch boundary separated those test identities from all other staging accounts. Captains had no device tokens. Synthetic route quotes and a pickup location shared with Captains avoided Google Maps requests; no real payments or SMS were involved.

The acceptance lock-order migration and the `ride-maps` conflict-response change were deployed to staging before the test. Production was not changed.

## Results

- First ride run: both rides were accepted, three competing requests received expected unavailable responses, and 67 checks passed. The independent Realtime monitor recorded no events. A later targeted test successfully received a ride event after setting the session token explicitly, so the monitor was changed and the ride test was repeated.
- Repeat: both rides were accepted, three competing requests received expected unavailable responses, all 69 checks passed, and all five Realtime subscriptions received events (3, 3, 4, 4, and 2 events respectively). Five simulated users overlapped. k6 recorded 72 requests; 95% completed within 2.28 seconds, including network time from the Mac to staging. This small sample does not establish performance capacity.
- The staging database showed exactly one accepted offer for each of the two accepted rides. Both assigned Captains were synthetic accounts, and there were no offers crossing between test and non-test identities.
- After verification the test Customers cancelled the synthetic rides and the test Captains were set offline. The test accounts had no push tokens.

## Additional staging concurrency checks

The three scenarios previously covered only locally were then run on staging, using the deployed `ride-maps` service for Captain acceptance and authenticated app actions for decline and cancellation. Each round used one synthetic Customer and three synthetic Captains; the two Customer identities were alternated. Rounds ran sequentially, with competing actions within each round sent concurrently.

- Captain declines while two Captains accept: 10 of 10 rounds passed; each had one successful acceptance.
- Customer cancels while three Captains accept: 10 of 10 rounds passed; the Customer cancellation succeeded, the ride finished cancelled and no more than one acceptance succeeded.
- Captain attempts to accept another Captain's offer: 10 of 10 attempts were rejected without changing the ride, after which the valid competing acceptances produced exactly one winner.

After all 30 rounds, staging had no active test rides, no test Captains online, no offers crossing the test boundary and no test push tokens. These focused checks did not repeat the Realtime-event or real-phone checks.

## Staging test with a real Captain phone

The user's staging Captain account was temporarily added to the isolated test group. Synthetic routes were created near the phone's staging location, with two simulated Captains. The Customer and simulated Captain accounts were synthetic; the Captain phone was real.

1. The user accepted the first ride and reported seeing the normal To Pickup screen. The database confirmed that the phone's Captain accepted it. The simulated Captains' availability had become stale, so this first ride had only one offer and did not test competing acceptances.
2. A second ride produced three offers. A simulated Captain accepted, the database showed exactly one accepted offer and the phone's offer was cancelled. The user did not tap Accept and reported that the offer disappeared without an explanation. The app code dismisses an unavailable offer silently in this path.
3. A third ride produced three offers while the phone user and a simulated Captain both attempted to accept. The simulated Captain won, and the user reported seeing the message that another Captain had accepted. The user perceived a delay of around 2–3 seconds. The staging Edge Function log for the phone's 409 response recorded 4,588 ms of server execution; this is one observation, not an established latency distribution or a complete diagnosis.

All synthetic rides were closed, the simulated Captains were taken offline, and the real phone's Captain account was removed from the isolated test group. No background notification, real payment, or 125-user capacity test was performed in these phone checks.

## Limits

This was not a 125-user capacity test. Route previews used synthetic quotes and pickup acceptance used the zero-distance path; real Google Maps, device push notifications, payment and the Captain app's visible unavailable message were not tested. The staging isolation boundary remains in place, so only registered synthetic accounts can exchange offers with one another. The first run's lack of Realtime events cannot establish the cause by itself; the corrected monitor received events in the repeat.
