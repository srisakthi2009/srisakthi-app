# Stage 4.5–4.6 development only

Candidate rules: firebase/firestore.stage4.5.draft.rules. Do not deploy to production. The GitHub workflow uses only the synthetic demo-stores-v3 emulator, with no project credentials. Live rules have not been upgraded by this work.

- stage4-technician-dev.html: admin only, technician master, single-part issue slips, partial return, outstanding quantity guard, immutable movement ledger and atomic stock balance update. Same operation IDs replay safely. No multi-part slip or edit/cancel/reversal workflow.
- stage4-reports-dev.html: read-only stock dashboard, stock filter, low/out-of-stock and CSV export. The independent scans are capped at 1,000 per collection; partial data is labelled and absent balances are unknown when incomplete. This is not a transactional snapshot or a backup. Import SKU as text in Excel to preserve leading zeroes.
- Automated combined test: create part and supplier, block duplicate across brands, post purchase, issue and return, verify stock and report, replay purchase without duplicate.
- Remaining: receipt-level finalize/reverse, integrated app and user roles, Excel import, backup/restore and Capacitor build, development-only browser acceptance. Standalone screens have not received live browser acceptance.

Never merge to main, change Invoice or CRM, or access production data as part of this stage.
