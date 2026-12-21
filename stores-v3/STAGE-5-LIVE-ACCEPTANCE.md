# Stage 5 — Development live acceptance

Date: 2026-12-21 (India time). Project: `srisakthi-stores-dev` only.
Evidence: operator supplied screenshot at 17:56 showing **ALL 19 CHECKS PASSED — Final test stock 0. Test records retained.** Test part: `LIVE/CFC8966C53C9F5BBFBFC`.
Earlier operator screenshot at 17:46 showed successful integrated admin session and loaded stock dashboard.
The test exercised the combined scenario in `stage5-combined-live-test.html`, including stock posting and retry, over-issue denial, purchase posting and compensating reversal, technician issue and return, CSV parsing/report generation, test-scope backup checksum, login/logout access checks. The run used new test records and left the test part at zero stock; audit records remain.
The rules publication screenshot at 17:42 showed the development project and a new published rules revision; the subsequent scenario passed.
GitHub CI: run 50799119103 — business tests and mocked browser integration success. Live acceptance is operator-reported screenshot evidence, not a direct independent database audit.

Scope: integrated web app development acceptance. This is not production release approval. Full database backup download and restoration, Android packaging/device acceptance, production migration and integration with Invoice/CRM are separate work.

## Android development device smoke test
Operator screenshots, 2026-12-21 IST: original debug APK from run 50801502596 installed successfully; 19:01 dashboard loaded two active test parts, zero stock units; TEST/0001 IN at 19:05:51, balance 10; OUT at 19:08:16, balance 0; subsequent attempted OUT 10 denied as insufficient stock. Ledger shows both movements. These screenshots confirm live development login, reads, writes, ledger, and over-issue prevention on the device. Other mobile module flows, native file picker/exports, and full restore are not yet device-verified. Original APK has an observed status/navigation bar overlap; Android-only native viewport fix committed at af97b6cda22f11ebf65134c385c5ec8573112e48, pending build and physical-device recheck. No production release approval.

## Updated Android APK and file export checks
Operator screenshot 19:33 IST shows updated APK connected to Development with visible top and bottom system bars outside the content viewport. Android build 50813849524 succeeded including APK package/signature validation; development automated CI 50813898356 succeeded. 19:38 backup export reported 20 documents; 19:40 local verification reported PASS, 20 documents, checksum matches, generatedAt 2026-12-21T14:07:48.333Z. 19:42 screenshot shows the native CSV save picker with stores-v3-dev-stock.csv selected and previously saved similarly named 279-byte files; operator acknowledged next step, but a final CSV success message and CSV contents were not independently supplied. Treat CSV save UI as verified, export completion as operator-indicated only. Backup integrity check is not a restore drill. Other mobile module-specific flows are covered by web combined testing, not all physically re-run on Android.

Release gate: development web acceptance and Android core smoke test passed; production deployment not authorized. Before production: plan independent isolated restore rehearsal, verify production permissions/role matrix, release signing and distribution, operational backup/restore, and staged cutover. No live business records or production systems modified.
