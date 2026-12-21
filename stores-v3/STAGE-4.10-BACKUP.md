# Stage 4.10 — Development backup export and verification
Only project `srisakthi-stores-dev`, organization `sri-sakthi-electronics`. No production, Invoice, CRM or main-branch changes.

## Usage (after Stage 4.9 candidate rules are approved and published to DEV only)
1. Download `stage4-backup-dev.html` from the development branch and open in Chrome. Sign in with the development admin account only.
2. Pause ALL stores writers, including other admins/devices. Tick the confirmation and click Download Development Backup.
3. Two independent paginated reads of the allowlisted Stores paths must produce the same SHA-256 record digest. A changed dataset, denied query, unsupported field type, or size limit stops export; there is no partial-success file.
4. Save the JSON privately on a separate device or protected storage. Do not share it publicly. Verify the file locally using the separate verification control, which does not need sign-in and does not upload the file. The offline verifier is in a separate inline script, independent of Firebase SDK loading.
5. Resume data entry after export.

Scope: parts, stock balances and movements, suppliers, purchase receipts and lines, posting and reversal markers, technicians and issue slips. No membership or credentials. Firestore timestamps retain nanoseconds. Maximum 10,000 documents and 20 MB, pages of 100; two scans can consume substantial reads. SHA-256 detects accidental modification; it is not a signature. Matching scans do not establish a transactional snapshot, or prove recovery completeness. No restore/import-to-database facility; this is an audit export, not managed disaster recovery. Future restoration requires a separate isolated recovery plan and stock-ledger reconciliation tests. No scheduled backups. This tool intentionally fails closed on unknown field types.
