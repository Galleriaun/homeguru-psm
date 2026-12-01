// Fixture for src/lib/amount.ts — imports the REAL module.
// Run: node tests/amount.check.mjs
//
// One place reads a money amount that came from the database. It used to be
// written four times (ledger.ts, payments.ts twice, cariHesap.ts) plus the
// Number() calls around paymentState(), and the copies disagreed: two of them
// turned null and '' into 0 — a missing amount became "nothing owed".
import { createHarness } from './support/harness.mjs';

const { parseAmount } = await import(new URL('../src/lib/amount.ts', import.meta.url).href);
const { eq, ok, done } = createHarness('amount');

const show = (v) => (typeof v === 'string' ? `'${v}'` : Array.isArray(v) ? `[${v}]` : String(v));

ok(typeof parseAmount === 'function', 'parseAmount is exported');

// Readable: a finite number, or a string holding one (Postgres numeric can
// arrive either way through PostgREST).
for (const [raw, expected] of [
  [0, 0],
  [12000, 12000],
  [12000.5, 12000.5],
  [-250, -250],
  ['0', 0],
  ['12000', 12000],
  ['12000.00', 12000],
  ['0.10', 0.1],
  ['-250.50', -250.5],
  [' 1500 ', 1500], // surrounding whitespace, as Number() reads it
]) {
  eq(parseAmount(raw), expected, `parseAmount(${show(raw)})`);
}

// Unreadable: NaN, never 0. null and '' are the two that Number() would have
// turned into 0.
for (const raw of [
  null,
  undefined,
  '',
  '   ',
  'abc',
  '12.000,00', // Turkish formatting is not a number
  '12000 TL',
  NaN,
  Infinity,
  -Infinity,
  'Infinity',
  true, // Number(true) is 1
  false, // Number(false) is 0
  [], // Number([]) is 0
  [5], // Number([5]) is 5
  {},
  new Date(0), // Number(new Date(0)) is 0
]) {
  ok(Number.isNaN(parseAmount(raw)), `parseAmount(${show(raw)}) is unreadable (NaN) — got ${String(parseAmount(raw))}`);
}

// It never throws: each caller decides what an unreadable amount means there
// (an error on a money screen, "no badge" on a list).
let threw = false;
try {
  parseAmount(Symbol('x'));
  parseAmount(10n);
} catch {
  threw = true;
}
ok(!threw, 'parseAmount never throws, whatever it is given');
ok(Number.isNaN(parseAmount(10n)), 'a bigint is unreadable, not silently converted');

done();
