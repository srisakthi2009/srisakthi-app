# Stage 5 — Integrated Stores V3 development web application

Open `stores-v3-dev.html` only after reviewing/publishing the Stage 4.9 candidate rules to the **development project** (`srisakthi-stores-dev`). Existing older rules may deny later modules. No deployment performed by this commit.

- One memory-only Firebase admin session, shared by all seven modules.
- Latest counted purchase and cancellation screen is used instead of older purchase drafts.
- Modules use isolated DOM scopes; navigating retains unsaved form fields. Reload module refreshes initial data after confirmation (unsaved fields are cleared); reports require manual refresh. Stock and technician pending operation IDs retain their existing local-storage safeguards.
- No navigation/logout while a module operation is running. Logout clears all module views.
- Trusted source HTML generated from existing module source files by `node build-hub.mjs` in this folder. Rebuild when changing a source module. Do not manually edit the generated bundle.
- Browser smoke tests stub the Firebase SDK and refuse writes; they do not establish live Firebase compatibility. Existing Firestore emulator tests cover business transactions and rules. Live end-to-end acceptance remains separate.
- No production project, main branch, Invoice or CRM changes. No Android build or restore feature yet. Only test records may be entered in the development project.
