// Fixture for the list queries that must never be silently truncated.
// Imports the REAL modules from src/lib/queries; only the supabase client is
// replaced by an in-memory fake that enforces a row cap like PostgREST does.
// Run: node tests/queries.check.mjs
import './support/alias.mjs';
import { createHarness, id } from './support/harness.mjs';
import { db } from './support/fakeSupabase.mjs';

const src = (path) => import(new URL(`../src/lib/queries/${path}`, import.meta.url).href);
const { listReservations, listReservationsInRange, listActiveReservations } = await src('reservations.ts');
const { loadReservationsWithPayments, listPendingPaymentsForReservation } = await src('payments.ts');
const { listLedgerForReservation } = await src('ledger.ts');
const { loadCleaningSnapshot, CLEANING_LOOKBACK_DAYS } = await src('housekeeping.ts');
const { loadDashboardCounts } = await src('dashboard.ts');
const { cleaningStateByUnit } = await import(new URL('../src/lib/cleaningState.ts', import.meta.url).href);
const { listPricesInRange } = await src('property_nightly_prices.ts');
const { listBlocksInRange } = await src('property_blocks.ts');
const { listNotesInRange } = await src('property_date_notes.ts');

const { ok, eq, rejects, done } = createHarness('queries');

const DAY = 86400000;
const T0 = Date.parse('2023-01-01T11:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const sortedBy = (rows, key, ascending) =>
  rows.every((r, i) => {
    if (i === 0) return true;
    const d = Date.parse(r[key]) - Date.parse(rows[i - 1][key]);
    return ascending ? d >= 0 : d <= 0;
  });
const allPaged = () =>
  db.requests.every(
    (r) => r.count === 'exact' && r.order && r.order.column === 'id' && r.limit != null,
  );

/** n reservations, one per day from T0, each staying 2 days. Ids are assigned
 *  in a scrambled order so id order is NOT stay_start order. */
function reservations(n) {
  return Array.from({ length: n }, (_, i) => ({
    id: id(((i * 7919) % n) + 1),
    stay_start: iso(T0 + i * DAY),
    stay_end: iso(T0 + (i + 2) * DAY),
    status: i % 10 === 0 ? 'cancelled' : i % 3 === 0 ? 'active' : 'completed',
    stay_type: 'NIGHTLY',
    total_amount: 1000 + i,
  }));
}

// ───── listReservations ─────
// The bug: 1410 reservations, a 1000-row cap. The Liste and Borçlular lost the
// 410 oldest stays.
{
  db.reset();
  db.tables.reservations = reservations(1410);
  db.maxRows = 1000;
  const rows = await listReservations();
  eq(rows.length, 1410, 'listReservations: all 1410 through a 1000 cap');
  eq(new Set(rows.map((r) => r.id)).size, 1410, 'listReservations: no duplicates');
  ok(sortedBy(rows, 'stay_start', false), 'listReservations: newest stay_start first');
  eq(rows[rows.length - 1].stay_start, iso(T0), 'listReservations: the OLDEST stay is present (it used to be dropped)');
  eq(rows[0].stay_start, iso(T0 + 1409 * DAY), 'listReservations: the newest stay is first');
  ok(allPaged(), 'listReservations: every request is counted, id-ordered and limited');
  ok(
    db.requests[0].columns.includes('guest:guests(full_name, phone)') &&
      db.requests[0].columns.includes('total_amount'),
    'listReservations: still selects the joined names and the total',
  );

  db.reset();
  db.tables.reservations = reservations(1410);
  db.maxRows = 10000;
  eq((await listReservations()).length, 1410, 'listReservations: all rows under the cap');
  eq(db.requests.length, 1, 'listReservations: one request when under the cap');

  db.reset();
  db.tables.reservations = [];
  eq((await listReservations()).length, 0, 'listReservations: empty table → []');
}

// The exclusion-constraint error keeps its friendly Turkish translation.
{
  db.reset();
  db.tables.reservations = reservations(5);
  db.beforeRequest = () => ({ error: { message: 'conflict', code: '23P01' } });
  await rejects(() => listReservations(), 'listReservations: errors go through wrapErr', /çakışıyor/);
}

// ───── listReservationsInRange ─────
{
  // Window = days [100, 1300) of the fixture. A stay overlaps when it starts
  // before the window ends AND ends after the window starts (both strict).
  const start = iso(T0 + 100 * DAY);
  const end = iso(T0 + 1300 * DAY);
  const all = reservations(1410);
  const expected = all.filter(
    (r) => Date.parse(r.stay_start) < Date.parse(end) && Date.parse(r.stay_end) > Date.parse(start),
  );

  db.reset();
  db.tables.reservations = all;
  db.maxRows = 1000;
  const rows = await listReservationsInRange(start, end);
  eq(expected.length, 1201, 'fixture sanity: 1201 stays overlap the window');
  eq(rows.length, expected.length, 'listReservationsInRange: every overlapping stay through a 1000 cap');
  const got = new Set(rows.map((r) => r.id));
  ok(expected.every((r) => got.has(r.id)), 'listReservationsInRange: exactly the overlapping stays');
  ok(sortedBy(rows, 'stay_start', true), 'listReservationsInRange: earliest stay_start first');
  ok(allPaged(), 'listReservationsInRange: every request is counted, id-ordered and limited');

  // Boundaries: a stay that ENDS exactly at the window start, and one that
  // STARTS exactly at the window end, do not overlap.
  const endsAtStart = all.find((r) => r.stay_end === start);
  const startsAtEnd = all.find((r) => r.stay_start === end);
  ok(endsAtStart && !got.has(endsAtStart.id), 'listReservationsInRange: stay ending at the window start is excluded');
  ok(startsAtEnd && !got.has(startsAtEnd.id), 'listReservationsInRange: stay starting at the window end is excluded');
  const lastInside = all.find((r) => r.stay_start === iso(T0 + 1299 * DAY));
  const firstInside = all.find((r) => r.stay_end === iso(T0 + 101 * DAY));
  ok(got.has(lastInside.id), 'listReservationsInRange: stay starting the day before the window end is included');
  ok(got.has(firstInside.id), 'listReservationsInRange: stay ending the day after the window start is included');

  db.reset();
  db.tables.reservations = all;
  eq((await listReservationsInRange(start, end)).length, 1201, 'listReservationsInRange: same result with no cap');
  eq(db.requests.length, 1, 'listReservationsInRange: one request when under the cap');
}

// ───── listActiveReservations (shares the select list; not paged) ─────
{
  db.reset();
  db.tables.reservations = reservations(60);
  const rows = await listActiveReservations();
  eq(rows.length, 18, 'listActiveReservations: only active stays');
  ok(rows.every((r) => r.status === 'active'), 'listActiveReservations: all active');
  ok(sortedBy(rows, 'stay_start', false), 'listActiveReservations: newest first');
}

// ───── loadReservationsWithPayments ─────
{
  // 1321 active rows + DISPUTED noise. Reservation k gets payments of 100 each;
  // amounts alternate between number and numeric-string, as PostgREST may send.
  const payments = [];
  let n = 0;
  const expected = new Map();
  for (let i = 0; i < 1321; i++) {
    const reservation_id = id(5000 + (i % 400));
    const status = i % 2 === 0 ? 'CONFIRMED' : 'UNCONFIRMED';
    payments.push({ id: id(((i * 7919) % 1321) + 1), reservation_id, amount: i % 3 === 0 ? '100.00' : 100, status });
    expected.set(reservation_id, (expected.get(reservation_id) ?? 0) + 100);
    n++;
  }
  for (let i = 0; i < 50; i++) {
    payments.push({ id: id(9000 + i), reservation_id: id(5000 + i), amount: 999, status: 'DISPUTED' });
  }

  db.reset();
  db.tables.payment_collections = payments;
  db.maxRows = 1000;
  const map = await loadReservationsWithPayments();
  eq(map.size, 400, 'loadReservationsWithPayments: one entry per reservation');
  let total = 0;
  let exact = true;
  for (const [k, v] of map) {
    total += v;
    if (expected.get(k) !== v) exact = false;
  }
  eq(total, n * 100, 'loadReservationsWithPayments: every active payment summed through a 1000 cap');
  ok(exact, 'loadReservationsWithPayments: each reservation has its exact sum (DISPUTED excluded, strings summed numerically)');
  ok(allPaged(), 'loadReservationsWithPayments: every request is counted, id-ordered and limited');

  db.reset();
  db.tables.payment_collections = payments;
  await loadReservationsWithPayments();
  eq(db.requests.length, 1, 'loadReservationsWithPayments: one request when under the cap');

  // A failed page must reject — an understated sum would mark paid stays unpaid.
  db.reset();
  db.tables.payment_collections = payments;
  db.maxRows = 1000;
  db.beforeRequest = (i) => (i === 1 ? { error: { message: 'network', code: 'X' } } : undefined);
  await rejects(() => loadReservationsWithPayments(), 'loadReservationsWithPayments: a failed page rejects', /network/);

  // An unreadable amount must reject rather than poison a sum with NaN
  // (NaN compares false to everything: the stay would read as fully paid).
  // null and '' count as unreadable: Number() turns both into 0, which would
  // silently understate what a guest has paid.
  for (const bad of ['abc', null, '']) {
    db.reset();
    db.tables.payment_collections = [
      { id: id(1), reservation_id: id(5000), amount: 100, status: 'CONFIRMED' },
      { id: id(2), reservation_id: id(5000), amount: bad, status: 'CONFIRMED' },
    ];
    await rejects(
      () => loadReservationsWithPayments(),
      `loadReservationsWithPayments: an unreadable amount (${String(bad)}) rejects`,
      /tutar/,
    );
  }

  // Rows without a reservation are skipped, as before.
  db.reset();
  db.tables.payment_collections = [
    { id: id(1), reservation_id: null, amount: 100, status: 'CONFIRMED' },
    { id: id(2), reservation_id: id(5000), amount: 250, status: 'UNCONFIRMED' },
  ];
  const small = await loadReservationsWithPayments();
  eq(small.size, 1, 'loadReservationsWithPayments: a row without reservation_id is skipped');
  eq(small.get(id(5000)), 250, 'loadReservationsWithPayments: single payment sum');
}

// ───── listPricesInRange ─────
{
  // 3 units × 600 nights from 2026-05-01 = 1800 override rows.
  const day0 = Date.parse('2026-05-01T00:00:00Z');
  const date = (i) => new Date(day0 + i * DAY).toISOString().slice(0, 10);
  const units = [id(71), id(72), id(73)];
  const prices = [];
  let k = 0;
  for (let d = 0; d < 600; d++) {
    for (const unit_id of units) {
      prices.push({ id: id(((k * 7919) % 1800) + 1), unit_id, price_date: date(d), price: 1000 + d });
      k++;
    }
  }

  db.reset();
  db.tables.property_nightly_prices = prices;
  db.maxRows = 1000;
  const all = await listPricesInRange(date(0), date(600));
  eq(all.length, 1800, 'listPricesInRange: all 1800 overrides through a 1000 cap');
  ok(sortedBy(all, 'price_date', true), 'listPricesInRange: ordered by date');
  ok(allPaged(), 'listPricesInRange: every request is counted, id-ordered and limited');

  // [start, end): the start date is included, the end date is not.
  db.reset();
  db.tables.property_nightly_prices = prices;
  const window = await listPricesInRange(date(10), date(13));
  eq(window.length, 9, 'listPricesInRange: 3 nights × 3 units');
  ok(window.some((r) => r.price_date === date(10)), 'listPricesInRange: start date included');
  ok(!window.some((r) => r.price_date === date(13)), 'listPricesInRange: end date excluded');

  // With a unit: only that unit's rows — what the reservation form prices from.
  db.reset();
  db.tables.property_nightly_prices = prices;
  const one = await listPricesInRange(date(10), date(40), units[1]);
  eq(one.length, 30, 'listPricesInRange(unit): one row per night');
  ok(one.every((r) => r.unit_id === units[1]), 'listPricesInRange(unit): only the requested unit');
  eq(db.requests.length, 1, 'listPricesInRange(unit): one request');
  ok(
    db.requests[0].ops.some((o) => o.op === 'eq' && o.column === 'unit_id' && o.value === units[1]),
    'listPricesInRange(unit): the unit filter is applied by the server, not in the browser',
  );
}

// ───── listBlocksInRange ─────
{
  const blocks = Array.from({ length: 1200 }, (_, i) => ({
    id: id(((i * 7919) % 1200) + 1),
    block_start: iso(T0 + i * DAY),
    block_end: iso(T0 + (i + 1) * DAY),
  }));
  db.reset();
  db.tables.property_blocks = blocks;
  db.maxRows = 1000;
  const rows = await listBlocksInRange(iso(T0), iso(T0 + 1200 * DAY));
  eq(rows.length, 1200, 'listBlocksInRange: all 1200 through a 1000 cap');
  ok(sortedBy(rows, 'block_start', true), 'listBlocksInRange: ordered by block_start');
  ok(allPaged(), 'listBlocksInRange: every request is counted, id-ordered and limited');

  db.reset();
  db.tables.property_blocks = blocks;
  const part = await listBlocksInRange(iso(T0 + 10 * DAY), iso(T0 + 12 * DAY));
  eq(part.length, 2, 'listBlocksInRange: only blocks overlapping the window (touching edges excluded)');
}

// ───── listNotesInRange ─────
{
  const day0 = Date.parse('2026-05-01T00:00:00Z');
  const date = (i) => new Date(day0 + i * DAY).toISOString().slice(0, 10);
  const notes = Array.from({ length: 1100 }, (_, i) => ({
    id: id(((i * 7919) % 1100) + 1),
    note_date: date(i),
    note: `n${i}`,
  }));
  db.reset();
  db.tables.property_date_notes = notes;
  db.maxRows = 1000;
  const rows = await listNotesInRange(date(0), date(1100));
  eq(rows.length, 1100, 'listNotesInRange: all 1100 through a 1000 cap');
  ok(sortedBy(rows, 'note_date', true), 'listNotesInRange: ordered by date');
  ok(allPaged(), 'listNotesInRange: every request is counted, id-ordered and limited');

  db.reset();
  db.tables.property_date_notes = notes;
  const part = await listNotesInRange(date(5), date(8));
  eq(part.length, 3, 'listNotesInRange: [start, end) — 3 days');
  ok(!part.some((r) => r.note_date === date(8)), 'listNotesInRange: end date excluded');
}

// ───── listPendingPaymentsForReservation ─────
// The Cari Hesap section lists the payments still waiting for approval. Only
// UNCONFIRMED rows of THIS reservation may come back: a CONFIRMED payment is
// already a cari row (it would be counted twice), a DISPUTED one was rejected.
{
  const R = id(7000);
  const fixture = () => [
    { id: id(1), reservation_id: R, amount: 3000, method: 'TRANSFER', status: 'UNCONFIRMED', created_at: iso(T0 + 2 * DAY) },
    { id: id(2), reservation_id: R, amount: '1500.50', method: 'CASH', status: 'UNCONFIRMED', created_at: iso(T0 + 5 * DAY) },
    { id: id(3), reservation_id: R, amount: 2000, method: 'CASH', status: 'CONFIRMED', created_at: iso(T0 + 1 * DAY) },
    { id: id(4), reservation_id: R, amount: 900, method: 'CARD', status: 'DISPUTED', created_at: iso(T0 + 3 * DAY) },
    { id: id(5), reservation_id: id(7001), amount: 777, method: 'CASH', status: 'UNCONFIRMED', created_at: iso(T0 + 4 * DAY) },
  ];

  db.reset();
  db.tables.payment_collections = fixture();
  const rows = await listPendingPaymentsForReservation(R);
  eq(rows.length, 2, 'pending payments: only the UNCONFIRMED rows of this reservation');
  eq(rows.map((r) => r.id).join(','), [id(2), id(1)].join(','), 'pending payments: newest first');
  ok(!rows.some((r) => r.id === id(3)), 'pending payments: a CONFIRMED payment is not pending (it is already a cari row)');
  ok(!rows.some((r) => r.id === id(4)), 'pending payments: a DISPUTED (rejected) payment is not listed');
  ok(!rows.some((r) => r.id === id(5)), 'pending payments: another reservation’s payment is not listed');
  eq(rows[0].amount, 1500.5, 'pending payments: a numeric string becomes a number');
  eq(rows[1].amount, 3000, 'pending payments: amount');
  eq(rows[1].method, 'TRANSFER', 'pending payments: method');
  eq(rows[0].created_at, iso(T0 + 5 * DAY), 'pending payments: collection time');
  eq(Object.keys(rows[0]).sort().join(','), 'amount,created_at,id,method', 'pending payments: exactly the four fields the screen needs');

  eq(db.requests.length, 1, 'pending payments: one request');
  const request = db.requests[0];
  eq(request.table, 'payment_collections', 'pending payments: reads payment_collections');
  ok(
    request.ops.some((o) => o.op === 'eq' && o.column === 'reservation_id' && o.value === R),
    'pending payments: filtered to the reservation',
  );
  ok(
    request.ops.some((o) => o.op === 'eq' && o.column === 'status' && o.value === 'UNCONFIRMED'),
    'pending payments: filtered to UNCONFIRMED',
  );
  eq(request.ops.length, 2, 'pending payments: no other filter');

  db.reset();
  db.tables.payment_collections = fixture();
  eq((await listPendingPaymentsForReservation(id(9999))).length, 0, 'pending payments: none for a reservation without any');

  // An unreadable amount must reject: on this screen it would become a sum.
  for (const bad of ['abc', null, '']) {
    db.reset();
    db.tables.payment_collections = [
      { id: id(1), reservation_id: R, amount: bad, method: 'CASH', status: 'UNCONFIRMED', created_at: iso(T0) },
    ];
    await rejects(
      () => listPendingPaymentsForReservation(R),
      `pending payments: an unreadable amount (${String(bad)}) rejects`,
      /tutar/,
    );
  }

  db.reset();
  db.tables.payment_collections = fixture();
  db.beforeRequest = () => ({ error: { message: 'network', code: 'X' } });
  await rejects(() => listPendingPaymentsForReservation(R), 'pending payments: a failed request rejects', /network/);
}

// ───── listLedgerForReservation ─────
{
  const R = id(7000);
  const fixture = () => [
    { id: id(1), reservation_id: R, type: 'DEBT', amount: 7500, note: 'Otomatik borçlandırma (giriş)', created_at: iso(T0), created_by: null },
    {
      id: id(2),
      reservation_id: R,
      type: 'PAYMENT',
      amount: '2000.00',
      note: 'Ödeme — CASH (onaylandı)',
      created_at: iso(T0 + DAY),
      created_by: id(900),
      payment_collection_id: id(102),
      payment_collection: { method: 'CASH', created_at: iso(T0 + DAY / 2) },
    },
    { id: id(3), reservation_id: id(7001), type: 'DEBT', amount: 1, note: 'başka rezervasyon', created_at: iso(T0), created_by: null },
  ];

  db.reset();
  db.tables.ledger_entries = fixture();
  const rows = await listLedgerForReservation(R);
  eq(rows.length, 2, 'ledger: only this reservation’s rows');
  eq(rows.map((r) => r.id).join(','), [id(2), id(1)].join(','), 'ledger: newest first');
  eq(db.requests.length, 1, 'ledger: one request');
  ok(
    db.requests[0].columns.includes('payment_collection:payment_collections(method, created_at)'),
    'ledger: the linked collection’s method AND date are selected (a Personel is shown when the money was collected)',
  );
  ok(
    db.requests[0].ops.some((o) => o.op === 'eq' && o.column === 'reservation_id' && o.value === R),
    'ledger: filtered to the reservation',
  );

  for (const bad of ['abc', null, '']) {
    db.reset();
    db.tables.ledger_entries = [
      { id: id(1), reservation_id: R, type: 'DEBT', amount: bad, note: 'x', created_at: iso(T0), created_by: null },
    ];
    await rejects(() => listLedgerForReservation(R), `ledger: an unreadable amount (${String(bad)}) rejects`, /tutar/);
  }
}

// ───── loadCleaningSnapshot ─────
// The Temizlik screen and the Panel tile decide "Kirli" from the latest mark of
// each unit and from when stays ENDED — and "ended" is judged by the server's
// clock, not the device's. cleaning_snapshot() (migration 146) hands over all
// three in ONE value, so the server's row cap cannot cut it.
const SNAPSHOT_NOW = '2026-10-07T06:00:00.123456+00:00';
const snapshotFixture = () => ({
  server_now: SNAPSHOT_NOW,
  marks: [
    { unit_id: id(101), status: 'CLEAN', updated_at: '2026-10-06T12:15:00+00:00', updated_by: id(900) },
    { unit_id: id(102), status: 'DIRTY', updated_at: '2026-10-07T05:02:00+00:00', updated_by: null },
    { unit_id: id(103), status: 'CLEAN', updated_at: '2026-10-05T09:00:00+00:00', updated_by: id(901) },
  ],
  stays: [
    // 101: checkout today 11:00 Istanbul (08:00 UTC) — still ahead at 06:00 UTC
    { unit_id: id(101), stay_end: '2026-10-07T00:00:00+00:00', stay_type: 'OVERNIGHT', late_checkout_hours: 0, status: 'active', completed_at: null },
    // 102: booked until the 9th, completed by hand at 05:02 (the Kirli mark above)
    { unit_id: id(102), stay_end: '2026-10-09T00:00:00+00:00', stay_type: 'OVERNIGHT', late_checkout_hours: 2, status: 'completed', completed_at: '2026-10-07T05:02:00+00:00' },
    // 103: ended yesterday, after its last cleaning
    { unit_id: id(103), stay_end: '2026-10-06T00:00:00+00:00', stay_type: 'OVERNIGHT', late_checkout_hours: 0, status: 'completed', completed_at: '2026-10-06T08:02:00+00:00' },
    // a stay whose birim was deleted
    { unit_id: null, stay_end: '2026-10-06T00:00:00+00:00', stay_type: 'OVERNIGHT', late_checkout_hours: 0, status: 'completed', completed_at: null },
  ],
});
{
  db.reset();
  db.rpcs.cleaning_snapshot = snapshotFixture;
  const snap = await loadCleaningSnapshot();

  eq(db.requests.length, 1, 'loadCleaningSnapshot: ONE request');
  eq(db.requests[0].rpc, 'cleaning_snapshot', 'loadCleaningSnapshot: calls cleaning_snapshot');
  eq(db.requests[0].args.p_lookback_days, CLEANING_LOOKBACK_DAYS, 'loadCleaningSnapshot: asks for the lookback the rule documents');
  ok(CLEANING_LOOKBACK_DAYS >= 30, 'loadCleaningSnapshot: looks back at least a month');

  eq(snap.serverNow, Date.parse(SNAPSHOT_NOW), 'loadCleaningSnapshot: the server clock, as epoch milliseconds');
  ok(snap.marks instanceof Map, 'loadCleaningSnapshot: marks keyed by unit');
  eq(snap.marks.size, 3, 'loadCleaningSnapshot: one mark per unit');
  eq(snap.marks.get(id(101)).status, 'CLEAN', 'loadCleaningSnapshot: mark status');
  eq(snap.marks.get(id(101)).updated_at, '2026-10-06T12:15:00+00:00', 'loadCleaningSnapshot: mark time');
  eq(snap.marks.get(id(101)).updated_by, id(900), 'loadCleaningSnapshot: who marked it (for "Son Değiştiren")');
  eq(snap.marks.get(id(102)).updated_by, null, 'loadCleaningSnapshot: a mark written by the system has no author');
  eq(snap.stays.length, 4, 'loadCleaningSnapshot: every stay, the unit-less one included (the rule skips it)');
  eq(snap.stays[1].completed_at, '2026-10-07T05:02:00+00:00', 'loadCleaningSnapshot: completed_at travels with the stay');
  eq(snap.stays[0].completed_at, null, 'loadCleaningSnapshot: a running stay has none');

  // What comes back feeds the rule as it is, at the SERVER's time.
  const states = cleaningStateByUnit([id(101), id(102), id(103), id(104)], snap.marks, snap.stays, snap.serverNow);
  eq(states.get(id(101)).status, 'CLEAN', 'snapshot → rule: checkout still ahead by the server clock → Temiz');
  eq(states.get(id(102)).status, 'DIRTY', 'snapshot → rule: early checkout → Kirli');
  eq(states.get(id(103)).status, 'DIRTY', 'snapshot → rule: stay ended after the last cleaning → Kirli');
  eq(states.get(id(104)).status, 'DIRTY', 'snapshot → rule: a unit nobody marked → the default');

  db.reset();
  db.rpcs.cleaning_snapshot = () => ({ server_now: SNAPSHOT_NOW, marks: [], stays: [] });
  const empty = await loadCleaningSnapshot();
  eq(empty.marks.size, 0, 'loadCleaningSnapshot: no marks → empty map');
  eq(empty.stays.length, 0, 'loadCleaningSnapshot: no stays → []');

  // A failed call rejects — a list that silently reads "Temiz" is the worst outcome.
  db.reset();
  db.rpcs.cleaning_snapshot = snapshotFixture;
  db.beforeRequest = () => ({ error: { message: 'network', code: 'X' } });
  await rejects(() => loadCleaningSnapshot(), 'loadCleaningSnapshot: a failed call rejects', /network/);

  // The function is missing (the app deployed before migration 146).
  db.reset();
  db.rpcs.cleaning_snapshot = snapshotFixture;
  db.beforeRequest = () => ({
    error: { message: 'Could not find the function public.cleaning_snapshot(p_lookback_days) in the schema cache', code: 'PGRST202' },
  });
  await rejects(() => loadCleaningSnapshot(), 'loadCleaningSnapshot: a missing function rejects with its code', /PGRST202/);

  // Anything that is not the agreed shape rejects rather than become a part of a list.
  const good = snapshotFixture();
  const shapes = [
    ['null', null],
    ['a string', 'x'],
    ['an array', []],
    ['an empty object', {}],
    ['no server clock', { marks: [], stays: [] }],
    ['an unreadable server clock', { ...good, server_now: 'nonsense' }],
    ['marks not a list', { ...good, marks: null }],
    ['stays not a list', { ...good, stays: 'x' }],
    ['a mark without a unit', { ...good, marks: [{ unit_id: null, status: 'CLEAN', updated_at: SNAPSHOT_NOW, updated_by: null }] }],
    ['a mark with an unknown status', { ...good, marks: [{ unit_id: id(101), status: 'SPOTLESS', updated_at: SNAPSHOT_NOW, updated_by: null }] }],
    ['a mark that is not an object', { ...good, marks: ['x'] }],
    ['a stay that is not an object', { ...good, stays: [null] }],
    ['a stay with an unknown stay type', { ...good, stays: [{ ...good.stays[0], stay_type: 7 }] }],
  ];
  for (const [label, value] of shapes) {
    db.reset();
    db.rpcs.cleaning_snapshot = () => value;
    await rejects(() => loadCleaningSnapshot(), `loadCleaningSnapshot: ${label} rejects`, /Temizlik verisi/);
  }

  // The old loaders are gone: nothing can go back to downloading the whole
  // cleaning history, or to two requests that the row cap could cut.
  const hk = await src('housekeeping.ts');
  for (const name of ['listAllTasks', 'listStaysForCleaning', 'latestPerUnit']) {
    eq(typeof hk[name], 'undefined', `housekeeping.ts no longer exports ${name}`);
  }
}

// ───── loadDashboardCounts ─────
// A count that could not be loaded is NOT zero. The Panel used to show 0 for
// it — "0 Kirli Daire" while the list had simply failed to load.
{
  const { istanbulToday } = await import(new URL('../src/lib/utils.ts', import.meta.url).href);
  const today = istanbulToday();
  const todayAt = (hhmm) => `${today}T${hhmm}:00Z`;
  const far = '2020-01-01T00:00:00Z';

  const setup = () => {
    db.reset();
    db.tables.reservations = [
      { id: id(1), stay_start: todayAt('10:00'), stay_end: far, status: 'active' }, // giriş bugün
      { id: id(2), stay_start: todayAt('14:00'), stay_end: far, status: 'upcoming' }, // giriş bugün
      { id: id(3), stay_start: todayAt('12:00'), stay_end: far, status: 'cancelled' }, // iptal — sayılmaz
      { id: id(4), stay_start: far, stay_end: todayAt('00:00'), status: 'active' }, // çıkış bugün
      { id: id(5), stay_start: far, stay_end: far, status: 'active' },
      { id: id(6), stay_start: far, stay_end: far, status: 'completed' },
    ];
    db.tables.payment_collections = [
      { id: id(1), status: 'UNCONFIRMED' },
      { id: id(2), status: 'UNCONFIRMED' },
      { id: id(3), status: 'CONFIRMED' },
    ];
    db.tables.housekeeping_issues = [
      { id: id(1), status: 'OPEN' },
      { id: id(2), status: 'RESOLVED' },
    ];
    db.tables.units = [101, 102, 103, 104].map((n) => ({ id: id(n), name: String(n), property_id: id(1) }));
    db.rpcs.cleaning_snapshot = snapshotFixture;
  };

  setup();
  const c = await loadDashboardCounts();
  eq(c.checkInsToday, 2, 'dashboard: check-ins today (cancelled excluded)');
  eq(c.checkOutsToday, 1, 'dashboard: check-outs today');
  eq(c.activeNow, 3, 'dashboard: active now');
  eq(c.pendingPayments, 2, 'dashboard: payments waiting for approval');
  eq(c.openIssues, 1, 'dashboard: open issues');
  eq(c.dirtyUnits, 3, 'dashboard: Kirli units by the same rule as Temizlik, at the server clock (102, 103 and the never-marked 104)');
  eq(db.requests.filter((r) => r.rpc === 'cleaning_snapshot').length, 1, 'dashboard: one cleaning_snapshot call');
  eq(db.requests.filter((r) => r.table === 'housekeeping_tasks').length, 0, 'dashboard: the cleaning history is no longer downloaded');
  ok(
    db.requests.filter((r) => r.table === 'reservations').every((r) => r.head === true),
    'dashboard: reservations are only COUNTED — no stay rows are downloaded for the tile',
  );

  // One count fails → that tile is unknown (null). The others still load.
  setup();
  db.beforeRequest = (i, r) => (r.table === 'housekeeping_issues' ? { error: { message: 'boom', code: 'X' } } : undefined);
  let f = await loadDashboardCounts();
  eq(f.openIssues, null, 'dashboard: a count that failed to load is null, not 0');
  eq(f.checkInsToday, 2, 'dashboard: …and the other tiles still load');
  eq(f.dirtyUnits, 3, 'dashboard: …the Kirli tile too');

  // The cleaning snapshot fails → the Kirli tile is unknown.
  setup();
  db.beforeRequest = (i, r) => (r.rpc === 'cleaning_snapshot' ? { error: { message: 'boom', code: 'X' } } : undefined);
  f = await loadDashboardCounts();
  eq(f.dirtyUnits, null, 'dashboard: Kirli is null when the cleaning data did not load (it used to read 0)');
  eq(f.activeNow, 3, 'dashboard: …and the rest still loads');

  // The unit list fails → the Kirli tile is unknown too.
  setup();
  db.beforeRequest = (i, r) => (r.table === 'units' ? { error: { message: 'boom', code: 'X' } } : undefined);
  f = await loadDashboardCounts();
  eq(f.dirtyUnits, null, 'dashboard: Kirli is null when the unit list did not load');

  // Everything fails → every tile unknown, and the call still does not throw.
  setup();
  db.beforeRequest = () => ({ error: { message: 'boom', code: 'X' } });
  f = await loadDashboardCounts();
  ok(Object.values(f).every((v) => v === null), 'dashboard: nothing loaded → every tile is null, none is 0');
  eq(Object.keys(f).length, 6, 'dashboard: six tiles');

  // A real zero is still zero.
  setup();
  db.tables.housekeeping_issues = [];
  db.tables.payment_collections = [];
  f = await loadDashboardCounts();
  eq(f.openIssues, 0, 'dashboard: no open issues → 0');
  eq(f.pendingPayments, 0, 'dashboard: nothing waiting → 0');
}

// ───── guests: the duplicate refusal and the audited lookup ─────
// Since migration 147 a TC kimlik / passport that is already on file is refused
// with SQLSTATE HG409 and a sentence that names nobody. The app recognises the
// code and asks find_guest_by_identity(), which writes an audit row for every
// guest it hands out.
{
  const guests = await src('guests.ts');
  const { createGuest, updateGuest, findGuestByIdentity, DuplicateGuestError } = guests;
  ok(typeof findGuestByIdentity === 'function', 'guests: findGuestByIdentity is exported');
  ok(typeof DuplicateGuestError === 'function', 'guests: DuplicateGuestError is exported');

  const caught = async (fn) => {
    try {
      await fn();
    } catch (e) {
      return e;
    }
    return null;
  };
  const isDuplicate = (e) => typeof DuplicateGuestError === 'function' && e instanceof DuplicateGuestError;
  const REFUSAL = 'Bu TC kimlik numarası zaten kayıtlı. Aynı TC ile ikinci misafir oluşturulamaz — mevcut misafiri kullanın.';

  // createGuest refused with HG409 → a DuplicateGuestError carrying the sentence
  // as it is, without "(HG409)" stuck on its end.
  db.reset();
  db.rpcs.create_guest = () => ({ id: id(1) });
  db.beforeRequest = () => ({ error: { message: REFUSAL, code: 'HG409' } });
  let e = await caught(() => createGuest({ full_name: 'Tekrar', tc_kimlik: '17459967402' }));
  ok(isDuplicate(e), 'createGuest: an HG409 refusal is a DuplicateGuestError');
  eq(e && e.message, REFUSAL, 'createGuest: the refusal sentence is shown as written, without the code');
  ok(e instanceof Error, 'createGuest: it is still an Error (screens that only read .message keep working)');

  db.reset();
  db.rpcs.update_guest = () => ({ id: id(1) });
  db.beforeRequest = () => ({ error: { message: 'Bu pasaport numarası başka bir misafire ait. Aynı pasaport iki misafirde birden olamaz.', code: 'HG409' } });
  e = await caught(() => updateGuest(id(1), { full_name: 'Tekrar', passport: 'U12345678' }));
  ok(isDuplicate(e), 'updateGuest: an HG409 refusal is a DuplicateGuestError');

  // Every other error stays what it was.
  db.reset();
  db.rpcs.create_guest = () => ({ id: id(1) });
  db.beforeRequest = () => ({ error: { message: 'Misafir oluşturma yetkisi yok', code: 'P0001' } });
  e = await caught(() => createGuest({ full_name: 'X' }));
  ok(e && !isDuplicate(e), 'createGuest: a plain refusal (P0001) is NOT a duplicate');
  eq(e && e.message, 'Misafir oluşturma yetkisi yok', 'createGuest: an authored message keeps its text, no code');
  db.reset();
  db.rpcs.create_guest = () => ({ id: id(1) });
  db.beforeRequest = () => ({ error: { message: 'insert or update violates foreign key', code: '23503' } });
  e = await caught(() => createGuest({ full_name: 'X' }));
  ok(e && !isDuplicate(e) && /\(23503\)$/.test(e.message), 'createGuest: a database failure keeps its code for the bug report');

  // findGuestByIdentity: one call, both numbers as given, rows mapped.
  const rows = [
    { id: id(11), full_name: 'Ahmet Genel', phone: '+90 555 000 00 01', matched: 'tc' },
    { id: id(12), full_name: 'Ahmet Genel (eski kayıt)', phone: null, matched: 'tc' },
  ];
  db.reset();
  db.rpcs.find_guest_by_identity = () => rows;
  let found = await findGuestByIdentity({ tc_kimlik: '17459967402', passport: null });
  eq(db.requests.length, 1, 'findGuestByIdentity: one request');
  eq(db.requests[0].rpc, 'find_guest_by_identity', 'findGuestByIdentity: calls find_guest_by_identity');
  eq(db.requests[0].args._tc_kimlik, '17459967402', 'findGuestByIdentity: sends the TC');
  eq(db.requests[0].args._passport, null, 'findGuestByIdentity: an absent passport is sent as null');
  eq(found.length, 2, 'findGuestByIdentity: EVERY guest holding the number (old duplicate records too)');
  eq(found[0].id, id(11), 'findGuestByIdentity: id');
  eq(found[0].full_name, 'Ahmet Genel', 'findGuestByIdentity: name');
  eq(found[0].phone, '+90 555 000 00 01', 'findGuestByIdentity: phone');
  eq(found[1].phone, null, 'findGuestByIdentity: a missing phone stays null');
  eq(found[0].matched, 'tc', 'findGuestByIdentity: which number matched');

  db.reset();
  db.rpcs.find_guest_by_identity = () => rows;
  await findGuestByIdentity({ tc_kimlik: '  ', passport: ' u12-345 ' });
  eq(db.requests[0].args._tc_kimlik, null, 'findGuestByIdentity: a blank TC is sent as null');
  eq(db.requests[0].args._passport, 'u12-345', 'findGuestByIdentity: the passport is trimmed, otherwise as typed (the database normalises it)');

  // Nothing to look up → no request at all: every call that finds a guest is
  // written to the audit log, so the app does not call it for nothing.
  for (const empty of [{}, { tc_kimlik: null, passport: null }, { tc_kimlik: '', passport: '   ' }]) {
    db.reset();
    db.rpcs.find_guest_by_identity = () => rows;
    found = await findGuestByIdentity(empty);
    eq(found.length, 0, `findGuestByIdentity: nothing to look up (${JSON.stringify(empty)}) → []`);
    eq(db.requests.length, 0, 'findGuestByIdentity: …and no request is made');
  }

  db.reset();
  db.rpcs.find_guest_by_identity = () => [];
  eq((await findGuestByIdentity({ tc_kimlik: '17459967402' })).length, 0, 'findGuestByIdentity: nobody holds it → []');
  db.reset();
  db.rpcs.find_guest_by_identity = () => null;
  eq((await findGuestByIdentity({ tc_kimlik: '17459967402' })).length, 0, 'findGuestByIdentity: an empty answer → []');

  // One row per guest even if the database ever sent a guest twice.
  db.reset();
  db.rpcs.find_guest_by_identity = () => [rows[0], { ...rows[0], matched: 'passport' }];
  eq((await findGuestByIdentity({ tc_kimlik: '17459967402', passport: 'U1' })).length, 1, 'findGuestByIdentity: a guest is listed once');

  // A refusal (a role that may not look up) rejects with the server's sentence.
  db.reset();
  db.rpcs.find_guest_by_identity = () => rows;
  db.beforeRequest = () => ({ error: { message: 'Kimlik numarasıyla misafir arama yetkiniz yok.', code: '42501' } });
  e = await caught(() => findGuestByIdentity({ tc_kimlik: '17459967402' }));
  eq(e && e.message, 'Kimlik numarasıyla misafir arama yetkiniz yok.', 'findGuestByIdentity: a refusal rejects with its sentence');

  // A row that is not a guest rejects rather than be offered for selection.
  db.reset();
  db.rpcs.find_guest_by_identity = () => [{ id: null, full_name: 'x', phone: null, matched: 'tc' }];
  await rejects(() => findGuestByIdentity({ tc_kimlik: '17459967402' }), 'findGuestByIdentity: a row without an id rejects', /okunamadı/);
}

done();
