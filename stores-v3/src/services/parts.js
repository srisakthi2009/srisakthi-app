// Development-only Part Master repository. Not connected to the UI yet.
import { collection, doc, getDocFromServer, getDocsFromServer, limit, orderBy, query, runTransaction, serverTimestamp } from 'firebase/firestore';
import { auth, db, assertDevConfig } from '../firebase/config.js';
import { partDocumentId, validatePart } from './part-model.mjs';

const ORG = 'sri-sakthi-electronics';
function context() {
  assertDevConfig(db.app.options);
  assertDevConfig(auth.app.options);
  if (!auth.currentUser) throw new Error('Login required.');
  return { uid: auth.currentUser.uid, parts: collection(db, 'organizations', ORG, 'parts') };
}
// Rules, rather than these client checks, are the authorization boundary.
export async function createPart(input) {
  const model = validatePart(input);
  const { uid, parts } = context();
  const ref = doc(parts, partDocumentId(model.sku));
  await runTransaction(db, async tx => {
    if ((await tx.get(ref)).exists()) throw new Error('Part code already exists.');
    tx.set(ref, { ...model, createdBy: uid, createdAt: serverTimestamp(), updatedBy: uid, updatedAt: serverTimestamp() });
  });
  return ref.id;
}
export async function getPart(sku) {
  const { parts } = context();
  const snap = await getDocFromServer(doc(parts, partDocumentId(sku)));
  return snap.exists() ? { ...snap.data(), id: snap.id } : null;
}
export async function listParts() {
  const { parts } = context();
  const snap = await getDocsFromServer(query(parts, orderBy('sku'), limit(100)));
  return snap.docs.map(d => ({ ...d.data(), id: d.id }));
}
// First slice only: edits, archive, paging, CSV and stock posting are not enabled.
