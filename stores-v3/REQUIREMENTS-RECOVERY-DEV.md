# Stores V3 — R01–R48 recovery development

Owner approved final requirements and technical decisions on 2026-12-23.
Scope: stores-v3-dev branch only. No production writes, releases, main branch
changes, Invoice or CRM integration. Existing production records are retained.

## Increment 1 — isolated domain foundation

The new recovery-stock-model.mjs is deliberately not wired to existing screens
or Firebase, and does not change the existing deployed application schema.
It implements canonical product groups, master validation, lookup-derived purchase
lines, integer-paise fixed-rate snapshots, FIFO allocation, return planning and
three independent age summaries. Legacy unknown rates/dates must remain explicit.

| Requirement range | Current status / remaining work |
|---|---|
| R01–R03, R29, R36–R38, R45 | Part validation and purchase-line lookup/snapshot unit-tested; master editing, audit, purchase invoice, import/export and UI pending |
| R04–R10, R37–R38, R42, R45 | FIFO allocation unit-tested; atomic posting, multi-line purchase, adjustment, duplicate prevention, opening and migration pending |
| R11–R16, R39–R40, R43 | General-stock disposition plan unit-tested; technician/slip persistence, linked returns and old-part receipt pending |
| R15, R17, R20, R23, R27, R41, R43 | Customer-replaced defective intake, claim transition matrix, CN reconciliation and screens pending |
| R18–R27, R43, R45 | Three aging calculations unit-tested; inventory valuation totals, low/zero reports, drill-down, filters, exports and dashboard pending |
| R28, R44, R45 | Separate tools/uniforms management pending |
| R30, R32–R34, R46–R47 | New schema authorization, audit, daily backup and isolated verified restore pending |
| R31, R35, R48 | Navy/gold desktop and Android design, responsive performance, full acceptance matrix and controlled rollout pending |

No row is marked accepted until the complete corresponding workflow has passed
integration, security and user acceptance tests.

## Design details and integration gates

- Store quantity is held in inward batches. FIFO uses inward date, then a posting
  sequence and stable batch ID. A trusted posting mechanism must allocate sequence,
  enforce unique operation IDs, and commit all affected rows and audit atomically.
- Fixed rate in paise is captured at inward. Historical line values are exact
  decimal integer strings of paise, not actual supplier invoice or cash amounts.
- Stock level validation requires min <= reorder <= max; legacy missing fields
  require review, not defaulting them to real values.
- Unknown inward dates block FIFO for that SKU pending reconciliation. Known-date
  batches with unknown rate propagate null rates and separately counted quantities.
- Technician issue/disposition plans operate on outstanding original allocations.
  A defective disposition represents consumption of good issued stock combined with
  receipt of the *old* customer part. It signals required intake; it is NOT a
  complete defective transaction. If consumption was already posted separately,
  old-part intake must link it without another decrement. New damaged stock is an
  audited adjustment exception, not a credit-note intake.
- Client-side validation is not a security boundary. Before enabling any new
  writes, prove admin authorization, atomic ledger/balance updates, FIFO integrity,
  race/retry safety, immutable history and deny-by-default rules in isolated
  development tests. If a trusted server or billing is required, seek owner approval
  before enabling a paid service. Never weaken deployed rules for convenience.
- No new full release, APK or production deployment is authorized by this increment.
- Run node --test tests/part-model.test.mjs for baseline part and new recovery tests.

## Increment 2 — purchase/stock persistence candidate (2026-12-27)

Trusted server transaction service added under src/services/recovery-posting.mjs.
Isolated data path: organizations/sri-sakthi-electronics/recoveryV1/core.
Collections: masters, suppliers, balances, batches, receipts, ledger, operations.
Existing data is untouched. Each SKU must have an explicitly reconciled balance
before new postings; the migration/opening-balance workflow is pending.

- Multi-line purchase captures master autofill, invoice/order/remarks and actual
  tax if known, fixed-rate snapshots, receipt, batch, balance and immutable ledger
  in one atomic transaction. Retry operation ID is bound to actor and command;
  supplier + normalized invoice number prevents duplicate posting.
- Stock OUT checks matching active master, full active batch total, then FIFO by
  original inward date, posting sequence and ID. It records one ledger event
  and updates the source batch quantities and balance. Insufficient stock, missing
  reconciliation and unknown chronology are refused.
- Standalone recovery-candidate rules only permit bounded admin reads; all client
  writes denied. Existing active rules and Firebase configuration are unchanged.
  The existing dev emulator workflow includes a candidate authorization test;
  this standalone file must NEVER replace existing production rules.
- Local tests use an atomic serial in-memory transaction fake, not real Firebase;
  actual server SDK transaction/concurrency and emulator integration still required.
  Trusted endpoint must verify ID token and derive actor UID/provider itself.
  No endpoint or server deployment has been enabled; billing approval would be
  required before enabling paid services. The candidate Admin SDK adapter
  refuses absent/mismatched project identity, and needs emulator verification.
- Temporary safety bounds: 40 distinct purchase lines and 200 active batches per
  SKU for one stock OUT. No partial FIFO posting on overflow. Future scaling
  must verify bounded allocation and concurrency; no silent truncation.
  Supplier invoice uniqueness currently spans all dates (review fiscal-year
  reuse before rollout). Batch query may need a composite index for partId and
  quantity; add/test index in isolated environment before deployment.
- Pending: server SDK integration, authenticated invocation, migration validation,
  master/supplier audited administration, stock adjustment, technician/defective
  integration and all UI/production acceptance. This is a candidate, NOT a live
  feature or completed Phase 2.
