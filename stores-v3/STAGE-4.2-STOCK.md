# Stage 4.2 — Stock IN / OUT and ledger (development only)

## Status
- Stage 4.1 live smoke test: owner screenshot shows connected development admin, TEST/0001 stored, duplicate rejected.
- Stock model: 26 tests; Part Master model 17; previous part rules 28; paired stock rules 43. GitHub Actions run 50589647765 passed all 114 on 2026-12-20.
- First stock rule run detected two concurrent transaction retry failures. Fixed through bounded same-operation retry, without loosening rules. Actual transaction tested with full SDK against isolated demo emulator.
- Browser test page syntax and mocked DOM event flow checked locally; actual browser launch not available in executor and live browser/Firebase stock smoke test pending. Page uses Firestore Lite just like Stage 4.1.
- No changes to deployed Firebase rules or real data by these commits.

## Model
Organizations/sri-sakthi-electronics:
- stockBalances/{partId}: availableQty (integer, 0–1 billion), lastMovementId, updatedBy, updatedAt, partId.
- stockMovements/{movementId}: exact partId, SKU, receipt/issue, qty (1–1 million), reference, beforeQty, afterQty, createdAt, createdBy. Immutable; no deletes or edits, even for dev admin. No real invoice, receipt, technician or CRM linkage in this slice.
- Exact part lookup, current balance, latest ledger page with up to 100 records, current-page filter, paging. Future indexed per-part search and reports not yet implemented.
- Paired writes enforced with getAfter; no balance-only or movement-only direct writes. Same operation ID retry is idempotent and acknowledges historical afterQty, not current balance.
- Reference mandatory. Only active development admins. Use test data and one browser tab for smoke testing; a pending operation is stored locally per UID, not a password. If browser local storage is disabled, posting is blocked. Never clear pending data after an uncertain network error; retry same operation.
- No stock adjustment, returns, reversal, costing, supplier receipts, issue slips, backup, or Android build yet.

## Next controlled live test
1. Confirm project srisakthi-stores-dev, database (default). Publish only firebase/firestore.stage4.2.draft.rules, after confirming the existing Stage 4.1 rules have not been independently changed. Do not deploy via CLI.
2. Download stage4-stock-dev.html and open locally in Chrome. Login with development credentials.
3. Find existing TEST/0001, verify starting balance (expected zero for first run). Post Stock IN 10 (DEV-IN-001), Stock OUT 3 (DEV-OUT-001); expected balance 7. Attempt Stock OUT 8 and verify rejection and no third movement. If nonzero starting stock, calculate expected values from actual starting stock and use an issue larger than available balance.
4. Screenshot successful ledger and negative-stock rejection. No production data, no real business records, no main merge; existing invoice/CRM untouched.
