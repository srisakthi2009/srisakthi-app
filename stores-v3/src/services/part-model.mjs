// Stage 4.1 — pure validation; no Firebase dependency or network access.
export const MAX_MIN_STOCK = 1000000;
export function normalizeSku(value) {
  if (typeof value !== 'string') throw new Error('Part code must be text.');
  const raw = value.trim();
  if (!/^[!-~](?:[ -~]{0,62}[!-~])?$/.test(raw))
    throw new Error('Use 1–64 printable ASCII characters (letters, numbers, slash or other symbols) in the part code.');
  return raw.toUpperCase();
}
// Prefix avoids reserved Firestore IDs; encode percent before slash to avoid collisions.
export function partDocumentId(value) {
  return 'P_' + normalizeSku(value).replaceAll('%', '%25').replaceAll('/', '%2F');
}
function field(value, name, max, required = true) {
  if (typeof value !== 'string') throw new Error(name + ' must be text.');
  const text = value.trim();
  if ((required && !text) || Array.from(text).length > max || /[\u0000-\u001f\u007f]/u.test(text))
    throw new Error(name + ' is invalid (maximum ' + max + ' characters).');
  return text;
}
export function validatePart(input) {
  if (!input || typeof input !== 'object') throw new Error('Part details are required.');
  const sku = normalizeSku(input.sku);
  const minStock = input.minStock;
  if (!Number.isSafeInteger(minStock) || minStock < 0 || minStock > MAX_MIN_STOCK)
    throw new Error('Minimum stock must be a whole number from 0 to 1000000.');
  return Object.freeze({
    sku, name: field(input.name, 'Description', 160),
    brand: field(input.brand, 'Brand', 80),
    category: field(input.category, 'Product group', 80),
    location: field(input.location ?? '', 'Rack / location', 80, false),
    minStock, active: true
  });
}
