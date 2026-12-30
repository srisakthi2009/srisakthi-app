# SSE Stores V3 — DEV correction candidate, 30 December 2026 IST

Based on the previously deployed DEV source archive for commit 2ce9176d172b3b07d0553218f6676a1ce28ceb11. This is an offline source package, not a new deployed revision or a Git commit.

- Asset condition is selected from permitted values in the UI; the server accepts case-insensitive usable conditions and normalizes to canonical values. References and remarks retain case (whitespace trimmed and validation still applied). Damage/loss requires remarks.
- After a successful claim status save, the UI reloads the claim and its revision from the server, retaining the claim only while eligible. Asset and technician return/intake selectors refresh from the authoritative server, with explicit refresh on read failure.
- Form defaults (date/quantity) survive reset.
- Ledger sorts business date newest first, then actual UTC posted timestamp ascending within each business date, unknown timestamps last, ID as deterministic tie-breaker. No stock history changes.
- Known validation messages are explicit; arbitrary SDK errors remain hidden. Same-operation retry and authentication checks remain in place.
- The index declaration documents the composite batches collection query on partId and quantity; the existing DEV index was already created during the owner's live test. It is a reference, not a full replacement of deployed indexes. Do not deploy this as a replacement manifest or delete other indexes.

Validation: 333 local Node tests passed, excluding emulator-dependent tests. The browser test has been updated but could not execute because the Chromium executable was absent; live browser, isolated real-backup restore and connected Android acceptance remain outstanding. No Cloud Run deployment, IAM, Firebase rules or data change was performed by this correction work.

Deploy only after explicit approval, keeping the service private and retaining the prior revision/image for rollback. No Main, Production, Invoice or CRM changes. Do not put any credentials, real backup, or web configuration into this archive.
