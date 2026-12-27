# Stores V3 — Anywhere Access, DEV-only deployment candidate

Owner approved anywhere access (desktop and mobile, even with office PC off), **not billing, cloud resource creation, production deployment or real stock entry**. No service deployed yet. The separate offline demo APK remains unchanged. Start with the same HTTPS browser app on both devices; a connected Android wrapper is a later acceptance deliverable.

## Architecture

Cloud Run managed TLS -> single exact HTTPS origin -> Firebase Email/Password authentication -> validated/revocation-checked Firebase DEV ID token -> active admin membership -> trusted transactional server -> DEV Firestore. Static login page and public Firebase web configuration are reachable before sign-in; all inventory APIs require verified admin authorization. Do not permit browser Firestore writes for the new schema. No service-account key in image, repo, APK, HTML, local storage, chat, or environment variables. Cloud Run runtime identity obtains managed tokens. No production fallback.

## Approval and preflight gates (no commands executed)

1. Confirm current DEV Firestore location and select a matching supported Cloud Run region. Confirm project ID srisakthi-stores-dev, project number 972537613112 and the pinned registered Firebase web app. Review existing DEV rules and memberships; apply candidate deny-client-write rules only after separate live test approval and impact review. Never alter production.
2. Cloud Run, Artifact Registry and optional Cloud Build can incur charges. Google Cloud Free Tier is usage-limited and requires a billing account. **Stop before attaching billing/enabling chargeable services.** Offer a small budget alert with owner-approved amount, request-based billing, min instances 0, max instances 1 initially, constrained CPU/memory, limited logging retention and artifact cleanup. These reduce exposure but are not a spending cap. Monitor Firestore reads/writes, storage, network and abuse; no guarantee of zero charges.
3. Only after approval: dedicated DEV runtime service account, verify minimal required permissions (Firestore data read/write and Firebase Auth user read for revoked-token validation). Never assign Owner/Editor, use a production service identity or create/export a private key. IAM server SDK bypasses Firestore client rules, so both app checks and service-account scope matter. Verify the identity has no grants in the production project. Separate deployer/build identity from runtime.
4. Build the explicit Dockerfile.recovery-dev using the stores-v3 folder as context. Local Docker not available in the current workspace; container build and live runtime must be checked separately. Direct dependencies pinned; transitive lockfile and base image digest still needed before final hardened release.
5. Deploy only service sse-stores-recovery-dev in srisakthi-stores-dev. Explicit environment: STORES_CLOUD_DEV_ENABLED=YES, STORES_CLOUD_REGION=<confirmed region>, STORES_CLOUD_ORIGIN=https://sse-stores-recovery-dev-972537613112.<confirmed region>.run.app, STORES_DEV_WEB_CONFIG_JSON=<exact public DEV web config>. Cloud Run supplies K_SERVICE, K_REVISION, PORT. Verify the deterministic service URL from the console; if the URL is unavailable, stop rather than bypass origin matching. No raw HTTP exposure, arbitrary custom domain, wildcard CORS or port forwarding.
6. Start with IAM-private deployment while verifying configuration. A direct Firebase password login browser needs the platform endpoint to admit unauthenticated HTTP traffic (public login/static page, NOT public inventory). Explicitly approve that exposure before allowing platform public invocation; application-level token/member checks remain mandatory. Check HTTPS proxy header, allowed origin, no raw API error details, unauthenticated and non-admin denials, revoked token denial, admin login/logout. Do not grant users the runtime identity.
7. Owner test on desktop and mobile browser using synthetic DEV records only, approved test data and backup rehearsal. Validate persistence across devices, duplicate/replay protection, FIFO, 45+ aging, import/export, audit, recovery limitations, logout and interrupted connection. Review rate/abuse controls and logging before wider access. No real production data or pilot until separate final approval. Connected signed APK and real Excel/native file handling remain pending.
8. If testing ends or spend is unexpected, disable public invocation or remove the DEV service with owner approval; keep reviewed source, backups and existing Production app unchanged.

Official references:
- https://docs.cloud.google.com/run/docs/container-contract
- https://docs.cloud.google.com/run/docs/securing/service-identity
- https://docs.cloud.google.com/run/docs/triggering/https-request
- https://docs.cloud.google.com/free/docs/free-cloud-features
- https://docs.cloud.google.com/billing/docs/how-to/budgets
