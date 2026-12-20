# Stores V3 — Stage 3 architecture (development only)

Status: proposed architecture, Firebase cloud environment not provisioned yet.
Baseline: main at 634823e80b3646bc498032efc7c839e6c5459bff.
Work only on stores-v3-dev. Do not modify main, index.html, crm.html.html, inventory.html, existing production Firebase rules or data. Do not merge or deploy without separate approval.

## Environment
- Production: existing srisakthi-crm; untouched.
- Proposed isolated development Firebase project: srisakthi-stores-dev (actual globally unique project ID must be confirmed from Console).
- Start Spark, Firestore Standard default database, suggested Mumbai asia-south1 if available, locked/production mode; no legacy data import.
- Register a Web app; use JS SDK for web and Capacitor Android wrapper. Email/password sign-in, no anonymous auth; admin creates authorized users and role membership separately. Do not enable public self-registration in UI. Never put passwords, service-account keys, or admin credentials in Git.
- Before any Firebase initialization, verify exact development project ID against an explicit allowlist, reject srisakthi-crm; use emulator for automated tests and explicit --project <confirmed-dev-id> for any eventual rules deployment. Initial deny-all rules until validated role rules are ready. No live Firebase changes in this commit.

## Planned files (not implemented yet)
stores-v3/
  README.md
  package.json
  capacitor.config.json
  src/
    firebase/config.js
    firebase/auth.js
    services/parts.js
    services/stock.js
    services/receipts.js
    services/technicians.js
    services/backup.js
    ui/
  firebase/
    firebase.json
    firestore.rules
    firestore.indexes.json
  tests/

## Firestore data model (proposal)
All paths scoped to organizations/{orgId}.
- members/{uid}: role (admin, storekeeper, technician, viewer), active; only trusted administrator can manage membership.
- parts/{partId}: SKU, name, brand, category, location, minStock, active; normalized SKU unique via transactional key.
- suppliers/{supplierId}: supplier details.
- receipts/{receiptId}: supplierId, invoiceNo, invoiceDate, status, totalPaise, createdAt, createdBy; line items subcollection. Unique supplier+normalized invoice number via transactional key.
- stockBalances/{partId}: availableQty, updatedAt; quantity tracked as integer for spare parts.
- stockMovements/{movementId}: partId, qty, type (receipt, issue, return, adjustment, reversal), sourceId, technicianId optional, jobId optional, createdAt, createdBy; immutable once posted, reversal rather than deletion.
- technicians/{technicianId}: minimal technician reference; future CRM ID.
- issueSlips/{issueId}: technicianId, jobId optional, status, issue/return references; line items subcollection.
- auditLogs/{eventId}: actor, action, record ref and timestamp; append-only.
- backups: admin-only versioned JSON export of test data; no credentials. Restore to isolated test database only after schema validation, preview and explicit confirmation.

## Integrity and security gates
- Deny unauthorized and anonymous reads/writes, scope access by active membership and role; deny client role escalation. Technician sees assigned items only; viewer read-only scope.
- Stock posting must be atomic: movement and resulting balance, uniqueness and idempotency enforced; reject negative available stock and duplicate transaction retries. Do not trust user-supplied actor, totals or role. Use transactions plus validated Security Rules; if client rules cannot enforce an invariant, implement a trusted backend before production (may require billing). No production readiness claim until tested.
- Store monetary integers in paise; use server timestamps; posted documents require reversal instead of unsafe deletion.
- Preserve current CSV import/export, manual entry, searchable history; CSV validation with preview and duplicate handling; no migration requested.
- Future integration via stable partId, invoiceId, jobId, technicianId references; no writes to existing Invoice/CRM in this stage.
- Backup: repository snapshot already taken; JSON test export/restore planned. Managed Firestore backups and restores require billing; no paid features enabled without approval.
- Test: login denied for unknown roles, scoped read/write, transaction concurrency, duplicate receipt, invalid quantities, issue/return, backup validation, offline behavior and web/Android builds. Offline posting must not be treated as confirmed inventory until server accepts it.

## Stage 3 checklist
- [x] Separate Git branch
- [x] Proposed architecture and schema documented
- [ ] Create separate Firebase project and verify actual project ID (user console action)
- [ ] Create locked Firestore and enable email/password; register Web app
- [ ] Configure exact dev project ID and role rules, test via emulator
- [ ] Confirm dev-only connection and one synthetic test record after approval
- [ ] Stage 3 review before Stage 4 implementation

References: https://firebase.google.com/docs/projects/dev-workflows/overview-environments ; https://firebase.google.com/docs/firestore/quickstart ; https://firebase.google.com/docs/auth/web/password-auth ; https://firebase.google.com/docs/firestore/quotas
