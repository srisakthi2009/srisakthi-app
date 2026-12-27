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

## Increment 3 — opening reconciliation and technician transactions (2026-12-27)

Phase 2 GitHub security workflow completed successfully. Added one-time opening
reconciliation and general technician issue/return transaction candidates.
No existing production or development database records have been read or written.

- Opening requires an explicit owner-reviewed count, evidence reference and batch
  breakdown. Zero opening is explicit. Existing balance, opening marker or batch
  history blocks reinitialization. Unknown historical date or rate stays null;
  unknown dates block FIFO until reconciled. This captures review evidence, not
  independent verification of the physical count/legacy export. Admin review
  interface and controlled migration remain pending.
- General technician issue: multi-SKU slip, transactionally reduce store batch
  balances and create technician outstanding allocations with original FIFO
  provenance. Retry is idempotent. No customer or call fields. Active technician
  master required.
- Good/Unused returns restore original batch and historical valuation; Used/Consumed
  closes technician quantity only. Return date cannot precede issue. Correct
  technician/slip/part and sufficient outstanding mandatory. Duplicate return
  retries are no-ops. Original batch identity/date/rate checked before restore.
- Defective intake is deliberately NOT enabled by return service. Register old
  customer part separately linked to consumed quantity (next increment), without
  restoring the old part into good stock or consuming a new part again.
- Added openings, technicians, technicianIssues, technicianOutstanding and
  technicianReturns to isolated candidate admin-read allowlist. Client writes
  remain denied. Existing deployed rules unchanged.
- Local selected tests: 131 passed, 0 failed (10 additional tests, 31 recovery
  tests total, 100 original). Atomic serial fake exercises business contract,
  not real Admin SDK concurrency. Expanded emulator rule test runs in dev CI.
- Temporary safety bounds persist: 40 distinct lines, 200 active FIFO batches
  per SKU, and at most 200 allocated batches across an issue transaction.
  Scaling and actual SDK/transaction limits must be validated before release.
  Pending also: audited master management, authenticated server endpoint,
  emulator SDK/concurrency testing, real migration review, adjustment, defective
  and claim workflow, reports, UI, restore and whole requirement acceptance.

## Increment 4 — old customer defective, CN and adjustments (2026-12-27)

Phase 3 GitHub security checks passed. This candidate adds R41/R17 and R42
domain transactions, not a deployed UI or server endpoint.

- Old customer part intake must link an existing Used/Consumed technician return.
  Cumulative linked quantity cannot exceed that consumption; original and old
  part codes can differ. No good stock or technician quantity is decremented
  during intake. New damaged stock is refused in this path. Old part master is
  required; its fixed-rate valuation at receipt is labelled separately from
  expected claim and actual CN, missing valuation remains null.
- All 17 recovered status labels, strict sequential candidate transitions,
  alternative approved/rejected warranty branches. Rejected claims go straight
  to Closed with documented outcome/disposition and no received CN. Approval
  requires actual CN and evidence of verification/adjustment before closure.
  Status revisions, dates and event history are protected against stale edits
  and retry duplicates. Evidence fields captured at applicable transitions.
- Physical location (store, transit, company, documented final disposition) is
  separate from claim status; a closed record returned to store is still physically
  present. The disposition records an already documented action, not permission
  to dispose of inventory. Pending-not-received expected claim values and actual
  received credit are separate; they do not affect good stock value or cash.
  CN amounts are claim-level allocated amounts; shared company CN total and
  duplicate allocation reconciliation must be implemented before release.
  Strict workflow/evidence assumptions, claim branch exceptions and CN allocation
  rules need owner validation at acceptance; no stage skips are currently allowed.
- Admin-only physical count adjustment records expected count, verified count,
  mandatory reason/evidence/remarks, delta, actor and ledger. Stale counts refused.
  Loss and damage cannot increase stock. Damaged new stock removes the identified
  physical batch (single batch per adjustment); other negative counts allocate
  FIFO. Positive corrections require explicit historical date/rate or null;
  no current master price or age fabricated. No adjustment enters claim register.
- Added four recovery collections to candidate admin read allowlist; all browser
  direct writes remain denied. Tests expanded in development CI.
- Local selected suites: 141 pass / 0 fail, 10 new tests (41 recovery total).
  Still serial atomic fake, not real Admin SDK concurrent transactions.
  Pending: shared CN reconciliation, defective report/filter/UI, authenticated
  server/SDK emulator integration, migration/actual counts, full R01–R48 testing.

## Increment 5 — dashboard and aging reports (2026-12-27)

Phase 4 GitHub security workflow completed successfully. Added pure recovery
report model, synthetic fixture and responsive Navy/Gold dashboard preview.
The preview does not connect to Firebase, read business records or replace
the integrated desktop/Android application.

- Report input is a complete CURRENT snapshot, not a historical as-of ledger.
  Consistent snapshot acquisition is pending the trusted server integration;
  complete flag must be set by that verified acquisition, never by client data.
  Master/balance document IDs must be provided by adapter as partId. Positive
  FIFO balances must reconcile to stock quantity; missing/repeated records,
  missing invoice provenance and inconsistent technician allocations fail closed.
- Good stock = store plus technician outstanding. Physical defective stock
  only includes parts physically in store (even closed if returned to store).
  Pending-not-received CN pipeline includes dispatched/company parts, excludes
  rejected/closed and already received CN; expected vs actual amounts separate.
  Shared multi-claim CN amount reconciliation remains pending.
- Three inclusive 45+ metrics use original inward/issue/arrival date;
  buckets 0–30,31–44,45–60,61–90,91+,Unknown. Unknown date/rate separate;
  valuation uses exact integer-paise arithmetic. Inactive masters with existing
  stock remain in valuation, active masters only for zero/low/reorder alerts.
  Unreconciled counts are not shown as zero.
- Ten reports, brand/group/technician/age/search filters, actionable KPI drilldowns
  and formula-safe filtered CSV. Group/brand valuation is good stock only.
  CSV requires SKU imported as Text in Excel to keep leading zeros; native XLSX
  import/export and full claim detail/export remain separate follow-up.
- Local selected suites 149 passed, 0 failed (8 new report tests).
  Browser smoke test added to existing GitHub browser CI (desktop 1440px,
  mobile 390px, drilldown, filter, CSV, no external network). Local Chromium
  executable unavailable, so browser results remain pending CI.
- Preview is synthetic, no production links or deploy. Pending: real snapshot
  reads and authorization, pagination/performance, production dashboard wiring,
  desktop/Android acceptance, tools/uniforms, complete import/export, backup/restore
  and all R01–R48 tests.

## Increment 6 — company assets / tools and uniforms (2026-12-27)

Phase 5 GitHub development workflow completed successfully, including its
browser test job. R28/R44 candidate transactions and report computation added.
The asset register is separate from spare parts, FIFO, credit note and good
stock valuation. No live Firebase records, release or existing UI changed.

- Exact approved categories: Uniform, Tool Kit / Tool Bag, Machine & Meter,
  Safety Gear, SIM / ID Card. Canonical code retains leading zero/slash;
  global case-normalized serial uniqueness enforced for tagged units (qty 1).
  Untagged units can be replenished at same registered unit value; changed
  valuation requires separate asset code/lot. Unknown unit value/deposit null.
- Atomic admin registration, replenishment, technician-specific issue and
  partial disposition with replay/operation conflict safeguards and append-only
  assetEvents. Only New/Good/Serviceable items enter available stock or are
  issued/returned as usable; damaged/lost dispositions require evidence and
  remarks and do not increase usable stock. Date order, outstanding quantity,
  active asset/technician and balance invariants validated.
- Returned quantity goes back to available. Damage/loss closes custody and stays
  separate; assignment mixed outcome status favors lost, then damaged, with all
  counts retained. No auto write-off, recovery, repair, or money movements.
  Deposit is nominal assigned per-unit value, not received cash or refund.
- Asset report reconciles assignments to register, available/assigned/damaged/
  lost balances & known values, technician-wise pending returns/deposit,
  statement rows and search/filter. Generic CSV serializer from report model
  can export these rows; UI export and native XLSX still pending. Adapter must
  supply eventId from doc ID and a consistent complete snapshot.
- Local selected tests 157 pass, 0 fail (8 new asset tests). Expanded isolated
  admin-only read / no client write rules test; CI pending this checkpoint.
  Fake transaction tests are not actual Admin SDK concurrent tests.
- Candidate decisions (condition vocabulary, same-value lots, priority display
  of mixed outcomes and monotonic dates) require owner acceptance. Separate
  master edit/deactivate, damaged/lost repair/recovery/retirement, store-located
  damage/loss and bulk assignment UI remain pending. No deposit payment or
  asset accounting/finance integration authorized.

## Increment 7 — Excel/CSV import candidate (2026-12-27)

R45 development-only candidate: five exact CSV templates (part, supplier,
technician, opening and purchase). Typed worksheet-cell matrix input supports
a future XLSX decoder; native XLSX file decoding/generation and actual Excel
UI are NOT implemented. Text identifiers preserve zeroes and slash before
canonical part-code normalization. Use text-format identifier columns in
Excel, ISO date text, and whole integer paise for rates/tax. Formula-like
text rejected except ordinary international phone numbers; CSV report export
escapes formula prefixes. Limits: 200 rows, 1 million CSV characters,
500 characters per cell, existing 40-line invoice and 200-batch opening
limits. Row numbers are logical CSV records, not physical source line numbers
when empty or multiline lines exist.

- Preview validates exact headers, existing and duplicate masters/invoices,
  active references, approved group, required fields, verified opening and
  batch sums, and repeated invoice/opening header agreement. One invalid
  row blocks the entire preview. Complete snapshot must come from a trusted
  server; never accept a client-asserted snapshot. Error report CSV provided.
- Candidate execution requires verified password-admin membership, explicit
  approval, identical regenerated preview digest, and transaction-time
  validation. Master create is audit logged, cannot overwrite and creates no
  stock balance. Opening and purchase call existing guarded posting logic;
  purchase uses reviewed master snapshot and rejects changed details before
  the transaction writes. Deterministic operation IDs bind approval to plan.
- Each command is atomic, not the whole file. On failure, stop and report
  completed, failed, pending rows. A real file-level resume/reconciliation
  workflow and authenticated snapshot acquisition remain pending. No
  production data, live import, deployment, native XLSX, or import UI changes.
- Selected local unit suite: 165 pass, 0 fail (8 new import scenarios), fake
  transactions only. Isolated masterEvents collection candidate rules expanded;
  GitHub workflow/emulator and actual SDK integration remain separately gated.
- Existing report CSV serializer is reused for errors; final export UI for
  all reports, detailed purchase/CN exports and native workbook integration
  remain pending. Exact template fields/units and reject-all preview policy
  are candidate design decisions for acceptance testing.

## Increment 8 — Manual backup / recovery rehearsal candidate (2026-12-27)

R47 offline development candidate only. The format is scoped to the recovery
namespace and its 21 exact collections, including zero-quantity historical
batches, audit events and operation replay records. No auth members, CRM,
invoice module, signing keys or production records are included. JSON schema
v1, canonical sorted records and field keys, SHA-256 checksum, record counts,
and stock/aging/CN/asset summary. Strictly bounded 10,000 documents / 20 MiB;
plain JSON safe integer numbers only, no raw Firestore SDK objects. Known secret
field names rejected; this is not a general secret detector or encryption.
Sensitive business data must be stored privately, with independently retained
checksum/backup copies. No scheduled backup or automatic restore.

- Require consistent complete, paused, explicitly development-scoped snapshot.
  These flags are a trusted-adapter contract, not actual enforcement of pause,
  consistent reads, or authenticated export yet. Timestamp encoding preserving
  seconds/nanoseconds and authentic server-generated backup manifests pending.
- Verify exact collections, document identities, schema, checksum, manifest,
  receipt totals, normalized invoice uniqueness, reference and operation
  provenance, opening and historical sequence, per-batch origin and ledger
  quantity conservation, technician custody by originating batch, consumption
  claim linkage/revision history, asset serial/custody and event totals.
  Compare available/technician/defective/45+ stock, known/unknown values,
  pending/received CN, and separate asset quantities/values.
- Restore rehearsal accepts explicit confirmation and reviewed checksum, only
  a new internal isolated memory target. Clone, recompute and verify the full
  readback before making it available. Reject target reuse, foreign targets,
  invalid snapshots and corruption. Tests also rehydrate transaction fake
  and confirm operation replay does not re-post the purchase.
- IST daily backup due-date calculation implemented; actual manual download UI,
  last verified timestamp persistence, admin-authenticated snapshot acquisition,
  write-pause enforcement, signed manifest/encryption policy, and real isolated
  Firestore restore (including timestamps, indexes, concurrency and full
  reconciliation) are not implemented. Checksum does not prove authenticity or
  completeness; no production restore authorization or procedure executed.
- Selected local suites: 173 passed, 0 failed (8 additional backup/rehearsal
  tests). Tests use synthetic data and memory fake, not an SDK or live Firebase.
  Full schema/finance audit, adversarial/security integration and R01–R48
  acceptance remain pending. No Production / main / Invoice / CRM change.

## Increment 9A — Trusted server integration candidate (2026-12-27)

Development-only server module and Fetch Request/Response bridge; no
initialized credentials, live SDK session, server listener, deployment or
production access. No dependencies added. Only configured
srisakthi-stores-dev Auth and Firestore permitted; bearer Firebase ID token
verification with revocation checking, audience/issuer/provider/UID checks
and active password-admin membership enforced on every action. Actor, project,
snapshot and arbitrary collection paths are not accepted from request JSON.
Only explicit action routes, bounded JSON POST request, no cookie-based auth,
no wildcard CORS, no-store response and generic bridge errors (raw SDK errors
not returned). HTTPS deployment, error codes suitable for UI, dependency
pinning, rate limits, abuse monitoring, App Check review, actual IAM/security
and Firebase SDK integration remain pending.

- Connects existing master create, opening, purchase, stock out, technician
  issue/return, defective intake/status, adjustments and four asset actions.
  Dashboard/report, CSV, asset report, import template/preview/execute,
  backup pause/export/verify/resume/due actions share the trusted boundary.
  No restore route, client role edits, generic writes, Invoice or CRM routes.
- Single bounded server transaction reads active membership and complete
  required collections for each report/import/backup; no caller-supplied
  snapshots or partial result if 10,000-doc cap exceeded. Report as-of date
  from server IST. Firestore Timestamp candidate codec retains integer seconds
  / nanoseconds using reserved tag; decoding and SDK round-trip restore pending.
- Manual backup pause is stored in isolated controls/backup; all recovery
  postings check it inside their transaction, including import execution.
  Admin who initiated pause must resume matching ID; choose a fresh unique
  pause ID each time. Owner disables/loses access while paused requires a
  separate approved recovery procedure (no automatic fail-open). Client rules
  deny control reads/writes. Backup snapshot transaction checks owner and
  pause ID, export does not auto-resume; independent private backup storage
  and checksum verification before explicit resume. Controls are excluded
  from inventory backup. No actual live pause or write executed.
- 182 selected local tests pass / 0 fail (9 new integration scenarios).
  SDK-shaped fake tests, not real Admin SDK or concurrent Firestore locking.
  Candidate rules control-denial added for existing emulator CI. No production
  auth, real SDK transaction, quotas/performance, real restore or release
  acceptance verified. Source review: Firebase Admin token verification and
  revocation docs; Google Cloud Firestore Node transaction docs.
- Next 9B: actual UI workflows and API wiring, native XLSX, audited master
  editing/deactivation, complete report/export, and R01–R48 acceptance mapping.
  Real development emulator/SDK and deployment review precede any live pilot.

## Phase 9B1 — Responsive Stores application UI candidate (27 Dec 2026 IST)

- Separate, sample-only Navy & Gold preview with desktop sidebar, horizontally
  scrollable mobile navigation, inventory dashboard (8 metrics including all
  three 45+ aging drilldowns), alerts, report filters/CSV export, and part/
  supplier/technician creation. Uses approved 13 product groups and text SKUs.
- Purchase/inward multi-line fixed-rate lookup, quantity-based reviewed lines,
  stock OUT with server FIFO, and verified opening (one batch or zero). Explicit
  review/confirmation, same operation ID on retry, no automatic retry. Exact
  decimal rupee-to-paise conversion. CSV template/preview/confirm interface
  targets the prior server contract; unavailable in disconnected sample mode.
- Dev-only injected bearer client and admin-only read-only part lookup server
  action, no deployed endpoint, no Firebase access, no default live connection.
  Sample HTML blocks all writes. Real login/token provider and trusted HTTPS
  route not wired; preview requires module-capable HTTP server.
- 270 local pure/model/fake-server tests passed, 0 failed (8 selected suites,
  including 3 new lookup/client/sample tests; broader selection than 9A).
  Syntax checks passed. Desktop 1440px/mobile 390px and simulated retry browser
  checks added to the existing CI browser runner; local Chromium executable
  unavailable, so browser checks are pending GitHub Actions.
- Not release ready: technician issue/return, defective/CN, adjustment, tools
  and uniforms, backup/recovery, drilldowns, master edit/deactivation, native
  XLSX, actual logo, full ledger UI and real emulator/live integration pending.
  SS monogram is a placeholder. Review state not durable across page reload;
  verify server ledger before restarting uncertain postings. No main,
  production, invoice, CRM or paid-service changes.

## Phase 9B2 — Remaining workflow interfaces (27 Dec 2026 IST)

- Phase 9B1 GitHub workflow completed successfully, including mocked desktop/
  mobile Chromium integration and isolated demo Firestore rules job.
- Added general-stock technician multi-line issue, linked good/used return and
  outstanding custody views; customer-replaced old part intake linked to a
  consumed return; claim register, revision-based lifecycle with dynamic
  evidence fields, actual vs expected CN amount; physical count adjustment
  with expected balance, reason, evidence, batch selection and audit history.
  Asset register, additional units, issue, return/damage/loss, separate asset
  totals, filtered outstanding report/CSV, and activity statement.
- Shared browser-safe claim transitions, asset categories and adjustment reasons
  with server. Allowlisted read-only admin workflow views; no arbitrary
  collection access, no caller actor. Server retains authoritative validation.
  Review shows server result identifiers; stale form selections must refresh.
- Backup controls: owner-scoped pause status (including reload recovery),
  explicit pause/export/choose-file/verify/resume; session checksum comparison,
  daily IST due check on verified snapshot, no auto-resume or restore. Explicit
  unverified resume option to prevent permanent lockout; no persistent reminder.
- 276 local model/fake-server tests passed, zero failures across eight suites.
  New browser checks exercise demo return, claim evidence, adjustment,
  asset return, backup disabled at desktop/mobile widths; actual Chromium
  unavailable locally, GitHub CI pending. No live development Firebase writes,
  no deployed endpoint, no production/main/Invoice/CRM changes.
- Not full release or R01–R48 acceptance. Pending: complete master maintenance,
  native XLSX, full ledger/history/search/filter/export, inactive old-part
  lookup, durable operation recovery, persistent backup reminder and isolated
  real restore, actual login/HTTPS hosting and Android build, actual logo,
  complete requirement acceptance. Some screens use bounded snapshot selects,
  not scalable paginated lookup; no production data migration.

## Phase 9C1 — Master maintenance, ledger and requirements traceability (27 Dec 2026 IST)

- Phase 9B2 GitHub workflow completed successfully. Revisioned admin master
  edits/deactivation/reactivation with mandatory reason, immutable identity,
  stale revision guard, atomic operation replay and before/after audit.
  Deactivation blocked for store stock, technician custody, unresolved/in-store
  defective stock and technician asset custody. New fixed-rate updates affect
  future purchases only; historical snapshots unchanged. No physical deletes.
- Admin allowlisted master directory/audit view and filtered ledger projection
  (opening, purchase, stock out, technician issue/return, adjustment), business
  date, current descriptive fields explicitly distinguished from historical
  valuation, store delta and reference/actor. CSV of exact loaded rows.
  Purchase history available as ledger movement filter; not supplier invoice
  accounting. Uses bounded consistent snapshots, no partial scan results.
- Backup validation understands revision chain and rejects missing/tampered
  master update history; prior revision-zero records remain compatible.
- 288 local selected model/fake-server tests passed / 0 failed; syntax checks
  passed. Desktop/mobile demo master edit and ledger export browser checks
  added; Chromium unavailable locally, new GitHub CI pending. No live DEV
  database mutation or deployment. Existing production/main/Invoice/CRM untouched.
- R01–R48 row-by-row candidate/partial/deferred register:
  REQUIREMENTS-ACCEPTANCE-DEV.md. These labels are NOT accepted or fully tested
  requirements. All real end-to-end acceptance remains open.
- Next 9C2: native Excel workbook import/export, full asset/event/history
  exports, inactive old-part lookup and additional acceptance checks. Actual
  login/endpoint, live DEV emulator/SDK and isolated real restore remain
  mandatory before approval. No production release or Android build yet.

## Phase 9C2 — Excel workbook candidate and remaining asset exports (27 Dec 2026 IST)

Phase 9C1 GitHub workflow 52095013768 passed. Added restricted native .xlsx writer/reader (single visible worksheet, no formulas, merges, hidden rows/columns, external relationships, macros or arbitrary files; bounded ZIP entry count/size and CRC check). Supports stored/DEFLATE entries, inline/shared strings, text identifiers with leading zeros and integer amount/quantity input. All five existing import templates now provide CSV or text-column XLSX; worksheet matrix is submitted to the same trusted preview/digest/confirm server validation. Dates and phone/IDs must be text; legacy .xls, formula workbooks and complex layouts are not supported. Maximum 200 data rows, 2 MiB compressed/12 MiB expanded input, 500 characters per import cell; 10,000 export data rows, at most 250,000 cells/20 MiB. Workbook export uses exact loaded report and ledger rows (not another live read), plus separate asset register, filtered pending custody and all activity CSV/XLSX. Fixed rate fields are labelled paise, large exact values are text to avoid Excel precision loss; no executable formulas. Export is not transactional backup.

293 selected local tests pass (5 new ZIP/OOXML model tests). Independent openpyxl 3.1.5 workbook read confirms numeric quantity, Tamil text, text SKU 000123 and formula-like string stored as text; text column style verified. Browser tests include exact filtered report .xlsx roundtrip, compressed worksheet, rejected formula and mocked import preview/confirm exact typed matrix. Local Chromium wrapper has no executable, so these await GitHub browser CI. No actual Microsoft Excel, live Firebase, Android or production acceptance yet. R01–R48 evidence register updated; partial status retained until actual acceptance. No Main/Production/Invoice/CRM modifications. Next Phase 9C3: remaining inactive-part lookup, defective claim timeline and master/transaction audit/history exports, then real DEV endpoint/login, restore and complete device/requirement tests.

## Phase 9C3 — restricted old-part lookup, claim evidence history and committed operation audit (27 Dec 2026 IST)

Phase 9C2 GitHub workflow 52096686805 passed. Added dedicated read-only oldPartLookup endpoint, exact matching SKU including inactive master and nullable old-part valuation, returning no purchase line or good-stock balance; active-only normal masterLookup unchanged. Only linked customer-replaced defective intake uses oldPartLookup. No reactivation or second good-stock write. Added same-transaction bounded claimTimeline joins across claims/events/operations; revision, legal transition, event order, operation actor/type/result, recorded evidence and current status/CN consistency checks; includes business date and exact SDK UTC posting timestamp when present. Claim register search/status filter and Excel/CSV exports of loaded rows; claim timeline separate. Committed operation audit with operation ID/result search, type, UID, UTC date range and exact posting timestamp/nanoseconds, no fingerprint or auth token. Master before/after JSON text export and adjustment history search/reason/CSV/XLSX. Demo remains disconnected and read-only with synthetic old part and history. Operation audit is not login/failed-attempt audit; older/non-SDK times shown as unknown, not fabricated. Snapshot cap remains 10,000 across requested collections; no partial data when cap exceeded.

Local selected suites 223 passed / 0 failed without duplicate inclusion of recovery-posting.test.mjs (303 executions if directly included as well; it is imported by part-model.test.mjs, so earlier counts were executions rather than independent tests). Five new scenarios verify inactive lookup, no good-stock impact, complete approved CN path, missing/corrupt evidence and actor failure, operation filter incl. stockAdjustment and UTC timestamp. Syntax checks passed. Browser tests for inactive demo lookup, claim timeline .xlsx and operation CSV included; local Chromium executable unavailable, new CI pending. No live deployment or Production/Main/Invoice/CRM changes. R01–R48 counts unchanged, not release percentage. Next: actual DEV authentication/endpoint integration and isolated restore with explicit environment checks, then Android and complete requirement acceptance. Login audit, failed-attempt audit, legacy .xls, production release and paid services remain unapproved/not completed.

## Phase 10A — localhost authentication/endpoint and SDK integration candidate (27 Dec 2026 IST)

Phase 9C3 workflow 52098496498 passed. Explicit isolated emulator (demo-stores-v3) or live-dev (srisakthi-stores-dev only) configuration, exact project/token identity checks, localhost-only HTTP server bound to 127.0.0.1:8787 and static allowlist, same-origin authenticated POST, no-store and restrictive CSP, pinned SDK and in-memory password sign-in, active admin membership session verification, local sign-out and 401/403 invalidation. No public endpoint, no browser Firestore writes, no service credentials in client or repo. New actual SDK Auth+Firestore emulator test creates a synthetic account, confirms denied nonmember/direct write, posts master/opening/stock-out and replay, checks dashboard/audit and backup, then revokes membership. Test runs under existing dev workflow only. Added four host/client tests and synthetic responsive login browser checks; 227 selected local test executions passed, 0 failed. Local Firebase SDK/emulator/Chromium unavailable, so real emulator and browser checks pending GitHub CI. No live DEV credential use, live data writes, rules deployment, Android build or production changes. Next: verify CI results, then isolated real restore/integrity and complete R01–R48 end-to-end acceptance. See README-RECOVERY-LOCAL-DEV.md; do not start live mode before tested and approved.

## Phase 10B — isolated SDK backup/restore rehearsal candidate (27 Dec 2026 IST)

Phase 10A workflow 52106068369 browser job passed, 29 original synthetic rules checks passed; actual Auth/Firestore SDK test failed before execution because Firebase CLI sets FIREBASE_CONFIG. Accept only JSON claiming demo-stores-v3 in emulator mode, still require both exact loopback endpoints and no live credentials; ignore/delete CLI config before initialization. Live development rejects the variable. Added explicit timestamp decoder (seconds/nanoseconds), restore plan with verified checksum, confirmation, demo source only, fixed collection/scope allowlist, 400-document/4 MiB atomic safety limit. Isolated SDK rehearsal creates a fresh randomly named Firestore database in the demo emulator, never default database; create-only batch, read back all allowlisted documents, normalize timestamps, verify exact checksum/counts/summary, ensure excluded membership/control paths empty. No API action or actual live restore. Actual SDK test now uses older and newer FIFO batches and verifies quantity/value, preserved audit and exact records, unchanged original snapshot. 230 local selected tests pass (0 failed), syntax passed; new actual SDK emulator CI pending. Large restores, live recovery and independent backup policy remain unverified. No Main/Production Firebase/Invoice/CRM changes.

## Phase 10C — authenticated functional SDK acceptance fixture (27 Dec 2026 IST)

Phase 10B workflow 52109683059 both jobs completed successfully; actual SDK emulator test logged PASS, confirming real isolated auth, FIFO, transaction, backup checksum and named DB restore. No live credentials or live database writes. Expand same emulator test through actual loopback HTTP + browser client adapter, with synthetic admin token: supplier/technician master, typed import preview and digest, normalized SKU autofill, concurrent revision guard, multi-line fixed-rate purchase and invoice replay/rejection, technician general issue and partial good/consumed return, linked old-part claim, all fifteen approved CN transitions and timeline, stock adjustment and stale-count denial, tools/uniform asset issue and partial return, three 45+ report families using a synthetic future as-of date, 10 report CSV requests, simple XLSX ZIP, ledger and master audit, full related-history restore and membership denial. All 230 existing selected local tests pass, new actual SDK workflow pending. Exact 13 groups already verified by existing model/browser tests; no claim of complete R01–R48 acceptance. Actual live DEV login/hosting, Android, real Excel, full-scale restore and outstanding partial requirements remain open. No Production, main, Invoice, CRM or billing changes.

## Phase 10D — durable daily backup verification receipt (27 Dec 2026 IST)

Phase 10C workflow 52110163198 both jobs PASS; log confirms authenticated actual emulator HTTP functional sequence master/import, purchase, FIFO, custody, full approved CN lifecycle, adjustment, assets, aging, exports, broad linked-data restore and membership denial. R47 remaining daily verification status addressed: after paused consistent backup creation, record only server-issued checksum/project/snapshot/owner/pause metadata; recheck active admin and matching pause transactionally. Existing backupVerify remains read-only. Explicit record-confirmation action independently validates saved file, checks exact latest server-issued checksum/source/owner/snapshot, prevents older record regression, preserves idempotency. Persistent IST daily due indicator reads trusted snapshot timestamp, dashboard and backup controls show status after reload. Separate receipt write does not store file contents or change inventory; controls excluded from backup and restore. No automated push/reminder scheduling, live restore, off-device backup or final owner acceptance. Local 231 tests pass (0 fail); demo UI record action disabled, actual SDK receipt verification/replay/due added to existing emulator integration. New CI pending. Main/Production/Invoice/CRM unchanged.

## Phase 10E — authorized admin session audit (27 Dec 2026 IST)

Phase 10D workflow 52110800284 passed both jobs. Admin session entry now calls sessionStart before mounting the authenticated app; verified Firebase UID and auth_time determine a stable event identifier, server verifies membership transactionally, and records at most one sign-in and one explicit sign-out request per UID/auth_time second. No emails, submitted passwords, bearer tokens or client-asserted identities captured. Sign-out proceeds locally even if receipt fails or times out after three seconds; audit entry is NOT proof of token revocation or complete session duration. Admin-only bounded lookup and CSV/XLSX export under Operation Audit; no direct client read/write, and intentionally separate from inventory backup/restore. Failed credential attempts occur before trusted app entry and are not written to Firestore; no anonymous-write logging endpoint. No automatic cleanup/retention policy yet, bounded read refuses over 10,000 events. R32 remains partial. 236 local selected tests pass including host boundary, replay, membership denial, and exclusion from backup. Actual SDK and mocked Chromium changes await CI. No live DEV deployment or Production/Main/Invoice/CRM changes.

## Phase 10F — dedicated purchase invoice history (27 Dec 2026 IST)

Phase 10E workflow 52111646028 passed both jobs. R05 read-only Purchase History module projects immutable posted invoice headers and original receipt lines, with supplier, brand, product group, order type, invoice date range and invoice/part search. Brand/group filter qualifies an invoice by matching historical line and returns all its lines; receipt total validated against exact integer paise line values. Actual tax appears only once per invoice header; unknown stays unknown. Historical fixed valuation is NOT actual tax-inclusive supplier invoice cost. Separate exact-loaded header/line CSV and XLSX, no new posting, reversal, or invoice/CRM writes. Bounded complete snapshot, refuses over 10,000 matched lines; no silent truncation. 237 selected local tests pass, syntax passed. Real SDK and mock browser checks await CI. R05 remains partial due commercial scope and live acceptance; R01–R48 gate list reviewed. No live DEV, APK, Main/Production or billing changes.

## Phase 11A — desktop and Android offline preview build preparation (27 Dec 2026 IST)

Phase 10F workflow 52112041130 both jobs passed. Prepared isolated Capacitor preview (separate application ID, debug build, no production signing key) and desktop static archive from explicit synthetic browser-file allowlist. No live authentication, server, config or secret in package; CSP blocks network, manifest hardening removes Internet permission and disables backup/cleartext; CI verifies compiled APK identity, permission absence, debug signature and checksum. Direct Capacitor dependencies pinned 7.6.11; transitive resolution not yet locked. This is only a read-only synthetic preview, not a functional live Android release. 239 selected local tests passed incl. offline dependency closure and manifest transform. CI build workflow candidate limited to stores-v3-dev; no device runtime/real Excel/desktop live DEV evidence. Secure reachable DEV server and actual Android acceptance remain blockers. No Production/Main/Invoice/CRM or billing changes.

Phase 11A CI correction: workflow 52113272028 generated the desktop ZIP, installed Capacitor and created Android wrapper successfully, then failed before Gradle: sdkmanager not found on runner. Add explicit Android SDK setup action; retry in a new development commit. No APK produced by the failed run, no production signing or live data.

Second preview CI run 52113452216: SDK setup v3 installed command-line tools but attempted obsolete SDK package 'tools', no longer served. Switch to setup-android v4 with explicit platform-tools package; SDK 35 and build-tools installed separately. No APK yet.
