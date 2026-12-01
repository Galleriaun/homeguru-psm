// Fixture for src/lib/reservationStatus.ts — imports the REAL module.
// Run: node tests/reservationStatus.check.mjs
//
// A stay must not be "Tamamlandı" while the guest is still in the room. A
// completed stay does not block another booking on the same unit (the
// double-booking rule ignores completed stays), is not charged by nightly
// auto-debit, and used to leave its unit unmarked for cleaning. Two rules
// (owner decision, 2026-10-07):
//
//   1. A NEW overnight stay whose checkout is today is "Aktif" until the
//      checkout hour (11:00 Istanbul) has passed. It used to be saved as
//      "Tamamlandı" from 00:00 — which caught every guest arriving after
//      midnight and entered with yesterday as the check-in date.
//   2. "Uzat" on a "Tamamlandı" stay sets it back to "Aktif" when the new
//      checkout is still ahead. "Uzat" used to move the date and leave the status.
//   3. The same for the two other ways a stay's end can move later: changing
//      the dates in Düzenle, and Geç Çıkış. One shared rule: a "Tamamlandı"
//      stay whose end is moved LATER, to a moment still ahead, is running again.
//
// Since migration 146 the DATABASE applies rules 2 and 3 (a screen decides
// from the row it loaded, and that row can be stale). What is left here:
//   - statusAfterEndMoved() is the PREVIEW the dialogs show — one function for
//     Uzat, Düzenle and Geç Çıkış (statusAfterStayShift, a special case of it,
//     is gone);
//   - statusForEditSave() decides what Düzenle sends: the status only when the
//     operator changed it, and never "Tamamlandı" together with a checkout
//     moved later that is still ahead.
import './support/alias.mjs';
import { createHarness } from './support/harness.mjs';

const statusModule = await import(new URL('../src/lib/reservationStatus.ts', import.meta.url).href);
const { defaultStatusForNewStay, statusAfterEndMoved, statusForEditSave } = statusModule;
const { ok, eq, done } = createHarness('reservationStatus');

/** An instant written the way people say it: Istanbul wall-clock time. */
const ist = (s) => new Date(`${s}:00+03:00`);
const checkout = (date) => `${date}T00:00:00.000Z`;

// ── 0. istanbulDateOf — the one "which Istanbul day is this instant" helper ───
// It was written five times (Takvim, the form, this module, …). The copy in
// this module and the Takvim's now come from src/lib/utils.ts.
{
  const { istanbulDateOf } = await import(new URL('../src/lib/utils.ts', import.meta.url).href);
  ok(typeof istanbulDateOf === 'function', 'istanbulDateOf is exported from utils');
  const d = (v) => (typeof istanbulDateOf === 'function' ? istanbulDateOf(v) : 'MISSING');

  // Istanbul is UTC+3 all year: the day turns at 21:00 UTC.
  eq(d('2026-10-06T20:59:59Z'), '2026-10-06', 'istanbulDateOf: 23:59:59 Istanbul is still that day');
  eq(d('2026-10-06T21:00:00Z'), '2026-10-07', 'istanbulDateOf: 00:00 Istanbul is the next day');
  eq(d('2026-10-07T00:20:00+03:00'), '2026-10-07', 'istanbulDateOf: an after-midnight arrival is on its own Istanbul day');
  eq(d('2026-10-06T21:20:00.000Z'), '2026-10-07', 'istanbulDateOf: the same instant written in UTC');
  // No DST: a winter and a summer instant shift by the same three hours.
  eq(d('2026-01-15T21:30:00Z'), '2026-01-16', 'istanbulDateOf: winter, +3 h');
  eq(d('2026-07-15T21:30:00Z'), '2026-07-16', 'istanbulDateOf: summer, +3 h (no DST)');
  // stay_end of an overnight stay is UTC midnight of the checkout date.
  eq(d('2026-10-08T00:00:00.000Z'), '2026-10-08', 'istanbulDateOf: a UTC-midnight checkout stays on its date');
  // Epoch milliseconds and Date objects give the same answer as the string.
  eq(d(Date.parse('2026-10-06T21:00:00Z')), '2026-10-07', 'istanbulDateOf: epoch milliseconds');
  eq(d(new Date('2026-10-06T20:59:59Z')), '2026-10-06', 'istanbulDateOf: a Date');
  // An instant that cannot be read throws, as every copy it replaces did —
  // callers that may hold a bad value check it first.
  for (const bad of ['nonsense', NaN]) {
    let threw = false;
    try {
      d(bad);
    } catch {
      threw = true;
    }
    ok(threw, `istanbulDateOf: an unreadable instant (${String(bad)}) throws rather than return a made-up day`);
  }
}

// ── 1. Default status of a new stay ──────────────────────────────────────────
{
  const at = (now, checkin, out, type = 'OVERNIGHT') => defaultStatusForNewStay(checkin, out, type, ist(now));

  // The two stays found in production on the morning of 7 Oct 2026: entered just
  // after midnight, check-in dated the day before, one night.
  eq(at('2026-10-07T00:20', '2026-10-06', '2026-10-07'), 'active', 'D7: entered 00:20, checkout today → Aktif (was Tamamlandı)');
  eq(at('2026-10-07T00:10', '2026-10-06', '2026-10-07'), 'active', 'No.4: entered 00:10, checkout today → Aktif (was Tamamlandı)');
  // B5, two days earlier.
  eq(at('2026-10-05T00:45', '2026-10-04', '2026-10-05'), 'active', 'B5: entered 00:45, checkout today → Aktif (was Tamamlandı)');

  // The boundary is the checkout hour, the same moment the job completes a stay.
  eq(at('2026-10-07T10:59', '2026-10-06', '2026-10-07'), 'active', 'checkout today, 10:59 → still Aktif');
  eq(at('2026-10-07T11:00', '2026-10-06', '2026-10-07'), 'completed', 'checkout today, 11:00 → Tamamlandı');
  eq(at('2026-10-07T15:30', '2026-10-06', '2026-10-07'), 'completed', 'checkout today, afternoon → Tamamlandı');
  eq(at('2026-10-07T23:59', '2026-10-06', '2026-10-07'), 'completed', 'checkout today, late evening → Tamamlandı');

  // Everything else is as before.
  eq(at('2026-10-07T00:20', '2026-10-05', '2026-10-06'), 'completed', 'checkout yesterday → Tamamlandı');
  eq(at('2026-10-07T09:00', '2026-10-07', '2026-10-08'), 'active', 'check-in today → Aktif');
  eq(at('2026-10-07T09:00', '2026-10-01', '2026-10-12'), 'active', 'mid-stay → Aktif');
  eq(at('2026-10-07T09:00', '2026-10-08', '2026-10-10'), 'upcoming', 'check-in tomorrow → Yakında');
  eq(at('2026-10-07T23:30', '2026-10-08', '2026-10-09'), 'upcoming', 'check-in tomorrow, late at night → Yakında');

  // "Today" is the Istanbul day: at 00:30 Istanbul it is still yesterday in UTC.
  const justAfterMidnight = new Date('2026-10-06T21:30:00Z'); // 7 Oct 00:30 Istanbul
  eq(defaultStatusForNewStay('2026-10-07', '2026-10-08', 'OVERNIGHT', justAfterMidnight), 'active', 'Istanbul date decides: check-in "today" at 00:30 Istanbul → Aktif');
  eq(defaultStatusForNewStay('2026-10-06', '2026-10-07', 'OVERNIGHT', justAfterMidnight), 'active', 'Istanbul date decides: checkout "today" at 00:30 Istanbul → Aktif');
  eq(defaultStatusForNewStay('2026-10-08', '2026-10-09', 'OVERNIGHT', justAfterMidnight), 'upcoming', 'Istanbul date decides: tomorrow is still tomorrow');

  // Day-use is untouched by this change.
  eq(at('2026-10-07T09:00', '2026-10-07', '2026-10-07', 'DAYUSE'), 'active', 'day-use today → Aktif');
  eq(at('2026-10-07T23:00', '2026-10-07', '2026-10-07', 'DAYUSE'), 'active', 'day-use today, evening → Aktif (the job completes it)');
  eq(at('2026-10-07T09:00', '2026-10-06', '2026-10-06', 'DAYUSE'), 'completed', 'day-use yesterday → Tamamlandı');
  eq(at('2026-10-07T09:00', '2026-10-08', '2026-10-08', 'DAYUSE'), 'upcoming', 'day-use tomorrow → Yakında');

  // ── Nothing else moved: compare with the OLD rule over a grid ─────────────
  // The old rule, verbatim, with "today" passed in.
  const oldRule = (checkin, out, type, today) => {
    if (type === 'DAYUSE') {
      if (checkin > today) return 'upcoming';
      if (checkin < today) return 'completed';
      return 'active';
    }
    if (checkin > today) return 'upcoming';
    if (out <= today) return 'completed';
    return 'active';
  };
  const days = ['2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-10'];
  const times = ['00:00', '00:20', '02:59', '03:00', '03:01', '10:59', '11:00', '11:01', '14:00', '20:59', '21:00', '23:59'];
  const today = '2026-10-07';
  let compared = 0;
  let differences = 0;
  let unexpected = 0;
  for (const type of ['OVERNIGHT', 'DAYUSE']) {
    for (const checkin of days) {
      for (const out of days) {
        if (type === 'OVERNIGHT' && out <= checkin) continue; // not a valid overnight stay
        if (type === 'DAYUSE' && out !== checkin) continue; // day-use is one day
        for (const time of times) {
          const now = ist(`${today}T${time}`);
          const was = oldRule(checkin, out, type, today);
          const is = defaultStatusForNewStay(checkin, out, type, now);
          compared++;
          if (was === is) continue;
          differences++;
          const intended =
            type === 'OVERNIGHT' && out === today && time < '11:00' && was === 'completed' && is === 'active';
          if (!intended) {
            unexpected++;
            console.log(`FAIL  unexpected difference: ${type} ${checkin}→${out} at ${time}: was ${was}, is ${is}`);
          }
        }
      }
    }
  }
  ok(compared > 300, `grid: ${compared} combinations compared with the old rule`);
  eq(unexpected, 0, 'grid: the ONLY differences are "overnight, checkout today, before 11:00 → Aktif"');
  ok(differences > 0, 'grid: the intended difference really occurs');
  // 3 valid check-in days before today × 6 times before 11:00.
  eq(differences, 3 * times.filter((t) => t < '11:00').length, 'grid: exactly the expected number of changed cells');

  // A malformed date is not this function's job — it answers as the old rule did.
  eq(defaultStatusForNewStay('2026-10-06', '', 'OVERNIGHT', ist('2026-10-07T09:00')), 'completed', 'empty checkout: same answer as before');
  eq(defaultStatusForNewStay('2026-10-06', 'nonsense', 'OVERNIGHT', ist('2026-10-07T09:00')), 'active', 'unreadable checkout: same answer as before');
}

// ── 2. Status after Uzat / Kısalt ────────────────────────────────────────────
{
  const stay = (extra = {}) => ({
    status: 'completed',
    stay_start: ist('2026-09-28T17:14').toISOString(),
    stay_type: 'OVERNIGHT',
    late_checkout_hours: 0,
    ...extra,
  });
  // Uzat / Kısalt move the checkout by `delta` days and preview the result with
  // statusAfterEndMoved(r, { ...r, stay_end: newEnd }, at) — exactly this call.
  const DAY = 86400000;
  const shift = (s, newCheckoutDate, delta, now) => {
    const newEnd = checkout(newCheckoutDate);
    const before = { ...s, stay_end: new Date(Date.parse(newEnd) - delta * DAY).toISOString() };
    return statusAfterEndMoved(before, { ...before, stay_end: newEnd }, ist(now).getTime());
  };
  eq(typeof statusModule.statusAfterStayShift, 'undefined', 'statusAfterStayShift is gone — one preview function, not two');

  // B2, replayed. One night (28→29 Sep), completed by the job on the 29th.
  // 30 Sep 18:41 — first Uzat, to the 30th: that checkout (11:00) has already
  // passed, so the stay is still over.
  eq(shift(stay(), '2026-09-30', +1, '2026-09-30T18:41'), null, 'B2 18:41: extended to a checkout already past → status left alone');
  // 30 Sep 18:42 — second Uzat, to 1 Oct: now the guest is staying on.
  eq(shift(stay(), '2026-10-01', +1, '2026-09-30T18:42'), 'active', 'B2 18:42: extended to tomorrow → Aktif');
  // From here on the stay is Aktif and Uzat has nothing to decide.
  eq(shift(stay({ status: 'active' }), '2026-10-02', +1, '2026-09-30T19:20'), null, 'B2 19:20: already Aktif → status left alone');

  // B5: saved as Tamamlandı at 00:45, extended at 12:29 the same day.
  const b5 = stay({ stay_start: ist('2026-10-04T00:45').toISOString() });
  eq(shift(b5, '2026-10-06', +1, '2026-10-05T12:29'), 'active', 'B5: extended to tomorrow → Aktif');

  // Only a Tamamlandı stay is ever touched.
  for (const status of ['active', 'upcoming', 'pending', 'cancelled']) {
    eq(shift(stay({ status }), '2026-10-01', +1, '2026-09-30T18:42'), null, `Uzat on a ${status} stay → status left alone`);
  }

  // Kısalt never changes the status — a guest checked out early by hand keeps
  // "Tamamlandı" while the record is shortened to the real date.
  eq(shift(stay(), '2026-10-01', -1, '2026-09-30T18:42'), null, 'Kısalt on a Tamamlandı stay → status left alone, even with the checkout ahead');
  eq(shift(stay({ status: 'active' }), '2026-10-01', -1, '2026-09-30T18:42'), null, 'Kısalt on an Aktif stay → status left alone');
  eq(shift(stay(), '2026-10-01', 0, '2026-09-30T18:42'), null, 'no change in nights → status left alone');

  // The boundary is the new checkout moment, Geç Çıkış included.
  eq(shift(stay(), '2026-10-01', +1, '2026-10-01T10:59'), 'active', 'new checkout today, 10:59 → Aktif');
  eq(shift(stay(), '2026-10-01', +1, '2026-10-01T11:00'), null, 'new checkout today, 11:00 → already over, left alone');
  eq(shift(stay({ late_checkout_hours: 3 }), '2026-10-01', +1, '2026-10-01T13:59'), 'active', 'Geç Çıkış +3: 13:59 → Aktif');
  eq(shift(stay({ late_checkout_hours: 3 }), '2026-10-01', +1, '2026-10-01T14:00'), null, 'Geç Çıkış +3: 14:00 → already over, left alone');
  eq(shift(stay({ late_checkout_hours: null }), '2026-10-01', +1, '2026-10-01T10:59'), 'active', 'no Geç Çıkış value → 11:00 applies');

  // Correcting an old record: every date is in the past, nothing is reopened.
  eq(shift(stay(), '2026-09-30', +1, '2026-10-07T09:00'), null, 'extending a stay that ended a week ago → stays Tamamlandı');

  // A Tamamlandı stay that has not started yet (set by hand): back to where the
  // form would have put it.
  const future = stay({ stay_start: ist('2026-10-09T14:00').toISOString() });
  eq(shift(future, '2026-10-12', +1, '2026-10-07T09:00'), 'upcoming', 'check-in on a later day → Yakında');
  const laterToday = stay({ stay_start: ist('2026-10-07T22:00').toISOString() });
  eq(shift(laterToday, '2026-10-09', +1, '2026-10-07T09:00'), 'active', 'check-in later today → Aktif, as the form would say');

  // Unreadable dates never reopen a stay.
  {
    const before = { ...stay(), stay_end: checkout('2026-09-29') };
    eq(statusAfterEndMoved(before, { ...before, stay_end: 'nonsense' }, ist('2026-09-30T18:42').getTime()), null, 'unreadable new checkout → status left alone');
  }
  eq(shift(stay({ stay_start: 'nonsense' }), '2026-10-01', +1, '2026-09-30T18:42'), null, 'unreadable check-in → status left alone');
}

// ── 3. The shared rule: a completed stay whose end moves later ───────────────
ok(typeof statusAfterEndMoved === 'function', 'statusAfterEndMoved is exported');
const moved = (before, after, now) =>
  typeof statusAfterEndMoved === 'function' ? statusAfterEndMoved(before, after, ist(now).getTime()) : 'MISSING';

{
  // ---- Düzenle: the dates of a stay are changed in the edit form ----
  // A one-night stay 28→29 Sep, completed by the job on the 29th at 11:02.
  const before = {
    status: 'completed',
    stay_start: ist('2026-09-28T17:14').toISOString(),
    stay_end: checkout('2026-09-29'),
    stay_type: 'OVERNIGHT',
    late_checkout_hours: 0,
  };
  const withEnd = (date, extra = {}) => ({ ...before, stay_end: checkout(date), ...extra });

  eq(moved(before, withEnd('2026-09-30'), '2026-09-29T14:00'), 'active', 'Düzenle: Gece 1 → 2 at 14:00, guest staying on → Aktif');
  eq(moved(before, withEnd('2026-10-06'), '2026-09-29T14:00'), 'active', 'Düzenle: extended by a week → Aktif');

  // Nothing about the end changed: the status is NOT touched, even when the
  // end is still ahead. This is the guest checked out early by hand whose
  // note or tutar is edited afterwards.
  const earlyOut = withEnd('2026-10-03'); // completed by hand on the 29th, record says the 3rd
  eq(moved(earlyOut, { ...earlyOut }, '2026-09-29T14:00'), null, 'Düzenle: dates untouched (only the note / tutar edited) → status left alone');
  eq(
    moved(earlyOut, { ...earlyOut, stay_start: ist('2026-09-28T19:00').toISOString() }, '2026-09-29T14:00'),
    null,
    'Düzenle: only the check-in changed → status left alone',
  );
  // Moved earlier: never reopens.
  eq(moved(earlyOut, withEnd('2026-10-02'), '2026-09-29T14:00'), null, 'Düzenle: checkout moved EARLIER, still ahead → status left alone');
  eq(moved(earlyOut, withEnd('2026-09-29'), '2026-09-29T14:00'), null, 'Düzenle: checkout moved earlier, into the past → status left alone');
  // Moved later, but still in the past: correcting an old record.
  eq(moved(before, withEnd('2026-09-30'), '2026-10-07T09:00'), null, 'Düzenle: old stay extended to a date already past → stays Tamamlandı');
  // The boundary is the new checkout moment.
  eq(moved(before, withEnd('2026-09-30'), '2026-09-30T10:59'), 'active', 'Düzenle: new checkout today, 10:59 → Aktif');
  eq(moved(before, withEnd('2026-09-30'), '2026-09-30T11:00'), null, 'Düzenle: new checkout today, 11:00 → already over');

  // Only a Tamamlandı stay is ever touched.
  for (const status of ['active', 'upcoming', 'pending', 'cancelled']) {
    eq(moved({ ...before, status }, withEnd('2026-09-30'), '2026-09-29T14:00'), null, `Düzenle on a ${status} stay → status left alone`);
  }

  // A stay that has not started yet goes back to Yakında, as the form would say.
  const future = { ...before, stay_start: ist('2026-10-09T14:00').toISOString(), stay_end: checkout('2026-10-10') };
  eq(moved(future, { ...future, stay_end: checkout('2026-10-12') }, '2026-10-07T09:00'), 'upcoming', 'Düzenle: check-in on a later day → Yakında');
  // The check-in the edit SAVES is what counts.
  eq(
    moved(before, withEnd('2026-10-12', { stay_start: ist('2026-10-09T14:00').toISOString() }), '2026-10-07T09:00'),
    'upcoming',
    'Düzenle: check-in moved to a later day in the same edit → Yakında',
  );

  // Day-use: the end is its own end time.
  const dayuse = {
    status: 'completed',
    stay_start: ist('2026-10-07T14:00').toISOString(),
    stay_end: ist('2026-10-07T17:00').toISOString(),
    stay_type: 'DAYUSE',
    late_checkout_hours: 0,
  };
  eq(moved(dayuse, { ...dayuse, stay_end: ist('2026-10-07T19:00').toISOString() }, '2026-10-07T17:30'), 'active', 'Düzenle: day-use end 17:00 → 19:00 at 17:30 → Aktif');
  eq(moved(dayuse, { ...dayuse, stay_end: ist('2026-10-07T17:20').toISOString() }, '2026-10-07T17:30'), null, 'Düzenle: day-use end moved to a time already past → left alone');
  eq(moved(dayuse, { ...dayuse }, '2026-10-07T16:00'), null, 'Düzenle: day-use untouched → left alone');

  // Unreadable dates never reopen a stay.
  eq(moved(before, withEnd('2026-09-30', { stay_end: 'nonsense' }), '2026-09-29T14:00'), null, 'unreadable new end → left alone');
  eq(moved({ ...before, stay_end: 'nonsense' }, withEnd('2026-09-30'), '2026-09-29T14:00'), null, 'unreadable old end → left alone');
  eq(moved(before, withEnd('2026-09-30', { stay_start: 'nonsense' }), '2026-09-29T14:00'), null, 'unreadable check-in → left alone');
}

{
  // ---- Geç Çıkış: the hours past 11:00 are changed ----
  // Checkout day is 6 Oct. The job completed the stay at 11:02.
  const stay = {
    status: 'completed',
    stay_start: ist('2026-10-04T15:00').toISOString(),
    stay_end: checkout('2026-10-06'),
    stay_type: 'OVERNIGHT',
    late_checkout_hours: 0,
  };
  const late = (hours) => ({ ...stay, late_checkout_hours: hours });

  eq(moved(stay, late(2), '2026-10-06T11:10'), 'active', 'Geç Çıkış: +2 h set at 11:10 (checkout now 13:00) → Aktif');
  eq(moved(stay, late(4), '2026-10-06T11:10'), 'active', 'Geç Çıkış: +4 h set at 11:10 → Aktif');
  eq(moved(stay, late(1), '2026-10-06T11:59'), 'active', 'Geç Çıkış: +1 h set at 11:59 → Aktif');
  eq(moved(stay, late(1), '2026-10-06T12:00'), null, 'Geç Çıkış: +1 h set at 12:00 (already 12:00) → left alone');
  eq(moved(stay, late(2), '2026-10-06T13:30'), null, 'Geç Çıkış: +2 h set at 13:30 (13:00 has passed) → left alone');
  eq(moved(stay, late(0), '2026-10-06T10:00'), null, 'Geç Çıkış: same value → left alone');
  eq(moved(late(3), late(1), '2026-10-06T11:10'), null, 'Geç Çıkış: hours REDUCED → left alone');
  eq(moved(late(1), late(3), '2026-10-06T12:30'), 'active', 'Geç Çıkış: +1 → +3 at 12:30 (checkout now 14:00) → Aktif');
  eq(moved({ ...stay, late_checkout_hours: null }, late(2), '2026-10-06T11:10'), 'active', 'Geç Çıkış: no previous value counts as 0');
  // The normal case — set before the job has completed the stay — is not this
  // rule's business at all.
  eq(moved({ ...stay, status: 'active' }, { ...late(2), status: 'active' }, '2026-10-06T09:00'), null, 'Geç Çıkış on an Aktif stay → status left alone');
  // An old stay.
  eq(moved(stay, late(4), '2026-10-09T09:00'), null, 'Geç Çıkış on a stay that ended days ago → left alone');
}

// ── 4. Düzenle: what the edit form sends ─────────────────────────────────────
// The form used to send its Durum field on every save. A form opened before
// the job completed the stay would then write "Aktif" back over "Tamamlandı"
// while the operator only changed a note. Now the status travels only when the
// operator changed it; when it does not, the database decides (146).
ok(typeof statusForEditSave === 'function', 'statusForEditSave is exported');
{
  const decide = (loaded, form, now) =>
    typeof statusForEditSave === 'function' ? statusForEditSave(loaded, form, ist(now).getTime()) : { ok: 'MISSING' };

  // A one-night stay 28→29 Sep.
  const base = {
    stay_start: ist('2026-09-28T17:14').toISOString(),
    stay_end: checkout('2026-09-29'),
    stay_type: 'OVERNIGHT',
    late_checkout_hours: 0,
  };
  const loaded = (status, extra = {}) => ({ ...base, status, ...extra });
  const form = (status, extra = {}) => ({ ...base, status, ...extra });
  const sends = (d) => (d.ok === true ? (d.status === undefined ? '(not sent)' : d.status) : d.ok === false ? 'REFUSED' : 'MISSING');

  // Nothing about the status was changed → it is not sent, whatever it is.
  for (const status of ['active', 'upcoming', 'pending', 'completed', 'cancelled']) {
    eq(sends(decide(loaded(status), form(status), '2026-09-29T09:00')), '(not sent)', `Düzenle: Durum untouched (${status}) → status is not sent`);
  }
  // The stale form: loaded as Aktif, only the note edited. Sending nothing is
  // what keeps a "Tamamlandı" written by the job from being overwritten.
  eq(sends(decide(loaded('active'), form('active'), '2026-09-29T14:00')), '(not sent)', 'Düzenle: stale form, note edited → "Aktif" is NOT written back over the database');

  // The operator changed the status → it is sent.
  eq(sends(decide(loaded('active'), form('completed'), '2026-09-29T09:00')), 'completed', 'Düzenle: Aktif → Tamamlandı by hand (early checkout) → sent');
  eq(sends(decide(loaded('completed'), form('active'), '2026-09-29T14:00')), 'active', 'Düzenle: Tamamlandı → Aktif by hand → sent');
  eq(sends(decide(loaded('upcoming'), form('cancelled'), '2026-09-27T09:00')), 'cancelled', 'Düzenle: → İptal → sent (the database decides who may)');
  eq(sends(decide(loaded('pending'), form('upcoming'), '2026-09-27T09:00')), 'upcoming', 'Düzenle: Beklemede → Yakında → sent');

  // A completed stay extended in the form: the Durum field shows the preview
  // ("Aktif"), which differs from what was loaded → sent as shown.
  eq(
    sends(decide(loaded('completed'), form('active', { stay_end: checkout('2026-09-30') }), '2026-09-29T14:00')),
    'active',
    'Düzenle: Tamamlandı stay extended, Durum shows the preview Aktif → sent as shown',
  );

  // REFUSED: "Tamamlandı" together with a checkout moved later that is still ahead.
  const refused = decide(loaded('completed'), form('completed', { stay_end: checkout('2026-09-30') }), '2026-09-29T14:00');
  eq(sends(refused), 'REFUSED', 'Düzenle: checkout moved later and still ahead + "Tamamlandı" → refused');
  ok(refused.ok === false && /Tamamlandı/.test(refused.message) && /Aktif/.test(refused.message), 'Düzenle: the refusal says what to do (names Tamamlandı and Aktif)');
  // …whatever the form had loaded. A stale form that loaded "Aktif" is refused
  // the same way: the database would reopen that stay against the operator's word.
  eq(
    sends(decide(loaded('active'), form('completed', { stay_end: checkout('2026-09-30') }), '2026-09-29T14:00')),
    'REFUSED',
    'Düzenle: the same combination from a form that loaded Aktif → refused too',
  );
  eq(
    sends(decide(loaded('upcoming'), form('completed', { stay_end: checkout('2026-10-02') }), '2026-09-27T09:00')),
    'REFUSED',
    'Düzenle: extend and complete a future stay in one save → refused',
  );
  // The boundary is the new checkout moment, as everywhere else.
  eq(sends(decide(loaded('completed'), form('completed', { stay_end: checkout('2026-09-30') }), '2026-09-30T10:59')), 'REFUSED', 'Düzenle: new checkout today, 10:59 → still ahead → refused');
  eq(sends(decide(loaded('completed'), form('completed', { stay_end: checkout('2026-09-30') }), '2026-09-30T11:00')), '(not sent)', 'Düzenle: new checkout today, 11:00 → already over → allowed');

  // NOT refused — every case the owner wanted left alone.
  eq(sends(decide(loaded('completed'), form('completed', { stay_end: checkout('2026-09-30') }), '2026-10-07T09:00')), '(not sent)', 'Düzenle: old record extended to a date already past, still Tamamlandı → allowed');
  const earlyOut = { stay_end: checkout('2026-10-03') }; // completed by hand on the 29th, the record says the 3rd
  eq(sends(decide(loaded('completed', earlyOut), form('completed', earlyOut), '2026-09-29T14:00')), '(not sent)', 'Düzenle: early checkout, dates untouched (note / tutar edited) → allowed');
  eq(sends(decide(loaded('completed', earlyOut), form('completed', { stay_end: checkout('2026-10-02') }), '2026-09-29T14:00')), '(not sent)', 'Düzenle: early checkout, record shortened (end moved EARLIER, still ahead) → allowed');
  eq(sends(decide(loaded('active', earlyOut), form('completed', earlyOut), '2026-09-29T14:00')), 'completed', 'Düzenle: guest left early, operator sets Tamamlandı without moving the dates → sent');
  eq(sends(decide(loaded('active'), form('completed', { stay_start: ist('2026-09-28T19:00').toISOString() }), '2026-09-29T09:00')), 'completed', 'Düzenle: only the check-in time changed + Tamamlandı → sent');

  // Day-use: the end is its own end time.
  const dayuse = {
    stay_start: ist('2026-10-07T14:00').toISOString(),
    stay_end: ist('2026-10-07T17:00').toISOString(),
    stay_type: 'DAYUSE',
    late_checkout_hours: 0,
  };
  eq(
    sends(decide({ ...dayuse, status: 'completed' }, { ...dayuse, status: 'completed', stay_end: ist('2026-10-07T19:00').toISOString() }, '2026-10-07T17:30')),
    'REFUSED',
    'Düzenle: day-use end 17:00 → 19:00 at 17:30 + Tamamlandı → refused',
  );
  eq(
    sends(decide({ ...dayuse, status: 'completed' }, { ...dayuse, status: 'completed' }, '2026-10-07T16:00')),
    '(not sent)',
    'Düzenle: day-use untouched → allowed',
  );

  // Dates that cannot be read are the form's own validation to refuse, not this
  // function's: it never blocks a save on a guess.
  eq(sends(decide(loaded('completed'), form('completed', { stay_end: 'nonsense' }), '2026-09-29T14:00')), '(not sent)', 'Düzenle: unreadable new end → not refused here');
  eq(sends(decide(loaded('completed', { stay_end: 'nonsense' }), form('completed', { stay_end: checkout('2026-09-30') }), '2026-09-29T14:00')), '(not sent)', 'Düzenle: unreadable old end → not refused here');
}

done();
