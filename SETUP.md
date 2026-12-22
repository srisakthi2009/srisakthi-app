# Sri Sakthi Electronics • Technician office PDF

This branch is based on invoice-v2-dev, not V2.1. Leave Pages and production Firestore unchanged until the owner approves rollout. No new Firestore rules are required with the owner/session rules in this branch. The existing Admin sender uses the existing private Meta settings. No token belongs in GitHub.

## Local checks

Install Node.js 22 and run npm ci in functions. On Linux x64 run node test.cjs from that folder. It uses synthetic records and a simulated WhatsApp response. It writes two sample PDFs under /tmp. Do not run tests against live customers.

## Owner rollout

1. Confirm srisakthi-crm is the correct Firebase project. Cloud Functions deployment requires Blaze billing. Check rates and set budget alerts before enabling billing. A budget alert does not cap spend. Do not change plans without owner approval.
2. Check that ssePrivate/office is owner-only, and sseOfficeSends and sseOfficeLimits deny all client access. The service uses the existing Admin configuration and the approved English document template with five body parameters. Only the server reads the token for technician sends.
3. With Node.js 22 installed, open a terminal in the extracted folder containing firebase.json. Run the following only after approval. Check any Firebase CLI prompts before accepting.
   
       cd functions
       npm ci
       cd ..
       npx firebase-tools login
       npx firebase-tools deploy --only functions:sendTechnicianBill --project srisakthi-crm

4. Confirm the function region is asia-south1 and the HTTPS trigger accepts Firebase callable requests. The allowed browser origin is https://srisakthi2009.github.io. Keep the existing site URL. After successful deployment, compare the current live index.html to the branch base before applying just the two technician changes to the Pages branch. Do not replace a newer V2.1 build with this older base.
5. Sign in as a technician. Use My Bills → PDF / WhatsApp on an existing bill addressed to a consenting test recipient. Verify the displayed mobile and payment status and confirm once. Check actual delivery in WhatsApp. Admin sends are unchanged. Do not duplicate an unconfirmed send. Check Meta delivery status first.
6. A technician can request only their own saved invoice. Each request uses the current stored phone and data. A two-minute per-invoice cooldown and 30 attempts per technician per rolling-start hour include failed attempts. A response of accepted does not guarantee delivery. Meta message charges may apply.
7. Roll back the frontend first if needed. Disable the function separately if stopping sends. Keep invoice and staff data intact.
