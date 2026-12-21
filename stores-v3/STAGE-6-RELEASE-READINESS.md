# Stage 6 — Release readiness (DEV only; no release authorization)
Date: 2026-12-21 IST. This checklist is a release gate, not a deployment script.
Scope: use stores-v3-dev and srisakthi-stores-dev only. Do not merge to main, deploy production rules, connect Invoice/CRM, or delete test records. Any production target, billing or distribution needs separate owner approval. Main baseline 634823e80b3646bc498032efc7c839e6c5459bff was verified unchanged.

## Evidence and known limits
- Web live scenario: 19/19 passed, test stock zero. CI 50813898356 passed; subsequent documentation-only CI 50819626882 was queued/in progress when checked.
- Android updated APK 50813849524 built and signed for DEBUG; physical-device login, dashboard, IN/OUT, negative stock denial, ledger and system-bar correction confirmed by operator screenshots.
- Backup file exported and checksum verified (20 records). CSV save picker observed; final success message and actual CSV content not independently supplied.
- Backup is an allowlisted two-pass audit export (10,000 documents/20 MB), not transactional, not a signed backup, not a tested restore. Auth users, organization metadata and membership are not exported.
- Current rules are admin-only. Do not advertise storekeeper/technician/viewer access or multi-organization production security as implemented. Part creation is allowed, update/delete are deliberately disabled in current candidate; decide corrections policy before real use.
- Dashboard reads parts/balances separately and limits collections to 1,000 records; pagination/large inventory behavior must be checked against operational needs.
- Debug APK is not production signing. CI runner debug keys may differ between builds. No release key in repository.

## Stage 6 gates
| Gate | Status | Evidence/acceptance |
|---|---|---|
| Development baseline | Passed | Stage 5 operator screenshots and CI |
| Restore rehearsal | Pending | Recover only synthetic allowlisted records to a local isolated emulator; verify complete reconciliation |
| Concurrency/security | Pending release review | Emulator deny tests and real deployment rules parity; unauthorized, inactive and privilege escalation checks; decide role model |
| Mobile operational QA | Partial | Confirm file contents, CSV import, purchase/reversal, technician issue/return, network loss, retry, rotation/back/keyboard |
| Release signing | Pending | Owner-approved key custody; stable package/signing, upgrade path and signed artifact verification |
| Fresh-start production plan | Pending approval | Separate explicitly approved environment, no test records transferred; approved master CSV or manual entry |
| Rollback and operations | Pending | Written backup cadence, restore drill, monitoring, access revocation, cutover/rollback plan |
| Production launch | BLOCKED | Explicit owner approval and all required gates satisfied |

## Restore rehearsal design — no live writes
1. Generate a deterministic synthetic backup using the existing development backup model; never request the operator's real/private JSON for this rehearsal.
2. Verify envelope schema, path allowlist, digest, record count, type limits and parent references. Reject unexpected fields and dangling IDs before writing. Check business invariants beyond checksum: SKU uniqueness/normalization, integer stock quantities, movement signs and references, purchase lines and posting/reversal links, technician issue/return limits.
3. Use an emulator-only target with explicit loopback host, disposable project ID and empty namespace; fail closed if any condition fails. Do not weaken or replace live Firebase rules. Any privileged emulator seed path must be unavailable against a live host; do not write credentials or production URLs.
4. Preserve exact IDs and timestamp encodings, restore parents before child records, compare canonical record set/digest, recalculate per-part stock/ledger and linked purchasing/technician balances. Stop on discrepancy. Inject corrupt checksum, duplicate path, missing parent, unknown collection, mismatched balance and interrupted restore; prove no live data touched.
5. Repeat from empty emulator and document results. No restore to live development or production without separate authorization; use approved supported production recovery after design review. Do not represent audit JSON as complete disaster recovery.

## Cutover decisions for later owner review
- Confirm owner-only starting access or additional staff roles and allowed actions; keep least privilege.
- Confirm separate production project and no legacy migration (fresh data only), master SKU import format, opening stock procedure, stock reconciliation.
- Decide hosting/distribution, stable release signing, backup frequency/retention and recovery targets; review quotas and costs before selecting any paid services.
- Keep Invoice and CRM independent. Future linkage is separate scope.
- Launch only after sign-off; otherwise retain development mode and test records.
