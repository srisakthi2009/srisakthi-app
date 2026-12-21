# Stores V3 — Admin-only development release candidate
Date: 2026-12-21 IST. Owner selected **Admin only**; staff and technician login permissions are intentionally not enabled. Technician records and issue/return module remain usable by admin. This is a test-only release, not production launch approval.

## Package contents and use
- stores-v3-dev.html: integrated web app, open in Chrome and log in with the development admin.
- stores-v3-dev-debug.apk: exact already device-tested Android development artifact from Actions run 50813849524 (commit af97b6cda22f11ebf65134c385c5ec8573112e48), not a fresh-build or production-signed APK.
- SHA256SUMS.txt: checksums for package integrity; SOURCE.txt identifies inputs.
- development-rules-reference.txt: accepted Stage 4.9 candidate rules for reference only. Do not paste or deploy automatically.
- Stage 5 and Stage 6 evidence: accepted live scope, known limitations and release gates.
- Keep the zip and backup files in private storage; no passwords or credentials in release files. Do not re-install the already working Android APK merely to repeat the same test. If reinstall is required, use this exact package, verify checksums, and use the Development account.

## Evidence
Web live 19/19; Android live stock smoke/revised safe area and backup checksum confirmed; emulator synthetic restore 16 records; admin-only security policy matrix; 286 automated business/security and 13 mocked browser checks passed, CI run 50826743323. CSV native save picker and existing files were observed; final CSV saved status/content not independently verified. Other module-specific Android flows and network-loss QA remain partial. A synthetic emulator restore is not a general production recovery facility or restore of the user's saved file. No authorization to merge, migrate, deploy or write production data.

## Production readiness — separate approval required
1. Maintain independent Stores project, not existing Invoice/CRM; confirm target project ID and operator admin account before configuring. Development project contains synthetic records only, never promote these records.
2. Confirm fresh data only, part master import and opening stock workflow; choose actual stock reconciliation and inventory volume limits. Fix/report the current 1,000-record summary limit and create-only part master policy if operational requirements exceed them.
3. Define verified production recovery, backup schedule, retention and restore procedure. The current export is a nontransactional audit file; no generic restore UI. Do not use it as sole disaster recovery.
4. Prepare secure owner-only admin onboarding, membership revocation and existing live rules comparison. The older firebase/firestore.rules is Stage 3-only, NOT the accepted Stage 4.9 reference. Production rules must be separately reviewed and deployed only with approval.
5. Decide host, access and signing/distribution. Existing APK is dev-only debug and not production-signed. Release keys must be controlled by the owner, not stored in Git or chat. Do not enable billing or managed services without approval.
6. Pilot, reconcile, confirm backups and roll back by stopping new writes if issues arise; do not delete audit records. Do not alter main, Invoice or CRM.
