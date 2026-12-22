# Stage 7.2 — Offline recovery preparation (DEV only)
2026-12-22 IST. Do not deploy, merge, write to live Firebase, upload private backup files, or enable billing.

## Verification tool
Run locally from the stores-v3 directory: `node verify-recovery-audit.mjs path/to/private-backup.json`. Use a Node version with Web Crypto (CI uses Node 22). Output is aggregate counts and checksum, not document contents. Nonzero exit means stop and investigate. Only existing DEV/demo envelopes are accepted. There is no import or write operation.

Checks: envelope hash/size/allowlist/parents, canonical SKU and part IDs, movement arithmetic and nonnegative integer stock, linked balance and last movement, continuous connected quantity transitions, receipt supplier and line identity/counts/amounts, posting/reversal marker and ledger references, issue slip and returned quantity, orphan and ambiguous linked movements. The graph check anchors the last move but does not prove chronological ordering. This is a business reconciliation check, not complete field-schema validation, authentication, snapshot consistency or an assurance of backup completeness. In particular a missing whole independent zero-net history can be impossible to detect from the export alone.

Tests include synthetic valid mixed stock and adversarial cases with recomputed checksums, plus the existing 16-record emulator restore fixture verified before and after restoration. The recovery CLI is not embedded in the Android app and existing DEV APK need not be reinstalled for this change.

## Proposed operational procedure (owner approval before real use)
- Freeze inventory writes before export; private copies on two independent devices, verify again after copying. Proposed daily at close, keep 30 daily copies and 12 monthly copies, subject to owner approval and available storage. Monitor 10,000 document/20 MB cap; plan a different recovery mechanism BEFORE exceeding either limit. Never copy the development test records to production.
- Keep source backup read-only and keep Auth/membership setup and app release configuration separately (not part of the audit export); no credentials in backups or repository.
- In case of data loss: freeze writes; preserve evidence; verify backup offline; restore only via an approved method into a separate empty environment; reconstruct owner access separately; compare document counts and independent physical stock/ledger, receipt and technician balances. Do not restore over live records. Do not reopen writes until owner accepts reconciliation and rollback plan.
- A general production restore, managed backup configuration, credentials, signing and production deployment remain blocked. Synthetic emulator fixture is not a restoration of the operator's actual backup. Never declare disaster recovery ready from these checks alone.
