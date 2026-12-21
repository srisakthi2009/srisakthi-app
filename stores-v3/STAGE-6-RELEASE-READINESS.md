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
| Restore rehearsal | Passed (synthetic fixture only) | CI 50820418611: 16 records, two empty-emulator restore rounds, exact digest and ledger/purchase/technician reconciliation; invalid attempts rejected. Live recovery still unverified. |
| Concurrency/security | Passed for existing admin-only candidate in emulator; release review pending | CI 50826743323: admin-only matrix passed; live deployment parity and future staff-role design still pending |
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

## Stage 6.1 executed evidence
Run 50820418611 passed both business/security and browser jobs. Business/security logs show 285 tests passed, zero failed, including the named synthetic restore subtest in tests/combined-live-scenario.test.mjs (commit dcd620412693f0490e4d987c13a4de66afdce478). The fixture-only test uses fixed loopback emulator host 127.0.0.1:8089 and demo-stores-v3, runs the existing combined scenario, captures 16 records, clears disposable synthetic state, verifies the backup and reconciliation, restores in one emulator batch, verifies exact digest/count and missing member credentials, rejects a repeat into nonempty target, tests bad checksum, mismatched balance, duplicate path, forbidden path, missing receipt parent and pre-commit interruption, then repeats the restore from empty. This does not restore the user's saved 20-document file, test a general-purpose recovery tool, or establish production disaster recovery. No live database was accessed or changed.

## Stage 6.2 executed evidence
GitHub CI run 50826743323 passed both jobs after commit 52b8270ed84d53e9e4256b0677b4c9a3ab8e162e. 286 business/security tests and 13 mocked browser checks passed. The named admin-only policy test passed across all allowed business collections including receipt markers, revoked accounts, invalid membership, different sign-in provider, unknown and staff roles, client member escalation, unauthorized organization/root paths, and forbidden posted-record deletion. This is a test of firebase/firestore.stage4.9.draft.rules in a local emulator, not an independent audit of rules live in Firebase. The older firebase/firestore.rules file is the Stage 3 rules baseline, not the accepted application rule set: do not deploy it as the release candidate. No permissions were broadened. Owner must decide whether to pilot admin-only or design and test least-privilege staff roles before release.
