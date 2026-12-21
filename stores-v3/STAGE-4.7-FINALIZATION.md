# Stage 4.7 — counted purchase receipts (development only)

New candidate: firebase/firestore.stage4.7.draft.rules. Not deployed to the live development Firebase project. Never deploy to production.

Use stage4-purchase-finalization-dev.html with this rule candidate only, after approval and testing. Older standalone purchase screen and legacy purchase services use the previous schema; do not mix clients or upgrade an existing receipt without a validated migration. No live purchase data is assumed.

- New draft: lineCount/postedCount start at zero; maximum 1,000 distinct part lines.
- Each new line and its receipt count change together. Each stock posting writes movement, balance, immutable marker and receipt count atomically. The line posting marker prevents repeated stock entries.
- Finalize available only for a non-empty receipt after every line has posted; no additional lines after finalize and no client edits or reopen. Finalization does not change the stock.
- Admin only; tested on synthetic Firestore emulator, including forged counts, omitted receipt updates, duplicate line and simultaneous posting, finalize-versus-line race, and technician issue/return compatibility.
- This remains per-line posting, not whole-receipt atomic posting. Receipt reversal, cancellation and costing remain outstanding. UI script syntax checked, not tested with live Firebase. Finalization tests: 19/19; combined total: 235/235.
