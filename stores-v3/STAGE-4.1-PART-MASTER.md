# Stage 4.1 — Part Master foundation (development only)

Development project: `srisakthi-stores-dev`; branch: `stores-v3-dev`. Stage 3 baseline verified. No changes to Firebase Console in this step; the deployed Stage 3 rules still deny business records. No production data import.

## Proposed initial schema

Path: organizations/sri-sakthi-electronics/parts/{partId}

| Field | Type | Constraint |
|---|---|---|
| sku | string | 1–64 printable ASCII characters, internal spaces allowed, trim outside spaces and normalize uppercase; SKU remains a string, including leading zeros |
| name | string | required spare part description; max 160 |
| brand | string | required; max 80 |
| category | string | product group; required; max 80 |
| location | string | rack/bin; optional empty string; max 80 |
| minStock | integer | 0–1000000 |
| active | boolean | true at creation; no archive changes in initial slice |
| createdBy, updatedBy | string | authenticated UID, not user-entered |
| createdAt, updatedAt | timestamp | server timestamp |

Confirmed by owner: Part Code unique across brands; codes can contain letters, digits, slash and other symbols. Design choice: case-insensitive ASCII SKU, 1–64 printable characters, trim external whitespace; preserve internal spaces and zeroes. Use deterministic Firestore document ID `P_` + normalized SKU with percent escaped to `%25`, then slash to `%2F`. Rules verify identical mapping, so encoded/literal percent sequences cannot collide. The UI displays SKU, not the internal ID. No existing business records are migrated. Non-ASCII codes remain unsupported until evidence of a need.

Do not put available stock or cost directly into the Part Master. Stock balances, receipt lines and immutable movements will be separately designed and guarded. Do not enable stock writes until their rules and concurrent posting tests are ready.

## Implementation
- part-model.mjs: pure validation, normalizes SKU, checks field lengths and minimum stock.
- parts.js: guarded development-only repository, transaction rejects duplicate SKU, server reads, initial listing maximum 100; no edit/remove/posting.
- tests/part-model.test.mjs: run `node --test tests/part-model.test.mjs` from stores-v3.
- firebase/firestore.stage4.1.draft.rules: candidate rules, **do not publish yet**. Previous malformed draft rebuilt from unchanged Stage 3 rules; review with emulator is still required. Admin-only create/read, no edit/delete, no stock writes; Stage 3 diagnostic access retained temporarily.

## Test gate before publishing candidate rules
Emulator: authorized create and get/list; denied unknown user, unauthenticated, wrong org, bad SKU/ID including slash encoding and percent collision, extra field, negative/fractional quantity, incorrect types, forged actor/time, attempt to update or delete existing part, direct stock write and role changes. Live dev smoke test must use synthetic data only. The app's npm dependencies and SDK runtime are not tested by pure validator tests.

Next: Part Master browser UI (new isolated file), rules emulator verification, then controlled development-only rules publication and synthetic data test. Before production: fully tested authorization, pagination, audit logs, data backup, remove diagnostic access and Android/web build.
