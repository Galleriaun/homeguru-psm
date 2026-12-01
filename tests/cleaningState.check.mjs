// Fixture for src/lib/cleaningState.ts — imports the REAL module.
// Run: node tests/cleaningState.check.mjs
//
// A unit is "Kirli" when a stay on it has ENDED after the last cleaning mark —
// decided by the stay's end time, not by the reservation's status (owner rule,
// 2026-10-07).
//
// Why: the old rule wrote a "Kirli" mark only when a stay CHANGED to
// "Tamamlandı". A stay that already was "Tamamlandı" while the guest was still
// in the room never changed again, so its unit was never marked. Two ways that
// happened in production, both reproduced below with the real dates:
//   B5 — entered at 00:45 for a guest who arrived after midnight, check-in
//        dated the day before, one night: checkout = today, so the form saved it
//        as "Tamamlandı" at once. Extended later; still "Tamamlandı".
//   B2 — a one-night stay completed by the job at 11:02, then extended seven
//        times with "Uzat", which moves the checkout but never the status.
import './support/alias.mjs';
import { createHarness, id } from './support/harness.mjs';

const {
  stayEndsAt,
  stayEffectiveEnd,
  nextStayEndAfter,
  mergeLatestMarks,
  latestEndedStayPerUnit,
  cleaningState,
  cleaningStateByUnit,
  DEFAULT_CLEANING_STATUS,
} = await import(new URL('../src/lib/cleaningState.ts', import.meta.url).href);
const { checkoutTimeLabel } = await import(new URL('../src/lib/utils.ts', import.meta.url).href);
const { ok, eq, done } = createHarness('cleaningState');

/** An instant written the way people say it: Istanbul wall-clock time. */
const ist = (s) => Date.parse(`${s}:00+03:00`);
const istIso = (s) => new Date(ist(s)).toISOString();
/** Overnight checkout is stored as UTC midnight of the checkout date. */
const checkout = (date) => `${date}T00:00:00.000Z`;

const overnight = (unit, checkoutDate, extra = {}) => ({
  unit_id: unit,
  stay_end: checkout(checkoutDate),
  stay_type: 'OVERNIGHT',
  late_checkout_hours: 0,
  status: 'active',
  ...extra,
});
const dayuse = (unit, endIstanbul, extra = {}) => ({
  unit_id: unit,
  stay_end: istIso(endIstanbul),
  stay_type: 'DAYUSE',
  late_checkout_hours: 0,
  status: 'active',
  ...extra,
});
const mark = (status, atIstanbul) => ({ status, updated_at: istIso(atIstanbul) });

const B2 = id(2);
const B5 = id(5);
const D7 = id(7);
const NO4 = id(4);

// ── 1. When a stay ends ──────────────────────────────────────────────────────
{
  eq(stayEndsAt(overnight(B2, '2026-10-06')), ist('2026-10-06T11:00'), 'overnight: ends 11:00 Istanbul on the checkout date');
  eq(stayEndsAt(overnight(B2, '2026-10-06', { late_checkout_hours: 2 })), ist('2026-10-06T13:00'), 'overnight + 2 h Geç Çıkış: 13:00');
  eq(stayEndsAt(overnight(B2, '2026-10-06', { late_checkout_hours: 4 })), ist('2026-10-06T15:00'), 'overnight + 4 h Geç Çıkış: 15:00');
  eq(stayEndsAt(overnight(B2, '2026-10-06', { late_checkout_hours: null })), ist('2026-10-06T11:00'), 'overnight, no Geç Çıkış value: 11:00');
  eq(stayEndsAt(dayuse(B5, '2026-10-03T21:00')), ist('2026-10-03T21:00'), 'day-use: ends at its own end time');
  eq(stayEndsAt(dayuse(B5, '2026-10-03T21:00', { late_checkout_hours: 3 })), ist('2026-10-03T21:00'), 'day-use: Geç Çıkış does not apply');
  ok(Number.isNaN(stayEndsAt({ ...overnight(B2, '2026-10-06'), stay_end: 'nonsense' })), 'an unreadable end date is not a time');
  ok(Number.isNaN(stayEndsAt({ ...overnight(B2, '2026-10-06'), stay_end: null })), 'a missing end date is not a time');

  // The rule and the checkout time shown on the reservation must agree.
  for (let late = 0; late <= 4; late++) {
    const at = new Date(stayEndsAt(overnight(B2, '2026-10-06', { late_checkout_hours: late })));
    const istanbul = new Intl.DateTimeFormat('tr-TR', {
      timeZone: 'Europe/Istanbul',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(at);
    eq(istanbul, checkoutTimeLabel(late), `Geç Çıkış ${late}: same hour as the label on the reservation`);
  }
  // The status plays no part in when a stay ends.
  for (const status of ['pending', 'upcoming', 'active', 'completed', 'cancelled']) {
    eq(stayEndsAt(overnight(B2, '2026-10-06', { status })), ist('2026-10-06T11:00'), `end time does not depend on status (${status})`);
  }
}

// ── 2. The latest ended stay per unit ────────────────────────────────────────
{
  const now = ist('2026-10-06T11:00');
  const stays = [
    overnight(B2, '2026-10-06', { status: 'completed' }), // ends exactly now
    overnight(B2, '2026-09-27', { status: 'completed' }), // older
    overnight(B5, '2026-10-07'), // not ended yet
    overnight(D7, '2026-10-06', { status: 'cancelled' }), // never counts
    overnight(null, '2026-10-06', { status: 'completed' }), // its birim was deleted
    dayuse(NO4, '2026-10-06T10:30'),
    dayuse(NO4, '2026-10-06T12:00'), // not ended yet
  ];
  const latest = latestEndedStayPerUnit(stays, now);
  eq(latest.get(B2), ist('2026-10-06T11:00'), 'the newest ended stay wins; a stay ending exactly now has ended');
  eq(latest.has(B5), false, 'a stay whose end is still ahead does not count');
  eq(latest.has(D7), false, 'a cancelled stay never counts');
  eq(latest.get(NO4), ist('2026-10-06T10:30'), 'day-use: only the one that has ended');
  eq(latest.size, 2, 'a stay without a unit is skipped');
  eq(latestEndedStayPerUnit(stays, ist('2026-10-06T10:59')).get(B2), ist('2026-09-27T11:00'), 'one minute before checkout the stay has not ended');

  // Date, not status: every status except cancelled counts once its end passes.
  for (const status of ['pending', 'upcoming', 'active', 'completed']) {
    const m = latestEndedStayPerUnit([overnight(B2, '2026-10-06', { status })], now);
    eq(m.get(B2), ist('2026-10-06T11:00'), `an ended stay counts whatever its status (${status})`);
  }
  eq(latestEndedStayPerUnit([], now).size, 0, 'no stays: nothing');
  eq(
    latestEndedStayPerUnit([{ ...overnight(B2, '2026-10-06'), stay_end: 'nonsense' }], now).size,
    0,
    'a stay with an unreadable end date is skipped, not treated as ended',
  );
}

// ── 3. One unit: last cleaning mark versus last ended stay ───────────────────
{
  const ended = ist('2026-10-06T11:00');
  const state = (m, e) => cleaningState(m, e);

  let s = state(mark('CLEAN', '2026-10-04T13:31'), ended);
  eq(s.status, 'DIRTY', 'cleaned BEFORE the stay ended → Kirli');
  eq(s.stayEndedAt, new Date(ended).toISOString(), '…and it says when the stay ended');

  s = state(mark('CLEAN', '2026-10-06T12:30'), ended);
  eq(s.status, 'CLEAN', 'cleaned AFTER the stay ended → Temiz');
  eq(s.stayEndedAt, null, '…with no stay to blame');

  eq(state(mark('IN_PROGRESS', '2026-10-06T11:40'), ended).status, 'IN_PROGRESS', '"Temizleniyor" set after the stay ended is kept');
  eq(state(mark('IN_PROGRESS', '2026-10-06T10:00'), ended).status, 'DIRTY', '"Temizleniyor" from before the stay ended does not survive it');
  s = state(mark('DIRTY', '2026-10-06T11:02'), ended);
  eq(s.status, 'DIRTY', 'a Kirli mark after the end stays Kirli');
  eq(s.stayEndedAt, null, '…as a plain mark');

  eq(state(mark('CLEAN', '2026-10-06T11:00'), ended).status, 'CLEAN', 'a mark at the very end moment wins');

  s = state(undefined, ended);
  eq(s.status, 'DIRTY', 'no mark at all, a stay ended → Kirli');
  eq(s.stayEndedAt, new Date(ended).toISOString(), '…because of that stay');

  s = state(undefined, undefined);
  eq(s.status, DEFAULT_CLEANING_STATUS, 'no mark and no stay → the default');
  eq(DEFAULT_CLEANING_STATUS, 'DIRTY', 'the default is Kirli, as before');
  eq(s.stayEndedAt, null, '…with no stay to blame');

  eq(state(mark('CLEAN', '2026-10-06T09:00'), undefined).status, 'CLEAN', 'no ended stay → the mark decides');
  // Fail towards cleaning: a room cleaned twice costs less than one not cleaned.
  eq(state({ status: 'CLEAN', updated_at: 'nonsense' }, ended).status, 'DIRTY', 'a mark with an unreadable time cannot hide an ended stay');
}

// ── 4. The production cases, hour by hour ────────────────────────────────────
{
  const at = (stays, marks, now) => cleaningStateByUnit([B2, B5, D7, NO4], marks, stays, ist(now));

  // B5 — born "Tamamlandı" (after-midnight arrival), then extended to 6 Oct.
  // The old rule never marked it. Last mark: "Temiz" on 4 Oct 13:31.
  const b5 = [overnight(B5, '2026-10-06', { status: 'completed' })];
  const b5marks = new Map([[B5, mark('CLEAN', '2026-10-04T13:31')]]);
  eq(at(b5, b5marks, '2026-10-05T12:00').get(B5).status, 'CLEAN', 'B5: Temiz while the guest is staying');
  eq(at(b5, b5marks, '2026-10-06T10:59').get(B5).status, 'CLEAN', 'B5: still Temiz one minute before checkout');
  eq(at(b5, b5marks, '2026-10-06T11:00').get(B5).status, 'DIRTY', 'B5: Kirli at 11:00 on the checkout day — although it was "Tamamlandı" all along');
  eq(at(b5, b5marks, '2026-10-07T09:00').get(B5).status, 'DIRTY', 'B5: stays Kirli until someone cleans it');
  const b5cleaned = new Map([[B5, mark('CLEAN', '2026-10-06T12:30')]]);
  eq(at(b5, b5cleaned, '2026-10-07T09:00').get(B5).status, 'CLEAN', 'B5: Temiz once it is cleaned after checkout');

  // B2 — one night (28→29 Sep), completed by the job on the 29th at 11:02 (which
  // wrote a Kirli mark), then extended step by step to 6 Oct while "Tamamlandı".
  const b2short = [overnight(B2, '2026-09-29', { status: 'completed' })];
  const b2long = [overnight(B2, '2026-10-06', { status: 'completed' })];
  const cleanBefore = new Map([[B2, mark('CLEAN', '2026-09-28T03:22')]]);
  eq(at(b2short, cleanBefore, '2026-09-29T11:00').get(B2).status, 'DIRTY', 'B2: Kirli at its first checkout');
  // After the extension the stay has not ended any more, so it no longer makes
  // the unit Kirli on its own — the last mark decides again.
  eq(at(b2long, cleanBefore, '2026-10-03T12:00').get(B2).status, 'CLEAN', 'B2: once extended, the stay no longer counts as ended');
  eq(at(b2long, cleanBefore, '2026-10-06T10:59').get(B2).status, 'CLEAN', 'B2: Temiz until the real checkout');
  eq(at(b2long, cleanBefore, '2026-10-06T11:00').get(B2).status, 'DIRTY', 'B2: Kirli at the REAL checkout — the case the old rule missed');
  // If a cleaner tidied the room mid-stay, the real checkout still dirties it.
  const cleanedMidStay = new Map([[B2, mark('CLEAN', '2026-10-02T15:00')]]);
  eq(at(b2long, cleanedMidStay, '2026-10-06T11:00').get(B2).status, 'DIRTY', 'B2: a mid-stay cleaning does not cover the checkout');

  // D7 and No.4 — the two stays that were "Tamamlandı" with the guest inside on
  // the morning of 7 Oct (entered just after midnight, checkout the same day).
  const tonight = [
    overnight(D7, '2026-10-07', { status: 'completed' }),
    overnight(NO4, '2026-10-07', { status: 'completed' }),
  ];
  const cleanYesterday = new Map([
    [D7, mark('CLEAN', '2026-10-06T14:00')],
    [NO4, mark('CLEAN', '2026-10-06T15:00')],
  ]);
  let s = at(tonight, cleanYesterday, '2026-10-07T09:00');
  eq(s.get(D7).status, 'CLEAN', 'D7: Temiz in the morning, guest still in');
  eq(s.get(NO4).status, 'CLEAN', 'No.4: Temiz in the morning, guest still in');
  s = at(tonight, cleanYesterday, '2026-10-07T11:00');
  eq(s.get(D7).status, 'DIRTY', 'D7: Kirli at 11:00');
  eq(s.get(NO4).status, 'DIRTY', 'No.4: Kirli at 11:00');

  // A normal stay — completed by the job, which also writes its own Kirli mark
  // at 11:02. Both rules agree; nothing changes for the ordinary case.
  const normal = [overnight(B2, '2026-10-06', { status: 'completed' })];
  const jobMark = new Map([[B2, mark('DIRTY', '2026-10-06T11:02')]]);
  eq(at(normal, jobMark, '2026-10-06T11:05').get(B2).status, 'DIRTY', 'normal stay: Kirli, as before');
  const cleanedAfter = new Map([[B2, mark('CLEAN', '2026-10-06T13:00')]]);
  eq(at(normal, cleanedAfter, '2026-10-06T13:05').get(B2).status, 'CLEAN', 'normal stay: Temiz after cleaning, as before');

  // A guest who leaves early: staff set "Tamamlandı" by hand, the trigger writes
  // a Kirli mark at once. That still works — the mark is simply the latest thing.
  const early = [overnight(B2, '2026-10-08', { status: 'completed' })];
  const earlyMark = new Map([[B2, mark('DIRTY', '2026-10-06T09:10')]]);
  eq(at(early, earlyMark, '2026-10-06T09:15').get(B2).status, 'DIRTY', 'early checkout by hand: Kirli straight away, as before');

  // Late checkout moves the moment.
  const late = [overnight(B2, '2026-10-06', { late_checkout_hours: 3 })];
  eq(at(late, cleanBefore, '2026-10-06T13:59').get(B2).status, 'CLEAN', 'Geç Çıkış +3: not yet at 13:59');
  eq(at(late, cleanBefore, '2026-10-06T14:00').get(B2).status, 'DIRTY', 'Geç Çıkış +3: Kirli at 14:00');

  // Back-to-back: A leaves at 11:00, the room is cleaned, B arrives the same day.
  const turnover = [
    overnight(B2, '2026-10-06', { status: 'completed' }),
    overnight(B2, '2026-10-08', { status: 'active' }),
  ];
  const turnoverMarks = new Map([[B2, mark('CLEAN', '2026-10-06T12:15')]]);
  eq(at(turnover, turnoverMarks, '2026-10-06T16:00').get(B2).status, 'CLEAN', 'same-day turnover: Temiz for the next guest');
  eq(at(turnover, turnoverMarks, '2026-10-08T11:00').get(B2).status, 'DIRTY', 'same-day turnover: Kirli again when the next guest leaves');

  // A cancelled stay never dirties a room.
  const cancelled = [overnight(B2, '2026-10-06', { status: 'cancelled' })];
  eq(at(cancelled, cleanBefore, '2026-10-06T12:00').get(B2).status, 'CLEAN', 'a cancelled stay does not make the unit Kirli');

  // Every unit asked for gets an answer; units with nothing known get the default.
  const all = at([], new Map(), '2026-10-06T12:00');
  eq(all.size, 4, 'one state per unit asked for');
  eq([...all.values()].every((v) => v.status === 'DIRTY' && v.stayEndedAt === null), true, 'nothing known → default Kirli');
  // Stays and marks of other units do not leak in.
  const other = cleaningStateByUnit([B2], new Map([[B5, mark('CLEAN', '2026-10-06T12:00')]]), [overnight(B5, '2026-10-06')], ist('2026-10-06T12:00'));
  eq(other.size, 1, 'only the units asked for');
  eq(other.get(B2).status, 'DIRTY', 'another unit’s mark or stay does not affect this one');
}

// ── 5. completed_at: a stay is over when it was completed, if that is earlier ─
// Since migration 146 the database records when a stay was completed. Without
// it, a guest who left early dirtied the unit TWICE: once when staff set
// "Tamamlandı" (the database's own Kirli mark), and again at the booked
// checkout time — after the room had been cleaned. That second time is the bug.
ok(typeof stayEffectiveEnd === 'function', 'stayEffectiveEnd is exported');
{
  const at = (stays, marks, now) => cleaningStateByUnit([B2, B5, D7, NO4], marks, stays, ist(now));
  const effective = (stay) => (typeof stayEffectiveEnd === 'function' ? stayEffectiveEnd(stay) : 'MISSING');

  // Booked until 8 Oct. The guest leaves on the 6th; staff set "Tamamlandı" at
  // 09:10, the database writes a Kirli mark at that moment (061) and stamps it.
  const early = [overnight(B2, '2026-10-08', { status: 'completed', completed_at: istIso('2026-10-06T09:10') })];
  const dirtyMark = new Map([[B2, mark('DIRTY', '2026-10-06T09:10')]]);
  eq(at(early, dirtyMark, '2026-10-06T09:15').get(B2).status, 'DIRTY', 'early checkout: Kirli straight away, as before');

  const cleaned = new Map([[B2, mark('CLEAN', '2026-10-06T10:00')]]);
  eq(at(early, cleaned, '2026-10-06T10:05').get(B2).status, 'CLEAN', 'early checkout: Temiz once it is cleaned');
  eq(at(early, cleaned, '2026-10-08T10:59').get(B2).status, 'CLEAN', 'early checkout: still Temiz just before the booked checkout');
  eq(at(early, cleaned, '2026-10-08T11:00').get(B2).status, 'CLEAN', 'early checkout, cleaned → STILL Temiz at the original checkout time (it used to turn Kirli again)');
  eq(at(early, cleaned, '2026-10-09T09:00').get(B2).status, 'CLEAN', 'early checkout: and it stays Temiz afterwards');
  eq(effective(early[0]), ist('2026-10-06T09:10'), 'early checkout: the stay is over at the moment it was completed');
  // The job's own arithmetic is NOT changed by completed_at: the status rule
  // and the reservation's checkout label keep using the booked moment.
  eq(stayEndsAt(early[0]), ist('2026-10-08T11:00'), 'stayEndsAt() still answers the booked checkout');

  // Should the database's Kirli mark be missing, the stay itself dirties the
  // unit — at the moment it was completed, and the card says that moment.
  const cleanedBefore = new Map([[B2, mark('CLEAN', '2026-10-05T15:00')]]);
  let s = at(early, cleanedBefore, '2026-10-06T09:15').get(B2);
  eq(s.status, 'DIRTY', 'early checkout with no Kirli mark: the stay dirties the unit');
  eq(s.stayEndedAt, istIso('2026-10-06T09:10'), '…and names the moment it was completed, not the booked checkout');
  eq(at(early, cleanedBefore, '2026-10-06T09:09').get(B2).status, 'CLEAN', 'one minute before it was completed the stay has not ended');

  // Stays completed before 146, and stays INSERTED as "Tamamlandı", have no
  // completed_at: they keep the booked checkout, exactly as before.
  for (const none of [undefined, null, '', 'nonsense']) {
    const old = [overnight(B2, '2026-10-08', { status: 'completed', completed_at: none })];
    eq(at(old, cleaned, '2026-10-08T10:59').get(B2).status, 'CLEAN', `no readable completed_at (${String(none)}): Temiz until the booked checkout`);
    eq(at(old, cleaned, '2026-10-08T11:00').get(B2).status, 'DIRTY', `no readable completed_at (${String(none)}): Kirli at the booked checkout, as before`);
  }

  // The ordinary stay: the job completes it at 11:02, AFTER the 11:00 checkout.
  // The earlier of the two is the checkout, so nothing moves.
  const byJob = overnight(B2, '2026-10-06', { status: 'completed', completed_at: istIso('2026-10-06T11:02') });
  eq(effective(byJob), ist('2026-10-06T11:00'), 'completed by the job at 11:02: the stay ended at 11:00');
  eq(at([byJob], new Map([[B2, mark('CLEAN', '2026-10-06T11:01')]]), '2026-10-06T11:05').get(B2).status, 'CLEAN', 'a room cleaned at 11:01 is not dirtied again by the job running at 11:02');
  // Completed by hand a day late (someone forgot): the checkout still decides.
  eq(effective(overnight(B2, '2026-10-06', { status: 'completed', completed_at: istIso('2026-10-07T16:00') })), ist('2026-10-06T11:00'), 'completed long after the checkout: the checkout decides');
  // Geç Çıkış counts in the booked moment it is compared with.
  eq(effective(overnight(B2, '2026-10-06', { status: 'completed', late_checkout_hours: 3, completed_at: istIso('2026-10-06T12:30') })), ist('2026-10-06T12:30'), 'Geç Çıkış +3 (14:00), completed at 12:30: over at 12:30');
  eq(effective(overnight(B2, '2026-10-06', { status: 'completed', late_checkout_hours: 3, completed_at: istIso('2026-10-06T14:02') })), ist('2026-10-06T14:00'), 'Geç Çıkış +3, completed by the job at 14:02: over at 14:00');

  // completed_at means something only on a "Tamamlandı" stay. (The database
  // clears it on any other status; this is the same rule, held here too.)
  for (const status of ['pending', 'upcoming', 'active']) {
    eq(effective(overnight(B2, '2026-10-08', { status, completed_at: istIso('2026-10-06T09:10') })), ist('2026-10-08T11:00'), `completed_at is ignored on a ${status} stay`);
  }
  // A cancelled stay never counts, stamped or not.
  eq(latestEndedStayPerUnit([overnight(B2, '2026-10-08', { status: 'cancelled', completed_at: istIso('2026-10-06T09:10') })], ist('2026-10-09T09:00')).size, 0, 'a cancelled stay never dirties a unit, whatever completed_at says');
  // An unreadable end date is still skipped, as before.
  ok(Number.isNaN(effective({ ...early[0], stay_end: 'nonsense' })), 'an unreadable end date is not a time, even with a completed_at');

  // Reopened by the database (146): status back to Aktif, completed_at cleared,
  // checkout extended. The stay counts from its NEW checkout.
  const reopened = [overnight(B2, '2026-10-09', { status: 'active', completed_at: null })];
  eq(at(reopened, cleaned, '2026-10-08T11:00').get(B2).status, 'CLEAN', 'reopened and extended: not ended at the old checkout');
  eq(at(reopened, cleaned, '2026-10-09T11:00').get(B2).status, 'DIRTY', 'reopened and extended: Kirli at the new checkout');

  // Day-use, ended early by hand.
  const dayuseEarly = [dayuse(NO4, '2026-10-06T18:00', { status: 'completed', completed_at: istIso('2026-10-06T15:30') })];
  const no4cleaned = new Map([[NO4, mark('CLEAN', '2026-10-06T16:00')]]);
  eq(at(dayuseEarly, no4cleaned, '2026-10-06T18:00').get(NO4).status, 'CLEAN', 'day-use ended early and cleaned: Temiz at its booked end');

  // After an early checkout the NEXT guest still dirties the unit when they leave.
  const thenNext = [early[0], overnight(B2, '2026-10-10', { status: 'active', completed_at: null })];
  eq(at(thenNext, cleaned, '2026-10-09T12:00').get(B2).status, 'CLEAN', 'next guest staying: Temiz');
  eq(at(thenNext, cleaned, '2026-10-10T11:00').get(B2).status, 'DIRTY', 'next guest leaves: Kirli');
}

// ── 6. When the screen has to look again ─────────────────────────────────────
// The Temizlik screen computes the list at the server's time and re-reads at
// the next moment a stay ends. This is that moment.
ok(typeof nextStayEndAfter === 'function', 'nextStayEndAfter is exported');
{
  const next = (stays, now) => (typeof nextStayEndAfter === 'function' ? nextStayEndAfter(stays, ist(now)) : 'MISSING');
  const stays = [
    overnight(B2, '2026-10-06'), // 11:00
    overnight(B5, '2026-10-06', { late_checkout_hours: 2 }), // 13:00
    dayuse(NO4, '2026-10-06T10:30'), // 10:30
    overnight(D7, '2026-10-05', { status: 'completed' }), // yesterday — past
    dayuse(D7, '2026-10-06T09:30', { status: 'cancelled' }), // cancelled — never
    dayuse(null, '2026-10-06T09:45'), // its birim was deleted — never
    // booked until the 8th but completed this morning: already over, nothing left to wait for
    overnight(B5, '2026-10-08', { status: 'completed', completed_at: istIso('2026-10-06T08:00') }),
    { ...overnight(B2, '2026-10-06'), stay_end: 'nonsense' }, // unreadable — skipped
  ];

  eq(next([], '2026-10-06T09:00'), null, 'no stays → nothing to wait for');
  eq(next(stays, '2026-10-06T09:00'), ist('2026-10-06T10:30'), 'the earliest end still ahead (cancelled, unit-less, past and already-completed stays do not count)');
  eq(next(stays, '2026-10-06T10:29'), ist('2026-10-06T10:30'), 'one minute before');
  eq(next(stays, '2026-10-06T10:30'), ist('2026-10-06T11:00'), 'a stay ending exactly now HAS ended → the next one');
  eq(next(stays, '2026-10-06T11:00'), ist('2026-10-06T13:00'), 'Geç Çıkış hours count');
  eq(next(stays, '2026-10-06T13:00'), null, 'nothing left → null');

  // A stay INSERTED as "Tamamlandı" with its checkout ahead has no completed_at:
  // it will dirty its unit at that checkout, so it is waited for.
  eq(next([overnight(B2, '2026-10-07', { status: 'completed' })], '2026-10-06T09:00'), ist('2026-10-07T11:00'), 'born "Tamamlandı", checkout ahead → waited for');
  // Every other status is waited for alike — the end time decides, not the status.
  for (const status of ['pending', 'upcoming', 'active']) {
    eq(next([overnight(B2, '2026-10-07', { status })], '2026-10-06T09:00'), ist('2026-10-07T11:00'), `${status}: waited for`);
  }
}

// ── 7. A mark made on this screen against a refresh that started earlier ─────
// The screen re-reads the list by itself. A re-read that was sent BEFORE the
// cleaner tapped "Temiz" can arrive AFTER it, without that tap in it. Applied
// as it is, the unit would jump back to Kirli until the next re-read.
ok(typeof mergeLatestMarks === 'function', 'mergeLatestMarks is exported');
{
  const merge = (server, here) => (typeof mergeLatestMarks === 'function' ? mergeLatestMarks(server, here) : new Map());
  const server = new Map([
    [B2, mark('DIRTY', '2026-10-06T11:02')],
    [B5, mark('CLEAN', '2026-10-06T09:00')],
  ]);

  let m = merge(server, new Map());
  eq(m.size, 2, 'nothing marked here → the server list as it is');
  eq(m.get(B2).status, 'DIRTY', '…unchanged');

  // Tapped "Temiz" at 11:30; the snapshot in hand is older and does not know it.
  m = merge(server, new Map([[B2, mark('CLEAN', '2026-10-06T11:30')]]));
  eq(m.get(B2).status, 'CLEAN', 'a mark made here that is NEWER than the server\'s stays');
  eq(m.get(B5).status, 'CLEAN', 'other units are untouched');

  // The next snapshot contains that tap (same moment): the server's row is used.
  const caughtUp = new Map([[B2, { ...mark('CLEAN', '2026-10-06T11:30'), updated_by: 'server-row' }]]);
  m = merge(caughtUp, new Map([[B2, mark('CLEAN', '2026-10-06T11:30')]]));
  eq(m.get(B2).updated_by, 'server-row', 'once the server has the same mark, the server\'s row is the one shown');

  // Someone else marked the unit AFTER the tap made here: theirs is the latest.
  m = merge(new Map([[B2, mark('DIRTY', '2026-10-06T12:00')]]), new Map([[B2, mark('CLEAN', '2026-10-06T11:30')]]));
  eq(m.get(B2).status, 'DIRTY', 'a NEWER mark from the server wins over an older one made here');

  // A unit the server has no mark for at all.
  m = merge(new Map(), new Map([[D7, mark('CLEAN', '2026-10-06T11:30')]]));
  eq(m.get(D7).status, 'CLEAN', 'a mark made here on a unit the server list does not have yet is kept');

  // Unreadable times never make a mark "newer".
  m = merge(server, new Map([[B2, { status: 'CLEAN', updated_at: 'nonsense' }]]));
  eq(m.get(B2).status, 'DIRTY', 'a local mark with an unreadable time does not displace the server\'s');
  m = merge(new Map([[B2, { status: 'DIRTY', updated_at: 'nonsense' }]]), new Map([[B2, mark('CLEAN', '2026-10-06T11:30')]]));
  eq(m.get(B2).status, 'CLEAN', 'a server mark with an unreadable time yields to a readable one made here');

  // Neither input is changed.
  const here = new Map([[B2, mark('CLEAN', '2026-10-06T11:30')]]);
  merge(server, here);
  eq(server.get(B2).status, 'DIRTY', 'the server map is not modified');
  eq(here.size, 1, 'the local map is not modified');
}

done();
