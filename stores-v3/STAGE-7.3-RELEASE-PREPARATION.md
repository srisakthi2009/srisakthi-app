# Stage 7.3 — Offline release candidate preparation (DEV branch only)
2026-12-22 IST. This does not authorize production creation, deployment, signing, billing or a main merge.

## Implementation
- Pinned Stage 7.1 integrated HTML, Stage 4.9 rules reference and native source hashes. The adapter rejects unexpected source, nonmatching config and reuse of DEV app identity. Allowed production project naming is srisakthi-stores-prod or a unique suffixed version (owner must confirm actual availability and ownership). The Firebase web config must be copied from that exact project's registered Web app. Format checks do not establish ownership or correct live authentication.
- Explicit private local candidate generator: `node prepare-release-candidate.mjs --prepare-private-candidate PRIVATE_CONFIG.json NEW_PRIVATE_DIRECTORY`. Requires an existing output parent outside repository and refuses existing output directory. Config is JSON containing projectId and firebaseWebConfig object with apiKey, authDomain, projectId, storageBucket, messagingSenderId, appId only. Never include service account credentials, passwords or private keys. No production config or output is stored in Git. Candidate is prominently labeled not approved; do not open against live Firebase until approved.
- Web candidate uses exact production project only, not the DEV or emulator allowlists. Android scaffold uses com.srisakthi.storesv3 (proposed stable ID; owner confirmation required) rather than com.srisakthi.storesv3.dev, preserving cleartext and backup protections. Native release build, version assignment, signing and device acceptance are still pending.
- Signing evidence parser checks single expected certificate SHA-256, package, version code, absence of debug marker and successful verification status. It only parses local tool outputs; it is NOT a cryptographic verifier by itself. Use trusted Android SDK apksigner verify --verbose --print-certs and aapt dump badging on the SAME locally signed APK; use owner-held key, private backups, and never expose key or passwords in Git/chat. Owner verifies APK hash and installation/upgrade. No signed production artifact yet.
- CI uses synthetic configuration and mocks Firebase network. No new live Firebase calls. DEV baseline remains unchanged. The current offline recovery checker accepts only DEV/demo exports; a reviewed project-specific production recovery procedure and tool adaptation are necessary before release.

## Owner decision and cutover
1. Approve a separate brand-new Stores production Firebase project, not srisakthi-crm or srisakthi-stores-dev; owner confirms exact project ID. Do not enter real inventory yet. Review plan/quotas before selecting billing; no billing or paid backup features automatically enabled.
2. Confirm fresh data, admin-only, expected unique part count and transaction growth; ensure audit export limits are suitable. Confirm proposed stable package ID and owner-controlled signing location. Configure fresh Firestore, email/password, trusted owner membership and review target-specific production rules before publishing. Never merge or change existing Invoice/CRM.
3. Build private candidate from exact config and source; run signed release verification, combined device acceptance, actual target access/recovery drill and opening-stock reconciliation. Obtain explicit production launch approval. The production launch remains blocked until all required checks pass.

References:
- https://firebase.google.com/docs/projects/dev-workflows/general-best-practices
- https://developer.android.com/tools/apksigner
