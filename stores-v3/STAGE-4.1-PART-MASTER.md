# Stage 4.1 — Part Master foundation (development only)

Development project: `srisakthi-stores-dev`; branch: `stores-v3-dev`. Stage 3 baseline verified. No changes to Firebase Console in this step; the deployed Stage 3 rules still deny business records. No production data import.

## Proposed initial schema

Path: organizations/sri-sakthi-electronics/parts/{sku}

| Field | Type | Constraint |
|---|---|---|
| sku | string | 1–64 ASCII letters/digits/dot/underscore/hyphen, first char alphanumeric; normalized uppercase, document ID = sku |
| name | string | required spare part description; max 160 |
| brand | string | required; max 80 |
| category | string | product group; required; max 80 |
| location | string | rack/bin; optional empty string; max 80 |
| minStock | integer | 0–1000000 |
| active | boolean | true at creation; no archive changes in initial slice |
| createdBy, updatedBy | string | authenticated UID, not user-entered |
| createdAt, updatedAt | timestamp | server timestamp |

For this fresh dataset, deterministic SKU document IDs provide the unique key without a separate SKU mapping collection. This refines the Stage 3 proposal. Confirm whether vendors use the same code for different brands or use slash/space/non-ASCII codes before real data import. If needed, revise to a stable independent part ID and brand-scoped unique index. No existing business records are migrated.

Do not put available stock or cost directly into the Part Master. Stock balances, receipt lines and immutable movements will be separately designed and guarded. Do not enable stock writes until their rules and concurrent posting tests are ready.

## Implementation
- part-model.mjs: pure validation, normalizes SKU, checks field lengths and minimum stock.
- parts.js: guarded development-only repository, transaction rejects duplicate SKU, server reads, initial listing maximum 100; no edit/remove/posting.
- tests/part-model.test.mjs: run `node --test tests/part-model.test.mjs` from stores-v3.
- firebase/firestore.stage4.1.draft.rules: candidate rules, **do not publish yet**. Admin-only create/read, no edit/delete, no stock writes; Stage 3 diagnostic access retained temporarily.

## Test gate before publishing candidate rules
Emulator: authorized create and get/list; denied unknown user, unauthenticated, wrong org, bad SKU/ID, extra field, negative/fractional quantity, incorrect types, forged actor/time, attempt to update or delete existing part, direct stock write and role changes. Live dev smoke test must use synthetic data only. The app's npm dependencies and SDK runtime are not tested by pure validator tests.

Next: Part Master browser UI (new isolated file), rules emulator verification, then controlled development-only rules publication and synthetic data test. Before production: fully tested authorization, pagination, audit logs, data backup, remove diagnostic access and Android/web build.
