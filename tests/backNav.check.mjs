// Fixture for src/lib/backNav.ts — imports the REAL module.
// Run: node tests/backNav.check.mjs
//
// Reported by the owner (2026-10-07): Rezervasyonlar → Rezervasyon Detay →
// Düzenle. "← Geri" on Düzenle went to the Detay, and "← Geri" on the Detay then
// went back to Düzenle instead of the list.
//
// Cause: the Detay's "← Geri" steps one entry back in the history, while the
// form's "← Geri" / "İptal" were LINKS to the Detay — a link adds an entry. The
// history became Liste → Detay → Düzenle → Detay, and one step back from that
// last Detay is Düzenle. Kaydet had the sibling fault: it replaced Düzenle with
// a second Detay entry, so the first "← Geri" there seemed to do nothing.
//
// Every path below is replayed on react-router's own in-memory history
// (@remix-run/router, the package react-router-dom is built on), so "where does
// Geri end" is answered by the router's history, not by a model of it.
import './support/alias.mjs';
import { createMemoryHistory } from '@remix-run/router';
import { createHarness } from './support/harness.mjs';

const { backStep, reservationFormFallback, afterEditSave } = await import(
  new URL('../src/lib/backNav.ts', import.meta.url).href
);
const { ok, eq, done } = createHarness('backNav');

const ID = '00000000-0000-4000-8000-000000000001';
const LIST = '/reservations';
const CAL = '/reservations/calendar';
const DETAIL = `/reservations/${ID}`;
const EDIT = `/reservations/${ID}/edit`;
const NEW = '/reservations/new';

/** What react-router's navigate() does with a step. */
const apply = (h, step) => {
  if (step.kind === 'back') h.go(-1);
  else if (step.kind === 'replace') h.replace(step.to);
  else h.push(step.to);
};

/** A user who is already inside the app: `first` is not the tab's first entry. */
const inApp = (first) => {
  const h = createMemoryHistory({ initialEntries: ['/'] });
  h.push(first);
  return h;
};
/** The Detay's "Düzenle" button — the link carries the marker. */
const openEditFromDetail = (h) => h.push(EDIT, { fromDetail: true });
/** "← Geri" on the Detay. */
const detailGeri = (h) => apply(h, backStep(h.location.key, LIST));
/** "← Geri" / "İptal" on the reservation form. */
const formGeri = (h, { isEdit, from = null }) =>
  apply(h, backStep(h.location.key, reservationFormFallback({ isEdit, id: isEdit ? ID : undefined, from })));
/** A successful Kaydet on Düzenle. */
const editKaydet = (h) => apply(h, afterEditSave(h.location.key, h.location.state, ID));
const at = (h) => h.location.pathname;

ok(typeof backStep === 'function', 'backStep is exported');
ok(typeof reservationFormFallback === 'function', 'reservationFormFallback is exported');
ok(typeof afterEditSave === 'function', 'afterEditSave is exported');

// ── 0. The cause, pinned: a LINK to the Detay loops ──────────────────────────
{
  const h = inApp(LIST);
  h.push(DETAIL);
  h.push(EDIT);
  h.push(DETAIL); // what the old "← Geri" link did
  detailGeri(h);
  eq(at(h), EDIT, 'old link behaviour: Geri on the Detay returns to Düzenle (the reported loop)');
}

// ── 1. Liste → Detay → Düzenle → Geri → Geri ─────────────────────────────────
{
  const h = inApp(LIST);
  h.push(DETAIL);
  openEditFromDetail(h);
  formGeri(h, { isEdit: true });
  eq(at(h), DETAIL, 'row 1: Geri on Düzenle → Detay');
  detailGeri(h);
  eq(at(h), LIST, 'row 1: Geri on the Detay → Liste');
  eq(h.index, 1, 'row 1: the list reached is the ORIGINAL entry, nothing was stacked on top');
}

// ── 2. Liste → Detay → Düzenle → Kaydet → Geri ───────────────────────────────
{
  const h = inApp(LIST);
  h.push(DETAIL);
  openEditFromDetail(h);
  editKaydet(h);
  eq(at(h), DETAIL, 'row 2: Kaydet → Detay');
  eq(h.index, 2, 'row 2: Kaydet stepped back to the Detay entry, no second copy');
  detailGeri(h);
  eq(at(h), LIST, 'row 2: ONE Geri on the Detay → Liste');
}

// ── 3. Takvim → Düzenle → Geri ───────────────────────────────────────────────
{
  const h = inApp(CAL);
  h.push(EDIT); // the Takvim's action sheet: no marker
  formGeri(h, { isEdit: true });
  eq(at(h), CAL, 'row 3: Geri on Düzenle opened from the Takvim → Takvim');
}

// ── 4. Takvim → Düzenle → Kaydet → Geri ──────────────────────────────────────
{
  const h = inApp(CAL);
  h.push(EDIT);
  editKaydet(h);
  eq(at(h), DETAIL, 'row 4: Kaydet → Detay (not back to the Takvim)');
  detailGeri(h);
  eq(at(h), CAL, 'row 4: Geri on the Detay → Takvim');
}

// ── 5. Yeni Rezervasyon → Geri returns to the page it was opened from ────────
for (const [origin, from] of [
  [CAL, CAL],
  ['/reservations/availability', '/reservations/availability'],
  [LIST, null],
  ['/reservations/google-pending', null],
]) {
  const h = inApp(origin);
  h.push(from ? `${NEW}?from=${from}` : NEW);
  formGeri(h, { isEdit: false, from });
  eq(at(h), origin, `row 5: Yeni Rezervasyon opened from ${origin} → Geri → ${origin}`);
  eq(h.index, 1, `row 5: ${origin} is the original entry`);
}

// ── 6. Opened directly (typed address / new tab): no history to step into ────
{
  const h = createMemoryHistory({ initialEntries: [EDIT] });
  eq(h.location.key, 'default', 'a tab\'s first entry has the key "default"');
  formGeri(h, { isEdit: true });
  eq(at(h), DETAIL, 'direct Düzenle → Geri → Detay');
}
{
  const h = createMemoryHistory({ initialEntries: [`${NEW}?from=${CAL}`] });
  formGeri(h, { isEdit: false, from: CAL });
  eq(at(h), CAL, 'direct Yeni Rezervasyon with ?from= → Geri → that page');
}
{
  const h = createMemoryHistory({ initialEntries: [NEW] });
  formGeri(h, { isEdit: false });
  eq(at(h), LIST, 'direct Yeni Rezervasyon → Geri → Liste');
}
{
  const h = createMemoryHistory({ initialEntries: [EDIT] });
  editKaydet(h);
  eq(at(h), DETAIL, 'direct Düzenle → Kaydet → Detay');
  eq(h.index, 0, 'direct Düzenle → Kaydet replaces, it does not leave the tab');
}

// ── 7. backStep ──────────────────────────────────────────────────────────────
eq(backStep('default', LIST).kind, 'go', 'backStep: key "default" → go');
eq(backStep('default', LIST).to, LIST, 'backStep: … to the fallback');
eq(backStep('k3j2h1', LIST).kind, 'back', 'backStep: any other key → back');
eq('to' in backStep('k3j2h1', LIST), false, 'backStep: a back step names no page');

// ── 8. reservationFormFallback ───────────────────────────────────────────────
eq(reservationFormFallback({ isEdit: true, id: ID, from: null }), DETAIL, 'fallback: edit → the Detay');
eq(reservationFormFallback({ isEdit: true, id: ID, from: CAL }), DETAIL, 'fallback: edit ignores ?from=');
eq(reservationFormFallback({ isEdit: true, id: undefined, from: null }), LIST, 'fallback: edit without an id → Liste');
eq(reservationFormFallback({ isEdit: false, id: undefined, from: CAL }), CAL, 'fallback: new + from → from');
eq(reservationFormFallback({ isEdit: false, id: undefined, from: null }), LIST, 'fallback: new, no from → Liste');
eq(reservationFormFallback({ isEdit: false, id: undefined, from: '' }), LIST, 'fallback: new, empty from → Liste');
// ?from= comes from the address bar. Only a path that stays on this origin is
// honoured (the old check was a bare startsWith('/'), which lets "//host" by).
for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example', 'javascript:alert(1)', '/\t/evil.example', 'reservations']) {
  eq(
    reservationFormFallback({ isEdit: false, id: undefined, from: bad }),
    LIST,
    `fallback: unsafe from ${JSON.stringify(bad)} → Liste`,
  );
}

// ── 9. afterEditSave ─────────────────────────────────────────────────────────
eq(afterEditSave('k1', { fromDetail: true }, ID).kind, 'back', 'save: opened from the Detay → back');
for (const [label, key, state] of [
  ['no state', 'k1', null],
  ['undefined state', 'k1', undefined],
  ['another state', 'k1', { something: 1 }],
  ['marker not exactly true', 'k1', { fromDetail: 'true' }],
  ['marker false', 'k1', { fromDetail: false }],
  ['a string state', 'k1', 'fromDetail'],
  ['marker but no history behind (key default)', 'default', { fromDetail: true }],
]) {
  const step = afterEditSave(key, state, ID);
  eq(step.kind, 'replace', `save: ${label} → replace`);
  eq(step.to, DETAIL, `save: ${label} → with the Detay`);
}

done();
