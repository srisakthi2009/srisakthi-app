# Stores V3 R01–R48 acceptance tracking — Phase 10F
27 December 2026 IST. Owner-approved final baseline in the requirements recovery record, including later controlling decisions (R38/39/41/46). This is a **development evidence register**, not a signed acceptance or a release percentage. Each candidate still needs actual DEV end-to-end, emulator/SDK, permission and Android acceptance before final release.

Key: **Candidate** = implementation and relevant local/model or synthetic UI evidence available; **Partial** = known remaining scope; **Deferred** = intentionally out of admin-only/Stores-only scope. Test evidence names describe test families, not independently certified tests. Phase 10B GitHub workflow 52109683059 passed both jobs, including actual SDK password auth, FIFO and isolated named Firestore restore. Phase 10C actual authenticated SDK HTTP functional suite passed both jobs (52110163198). Phase 10D adds server-issued backup verification receipt, durable IST due indicator, 231 local tests pass; both CI jobs passed (52110800284). Phase 10E adds authorized session event audit, 236 selected local tests passed; both CI jobs passed (52111646028). Phase 10F dedicated invoice history added, 237 local selected tests pass, new CI pending. No live writes/deployment/production changes.

| ID | Requirement / controlling owner decision | Status | Existing development evidence and remaining work |
|---|---|---|---|
| R01 | Unique Part Master | Candidate | part-model, recovery-stock-model, masterCreate; normalized text SKU, description/group validation and duplicate guard; verify actual form and DB. |
| R02 | Fixed rate, max/reorder, master corrections | Candidate | validateRecoveryPart, masterUpdate revision/audit test, stale conflict and historical rate preservation; real SDK concurrency. |
| R03 | Supplier Master | Candidate | masterCreate/masterUpdate and inactive supplier test; current directory and audit UI; real DB. |
| R04 | Multi-line purchase / invoice | Candidate | postRecoveryPurchase; multi-line atomicity, duplicate supplier invoice, reviewed fixed rate, UI review. |
| R05 | Purchase headers/history/commercial details | Partial | Separate invoice register and full posted historical lines, supplier/brand/group/order type/date/search filters, CSV/XLSX; actual tax once per invoice. Fixed rate is not actual cost; tax-inclusive actual cost not inferred. Original commercial fields/reversal policy and live acceptance remain. |
| R06 | Bulk XLS/XLSX/CSV inward | Partial | recovery-import-model CSV/XLSX template and typed preview/digest/execute, multi-invoice; legacy .xls unsupported, real Excel and DEV acceptance pending. |
| R07 | FIFO date, qty, historical value | Candidate | recovery-stock-model and posting FIFO tests; immutable batch rate, unknown date/cost, allocation order, reconciliation. |
| R08 | IN/OUT ledger, no negative / duplicate | Candidate | opening/purchase/stockOut transaction and retry tests; ledgerReport dates, delta, historical value. |
| R09 | Verified opening | Candidate | openingCommand batch validation and one-time posting; UI one batch or Excel/CSV multiple batches; unverified legacy excluded. |
| R10 | Physical count and adjustment | Candidate | postRecoveryAdjustment stale count, reasons, affected batch, audit; form and history. |
| R11 | Technician Master | Candidate | masterCreate/masterUpdate and selection; outstanding asset/part deactivation controls. |
| R12 | General stock issue only (R39 supersedes call-wise) | Candidate | postRecoveryTechnicianIssue and FIFO tests; no customer/call fields; UI multi-line. |
| R13 | Good/unused return | Candidate | linked slip return original batch/rate and partial quantity checks; UI custody selection. |
| R14 | Used/consumed return | Candidate | linked consumed disposition no store addition; ledger zero delta; tests. |
| R15 | Customer replaced defective only (R41) | Partial | linked consumed return/old master, separate claim stock; old inactive-part lookup restricted to intake, claim timeline and CSV/XLSX; actual DEV workflow acceptance pending. |
| R16 | Technician outstanding detail | Candidate | outstanding quantities by slip and technician, report with issue-date aging/value; per-technician filter/export. |
| R17 | Defective/CN lifecycle | Candidate | 17 statuses, revision/evidence/transition tests and dynamic UI; revision/provenance-checked event timeline and evidence export; actual DEV acceptance pending. |
| R18 | Available stock qty/value | Candidate | buildRecoveryReport and dashboard metric, historical rates + unknown quantities. |
| R19 | Technician stock qty/value | Candidate | technician custody report and dashboard, no double-count. |
| R20 | Defective/CN qty/value | Candidate | separate physical store defective qty/value and pending expected/received credit metrics. |
| R21 | Available 45+ days | Candidate | inward-date bucket >=45; clickable filtered dashboard. |
| R22 | Technician 45+ days | Candidate | issue-date bucket >=45; clickable filtered dashboard. |
| R23 | Defective 45+ days | Candidate | received-date bucket >=45; clickable filtered dashboard. |
| R24 | Zero/low/reorder/aging warning | Candidate | report model stock alerts and 31–44 warning buckets; filterable reports, unknown stock explicit. |
| R25 | Current/aging export | Partial | CSV/XLSX exact loaded rows, batch reference, date, remaining quantity, historical cost; actual DEV and Excel acceptance pending. |
| R26 | Technician stock report/export | Partial | filtered exact-loaded CSV/XLSX; actual DEV and Excel acceptance pending. |
| R27 | Defective/CN report/export | Partial | distinct reports, filters and CSV/XLSX; claim register and revision-checked timeline CSV/XLSX; actual DEV acceptance pending. |
| R28 | Tools/uniforms company assets | Partial | asset register/receive/issue/return/damage/loss, serial guard, separate asset register, outstanding and activity CSV/XLSX exports; actual DEV acceptance pending. |
| R29 | Part spreadsheet import | Partial | CSV/XLSX header/preview/confirm and text SKU, text-formatted Excel template; actual DEV and Excel acceptance pending. |
| R30 | Active admin email/password and isolation | Partial | trusted DEV token+membership checks, mock and isolated rule tests; local host and admin login candidate implemented; actual SDK emulator login passed; localhost HTTP functional acceptance and actual DEV login/endpoint pending. |
| R31 | Web and Android | Partial | responsive web demo browser tests, updated APK not built. |
| R32 | Login/transaction audit | Partial | immutable operation, ledger and revisioned master audit; committed operation UTC timestamp/ID/actor/type/date filters, claim timeline and master before/after exports; authorized admin sign-in and explicit sign-out request audit with UTC export implemented; failed credential attempts outside the app are not captured, real DEV verification pending. |
| R33 | Private backup / verified recovery | Partial | snapshot checksum, reconciliation, isolated memory rehearsal, manual backup screen; actual SDK isolated demo restore of initial FIFO/stock/audit fixture passed; full-scale/live restore still untested. |
| R34 | Additional staff accounts | Deferred | Owner R46 admin-only; no new roles or access. |
| R35 | Invoice/CRM integration | Deferred | Explicit separate module; no integration or writes. |
| R36 | Exact 13 Product Groups | Candidate | shared PRODUCT_GROUPS and validation, browser group dropdown test; exact approved spellings. |
| R37 | Unique Part Code autofill | Partial | masterLookup automatic brand/description/group/fixed rate; quantity-only part line; separate inactive old-part lookup for linked defective intake; actual DEV acceptance pending. |
| R38 | Fixed-rate purchase | Partial | snapshot preserves rate and future changes only; invoice tax/actual-cost caveat; Excel inward candidate, followed by actual acceptance. |
| R39 | General stock technician issue | Candidate | no call/customer data; multi-line custody with FIFO and actor. |
| R40 | Good/used/defective return | Partial | good/used and separate old-part intake; restricted inactive old-part lookup and linked intake implemented; end-to-end DEV acceptance pending. |
| R41 | Customer replaced defective only | Partial | source/consumption linkage, no second good stock deduction, CN transition evidence; claim timeline with CN evidence and old-part lookup implemented; actual DEV acceptance pending. |
| R42 | Admin adjustment + reason/audit | Candidate | reason, evidence, stale balance, identified damage and audit/ledger. |
| R43 | Dashboard and aging reports | Partial | approved 10 reports, eight main metrics, fixed-rate snapshots, click/filter exact-loaded CSV/XLSX; real data verification pending. |
| R44 | Tools and uniforms | Partial | separate asset workflows and statement, asset register, outstanding and activity CSV/XLSX; actual DEV acceptance pending. |
| R45 | Excel/CSV import/export | Partial | five Excel/CSV import types, text templates, preview/confirm, stock/ledger/asset exports, input limits; audit, claims, master and adjustment history exports added; legacy .xls omitted; session audit exports added; real Excel/DEV acceptance pending. |
| R46 | Admin only | Partial | server auth+authorization and deny-client rules, no direct writes; local same-origin admin session and unauthorized tests added; emulator auth and membership denial passed; actual HTTP functional fixture passed; Phase 10E audit CI passed; live DEV login/endpoint acceptance pending. |
| R47 | Daily manual backup and verified restore | Partial | pause, export, saved checksum verification, resume and session due state; isolated demo named-database atomic create-only restore rehearsal and exact checksum/FIFO comparison added; Phase 10C broader actual SDK restore passed. Phase 10D persistent server-issued backup verification receipt and IST dashboard due indicator added; CI passed, not push notification. Independent copy, live recovery procedure and owner verification pending. |
| R48 | Desktop/mobile design and complete testing | Partial | navy/gold demo, responsive Chromium tests, R01–R48 tracking; local admin login candidate, approved logo, Android, live DEV, complete requirement acceptance and release approval pending. |

Evidence locations: `src/services/recovery-posting.mjs`, `recovery-server.mjs`, `recovery-ledger-model.mjs`, `recovery-backup-model.mjs`, `recovery-stock-model.mjs`, `recovery-report-model.mjs`, `recovery-import-model.mjs`, `recovery-asset-report.mjs`; `src/ui/recovery-app.mjs`; `tests/recovery-posting.test.mjs`, `recovery-stock-model.test.mjs`, `recovery-report-model.test.mjs`, `recovery-app-browser.cjs`; `REQUIREMENTS-RECOVERY-DEV.md`. All live deployment, migration and production approvals remain open.

Phase 10C SDK acceptance evidence (CI passed; synthetic only): the actual emulator fixture now exercises same-origin HTTP client/session, R01–R04 master/import and fixed-rate multi-line purchase, R07–R17 FIFO/custody and complete claim progression, R18–R27 reports and aging, R28/R44 tools and uniforms, R29/R36/R37 import and lookup, R38–R43 controlled stock workflows, R45 CSV and XLSX writer, R46 unauthorized denial, R47 broad-data isolated restore. No new requirement is marked accepted on this basis; live DEV, real Excel, Android and outstanding partial scope remain open.

Phase 10F release readiness review: candidate/partial/deferred labels are not final completion percentages. No owner live acceptance yet. R05 purchase history gap narrowed with immutable receipt line history, separate invoice header totals and actual tax recorded only once. Remaining release gates: actual approved logo asset, secure externally reachable DEV endpoint for Android (localhost is desktop only), real DEV permissions and controlled transaction acceptance, device build and physical-device checks, real Excel import/export, independent backups and verified live recovery procedure, reviewed commercial scope and audit retention/failed-auth limitations. The existing owner-approved production system remains untouched. Do not label this build as final or deploy it.
