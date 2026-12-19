# Captain referral production preparation

Status: candidate only. No production referral migration, Captain OTA or dashboard deployment has been performed.

## Intended rollout

1. Complete a staging two-phone test covering signup with a valid code, operator approval, three eligible rides, flagged-ride review and the referring Captain's ₹50 wallet credit. Also test large fonts, sharing and an invalid referral code. Staging account restoration was reported failing and needs investigation if it blocks this test.
2. Recheck the live production schema, operator access, enabled campaigns, approval count, migration history and checkout changes immediately before release. Preserve existing changes; do not publish an unaudited bundle.
3. Apply `20261219085809_captain_referral_production.sql` first, followed by `20261219090203_operator_captain_referral_report.sql`. Backfill excludes deleted and re-onboarding accounts, and profiles with a non-approved application. Legacy Captain profiles without an application are included. Existing approved Captains are assigned codes without recreating their profiles.
4. Verify active approved Captain code coverage and format, no duplicate codes, operator-only access, existing offer function behavior, and no unexpected referral credits. Inspect security advisors and migration history.
5. After backend verification, publish the Captain Android OTA separately for `captain-1.0.10` and `captain-1.0.11` on `production-captain`. Verify each runtime and the exact bundle contents, and retain the previous update groups for rollback. These were the latest supported runtime updates when checked; confirm again at release.
6. Build the operator dashboard with production configuration, review the built assets and deploy to its production hosting target separately. Validate the Captains → Referrals page as an operator.
7. Confirm a controlled referral and monitor ride completion, review and wallet operations. Be clear that the credit becomes available in the wallet and cash-out follows the existing process.

The migration adds triggers to existing ride, application, and profile tables, so PostgreSQL will briefly acquire table locks. It does not rebuild the wallet table or add a wallet index. No planned app downtime is expected, but lock waits and deployment failures must be monitored and a zero-interruption outcome cannot be guaranteed.

## Isolated regression fixture

`supabase/tests/referral_production_fixture.sql` creates a minimal mocked schema for a disposable, empty PostgreSQL database; it is not a production schema migration. Run it, then the referral migration, then `supabase/tests/referral_production_regression.sql`. This checks backfill, eligibility branches, referral linking, the 3-ride credit, duplicate prevention, ride review hold/restoration and deleted-account code disabling. It does not replace staging tests or production schema validation.

## Release risks and constraints

- Only one referral per new Captain; the code can be changed in draft and is locked on submission.
- Three eligible rides after approval are required. Flagged rides await review, and later eligible rides can count in place of excluded rides.
- Old app bundles continue to operate but do not expose the code or entry field. An OTA is required for both supported runtimes; not every installed app will update immediately.
- The current production checkout contains pre-existing uncommitted wallet and dashboard changes. Verify their inclusion against the already published bundles before an OTA or dashboard deployment.
- A staging code is not valid in production and vice versa.
- Post-credit complaints can hold an unrequested referral credit; requested cash-outs recheck eligibility before payment. Paid credits require an operational decision if a later issue arises.
