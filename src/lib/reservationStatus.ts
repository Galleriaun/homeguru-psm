import type { ReservationStatus, StayType } from '@/types/database';
import { stayEndsAt } from '@/lib/cleaningState';
import { istanbulDateOf } from '@/lib/utils';

/**
 * When a reservation may be "Tamamlandı".
 *
 * A stay must not be completed while the guest is still in the room. A completed
 * stay does not block another booking on the same unit (the EXCLUDE constraint
 * skips completed stays — migration 066), is not charged by nightly auto-debit
 * (088 charges only 'active' stays), and never got its unit marked for cleaning.
 * Production had such stays, two ways (owner decision, 2026-10-07):
 *
 *   1. A new stay whose checkout is today was saved as "Tamamlandı" from 00:00.
 *      defaultStatusForNewStay() closes that, in the form.
 *   2. A "Tamamlandı" stay whose end was moved later ("Uzat", Düzenle, Geç
 *      Çıkış) stayed "Tamamlandı". Since migration 146 the DATABASE closes
 *      that: a trigger sets such a stay running again whatever the screen
 *      sent. A screen decides from the row it loaded, and that row can be
 *      stale — the rule protects double booking and auto-debit, so it cannot
 *      live in a screen.
 *
 * What is left here for rule 2 is the screen's side of it:
 *   - statusAfterEndMoved() — the PREVIEW the Uzat, Düzenle and Geç Çıkış
 *     dialogs show. It mirrors the trigger; it does not decide anything.
 *   - statusForEditSave() — what Düzenle may send.
 *
 * Everything uses stayEndsAt(), i.e. the very moment the auto-complete job
 * (075) flips a stay — the same arithmetic the trigger uses — so the form, the
 * previews, the trigger and the job can never disagree about whether a stay is
 * over.
 */

/**
 * Default status for a NEW reservation, from its dates: a future stay is
 * 'upcoming', one in progress 'active', one that is over 'completed'.
 * (A daily cron later promotes 'upcoming' → 'active' on the check-in day.)
 *
 * An overnight stay is over at its checkout HOUR (11:00 Istanbul on the
 * checkout date), not at the first minute of that date. The old rule said
 * "checkout <= today → completed", which saved a stay as completed for the whole
 * of its checkout day — including the guest who arrives after midnight and is
 * entered with yesterday as the check-in date and one night. That stay was
 * "Tamamlandı" from the minute it was created, with the guest in the room.
 *
 * Day-use stays are single-day, so checkout-date equals checkin-date: an
 * overnight-style rule would wrongly mark a day-use booking on today as already
 * finished. They are active for their single day; the job completes them at
 * their end time.
 *
 * `checkinStr` / `checkoutStr` are "YYYY-MM-DD" as the form holds them.
 */
export function defaultStatusForNewStay(
  checkinStr: string,
  checkoutStr: string,
  stayType: StayType,
  now: Date,
): ReservationStatus {
  const today = istanbulDateOf(now);
  if (stayType === 'DAYUSE') {
    if (checkinStr > today) return 'upcoming';
    if (checkinStr < today) return 'completed';
    return 'active';
  }
  if (checkinStr > today) return 'upcoming';

  // Same stay_end the form will save: UTC midnight of the checkout date. A new
  // reservation has no Geç Çıkış yet (it is set later, on the reservation).
  const endsAt = stayEndsAt({
    stay_end: `${checkoutStr}T00:00:00Z`,
    stay_type: 'OVERNIGHT',
    late_checkout_hours: 0,
  });
  // A date that cannot be read is the form's validation to refuse, not this
  // function's to interpret: answer exactly as the old date-only rule did.
  if (Number.isNaN(endsAt)) return checkoutStr <= today ? 'completed' : 'active';
  return endsAt <= now.getTime() ? 'completed' : 'active';
}

/**
 * The status of a stay that is running (or about to): 'upcoming' when its
 * check-in falls on a later Istanbul day, else 'active' — the same split
 * defaultStatusForNewStay makes. Null when the check-in cannot be read.
 */
function runningStatus(stayStart: string, now: number): ReservationStatus | null {
  const startsAt = Date.parse(stayStart);
  if (Number.isNaN(startsAt)) return null;
  return istanbulDateOf(startsAt) > istanbulDateOf(now) ? 'upcoming' : 'active';
}

/**
 * The one rule for every way a stay's end can move — "Uzat" / "Kısalt",
 * changing the dates in Düzenle, and Geç Çıkış: a 'completed' stay whose end is
 * moved LATER, to a moment still ahead, is running again. Returns the status it
 * will take, or null when the status is left alone.
 *
 * This is the PREVIEW a dialog shows before saving. The database applies the
 * same rule itself (trigger reservations_status_bookkeeping, migration 146) to
 * the row as it really is, so a screen holding a stale row cannot get it wrong.
 * Uzat and Geç Çıkış therefore send no status at all.
 *
 * `before` is the stay as it was, `after` as the change will save it; the end
 * moment of each comes from stayEndsAt(), so stay_end, the stay type and the
 * Geç Çıkış hours all count. For Uzat / Kısalt that is
 * statusAfterEndMoved(r, { ...r, stay_end: newEnd }, at).
 *
 * "Moved later" is the heart of it. A completed stay whose end is merely still
 * ahead is NOT reopened: that is the guest checked out early by hand, and
 * editing its note or tutar — or re-saving it untouched — must leave it
 * "Tamamlandı". Only an actual extension says the guest is staying on.
 *
 * Also left alone: any other status (nothing here revives a cancelled or a
 * pending stay); an end moved earlier (Kısalt — a guest checked out early by
 * hand keeps "Tamamlandı" while the record is shortened to the real date); an
 * extension to a moment already past (correcting an old record); unreadable
 * dates.
 *
 * A reopened stay counts for double-booking again, so the database may refuse
 * the change when the unit has been booked by someone else in the meantime.
 * That refusal is the point.
 */
export function statusAfterEndMoved(
  before: {
    status: ReservationStatus;
    stay_end: string;
    stay_type: StayType;
    late_checkout_hours: number | null;
  },
  after: {
    stay_start: string;
    stay_end: string;
    stay_type: StayType;
    late_checkout_hours: number | null;
  },
  now: number,
): ReservationStatus | null {
  if (before.status !== 'completed') return null;

  const endedAt = stayEndsAt(before);
  const endsAt = stayEndsAt(after);
  if (Number.isNaN(endedAt) || Number.isNaN(endsAt)) return null;
  if (endsAt <= endedAt) return null; // not an extension
  if (endsAt <= now) return null; // extended, but still over

  return runningStatus(after.stay_start, now);
}

/** What statusForEditSave() answers. */
export type EditStatusDecision =
  | {
      ok: true;
      /** The status to put in the UPDATE — undefined means: send none. */
      status: ReservationStatus | undefined;
    }
  | { ok: false; message: string };

/**
 * What the edit form (Düzenle) may send as the stay's status.
 *
 * `loaded` is the stay as the form loaded it, `form` as the form will save it.
 *
 * 1. The status is sent ONLY when the operator changed it. The form used to
 *    send its Durum field on every save; a form opened before the job completed
 *    the stay then wrote "Aktif" back over "Tamamlandı" while the operator had
 *    only edited a note. When nothing is sent the database keeps what it has —
 *    and reopens the stay itself when the end was moved later (146).
 *
 * 2. "Tamamlandı" together with a checkout moved LATER that is still ahead is
 *    refused, with a sentence that says what to do. The two contradict each
 *    other: the guest is staying on, or the stay is over. The database would
 *    settle it by reopening the stay — against what the operator just chose —
 *    so the form says so before saving instead. This is decided from the
 *    form's own values, whatever status it loaded, so a stale form is covered.
 *
 * Not refused, on purpose: "Tamamlandı" with the dates untouched or the end
 * moved EARLIER (the guest who left early), and an old record extended to a
 * date already past. Unreadable dates are the form's validation to refuse, not
 * this function's — it never blocks a save on a guess.
 */
export function statusForEditSave(
  loaded: {
    status: ReservationStatus;
    stay_end: string;
    stay_type: StayType;
    late_checkout_hours: number | null;
  },
  form: {
    status: ReservationStatus;
    stay_end: string;
    stay_type: StayType;
    late_checkout_hours: number | null;
  },
  now: number,
): EditStatusDecision {
  if (form.status === 'completed') {
    const endedAt = stayEndsAt(loaded);
    const endsAt = stayEndsAt(form);
    if (!Number.isNaN(endedAt) && !Number.isNaN(endsAt) && endsAt > endedAt && endsAt > now) {
      return {
        ok: false,
        message:
          'Çıkış ileri alındı ve konaklama henüz bitmedi; bu yüzden durum "Tamamlandı" olarak kaydedilemez. ' +
          'Durumu "Aktif" bırakıp kaydedin; misafir çıktığında "Tamamlandı" yapın.',
      };
    }
  }
  return { ok: true, status: form.status === loaded.status ? undefined : form.status };
}
