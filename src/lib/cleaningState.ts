import type { HousekeepingStatus, ReservationStatus, StayType } from '@/types/database';

/**
 * The cleaning state of a unit, DERIVED from two things:
 *   - the unit's last cleaning mark (a housekeeping_tasks row), and
 *   - the moment the last stay on it ENDED.
 *
 * A unit is "Kirli" when a stay on it has ended after its last cleaning mark.
 * The stay's END TIME decides — not its status (owner rule, 2026-10-07).
 *
 * Why not the status: the database writes a "Kirli" mark when a stay CHANGES to
 * "Tamamlandı" (migration 061). A stay that already is "Tamamlandı" while the
 * guest is still in the room never changes again, so it never produced a mark.
 * That happened in production two ways — a stay entered after midnight with
 * yesterday as its check-in date (checkout = today, so the form saves it as
 * "Tamamlandı" at once), and a stay completed by the job and then extended with
 * "Uzat", which moves the checkout but not the status. End times have neither
 * problem, and they follow an extension by themselves.
 *
 * The marks the database still writes (061) are simply marks like any other:
 * the latest one counts, unless a stay has ended since. So nothing changes for
 * the ordinary stay, and a guest checked out early by hand still turns the unit
 * "Kirli" on the spot.
 *
 * "Ended" is the stay's booked checkout — or, for a stay that was completed
 * EARLIER than that, the moment it was completed (reservations.completed_at,
 * migration 146). Without that second half a guest who left early dirtied the
 * unit twice: when staff set "Tamamlandı", and again at the booked checkout,
 * after the room had been cleaned. See stayEffectiveEnd().
 *
 * `now` is the SERVER's clock: the marks carry server time, so judging "ended"
 * by the device's clock made a fast phone show Kirli early and a "Temiz" tapped
 * in that gap not stick. cleaning_snapshot() (146) delivers the clock together
 * with the marks and the stays.
 *
 * Derived, never stored — like the payment status. tests/cleaningState.check.mjs
 * replays the production cases hour by hour.
 */

/** Default for a unit nobody has marked and nobody has stayed in. */
export const DEFAULT_CLEANING_STATUS: HousekeepingStatus = 'DIRTY';

/** The part of a unit's latest housekeeping_tasks row this rule reads. */
export interface CleaningMark {
  status: HousekeepingStatus;
  updated_at: string;
}

/** The part of a reservation that decides when its unit needs cleaning. */
export interface StayForCleaning {
  unit_id: string | null;
  stay_end: string | null;
  stay_type: StayType;
  late_checkout_hours: number | null;
  status: ReservationStatus;
  /**
   * When the stay was completed (146) — null unless it is "Tamamlandı", and
   * null for stays completed before 146 or inserted as completed. Those keep
   * the booked checkout.
   */
  completed_at: string | null;
}

export interface CleaningState {
  status: HousekeepingStatus;
  /** Set when the unit is Kirli because a stay ended after its last mark: when that stay ended (ISO). */
  stayEndedAt: string | null;
}

const HOUR_MS = 3600_000;

/**
 * An overnight stay's stay_end is UTC midnight of the checkout date. Checkout
 * is 11:00 Istanbul (UTC+3, no DST) = 08:00 UTC, plus the Geç Çıkış hours.
 * This is the same arithmetic as the auto-complete job (migration 075):
 *   stay_end + interval '8 hours' + late_checkout_hours * interval '1 hour'
 * The two must stay in step — the test compares it with checkoutTimeLabel().
 */
const CHECKOUT_OFFSET_HOURS = 8;

/**
 * The moment (epoch ms) the guest is due out. Day-use: its own end time.
 * NaN when the end date cannot be read.
 *
 * This is the BOOKED checkout — what the job, the status rule and the label on
 * the reservation use. completed_at plays no part in it; for cleaning, use
 * stayEffectiveEnd().
 */
export function stayEndsAt(stay: Pick<StayForCleaning, 'stay_end' | 'stay_type' | 'late_checkout_hours'>): number {
  const end = stay.stay_end ? Date.parse(stay.stay_end) : NaN;
  if (Number.isNaN(end)) return NaN;
  if (stay.stay_type === 'DAYUSE') return end;
  return end + (CHECKOUT_OFFSET_HOURS + (stay.late_checkout_hours ?? 0)) * HOUR_MS;
}

/**
 * The moment (epoch ms) a stay is over as far as cleaning is concerned: its
 * booked checkout, or — for a "Tamamlandı" stay — the moment it was completed,
 * when that is earlier. NaN when the end date cannot be read.
 *
 *   - Completed by the job at 11:02 → the 11:00 checkout is earlier: nothing
 *     moves for the ordinary stay.
 *   - Completed by hand two days early → over at that moment. The unit is
 *     cleaned, and the booked checkout two days later no longer dirties it.
 *
 * completed_at counts only on a completed stay and only when it can be read;
 * otherwise the booked checkout stands, exactly as before 146.
 */
export function stayEffectiveEnd(
  stay: Pick<StayForCleaning, 'stay_end' | 'stay_type' | 'late_checkout_hours' | 'status' | 'completed_at'>,
): number {
  const booked = stayEndsAt(stay);
  if (Number.isNaN(booked) || stay.status !== 'completed' || !stay.completed_at) return booked;
  const completedAt = Date.parse(stay.completed_at);
  return Number.isNaN(completedAt) ? booked : Math.min(booked, completedAt);
}

/**
 * unit_id → the latest moment (epoch ms) a stay on that unit ended, at or
 * before `now`. Every stay counts except a cancelled one: a stay whose status
 * is wrong must still dirty its room. A stay with no unit (its birim was
 * deleted) or an unreadable end date is skipped.
 */
export function latestEndedStayPerUnit(
  stays: readonly StayForCleaning[],
  now: number,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const stay of stays) {
    if (!stay.unit_id || stay.status === 'cancelled') continue;
    const endsAt = stayEffectiveEnd(stay);
    if (Number.isNaN(endsAt) || endsAt > now) continue;
    const known = out.get(stay.unit_id);
    if (known === undefined || endsAt > known) out.set(stay.unit_id, endsAt);
  }
  return out;
}

/**
 * The next moment (epoch ms) after `now` at which a stay ends — i.e. when the
 * list computed at `now` stops being right — or null when no loaded stay is
 * still to end. The Temizlik screen re-reads then. Same stays, same end moment
 * as latestEndedStayPerUnit(): a cancelled stay, a stay without a unit and an
 * unreadable end never count, and a stay already completed early has nothing
 * left to wait for.
 */
export function nextStayEndAfter(stays: readonly StayForCleaning[], now: number): number | null {
  let next: number | null = null;
  for (const stay of stays) {
    if (!stay.unit_id || stay.status === 'cancelled') continue;
    const endsAt = stayEffectiveEnd(stay);
    if (Number.isNaN(endsAt) || endsAt <= now) continue;
    if (next === null || endsAt < next) next = endsAt;
  }
  return next;
}

/**
 * One unit: its last cleaning mark against the last stay that ended on it.
 * A mark made at or after the end stands; anything older is overridden by
 * "Kirli". A mark whose time cannot be read never hides an ended stay — a room
 * cleaned twice costs less than one not cleaned.
 */
export function cleaningState(
  mark: CleaningMark | undefined,
  stayEndedAt: number | undefined,
): CleaningState {
  if (stayEndedAt !== undefined) {
    const markedAt = mark ? Date.parse(mark.updated_at) : NaN;
    if (!(markedAt >= stayEndedAt)) {
      return { status: 'DIRTY', stayEndedAt: new Date(stayEndedAt).toISOString() };
    }
  }
  return { status: mark?.status ?? DEFAULT_CLEANING_STATUS, stayEndedAt: null };
}

/** The state of each unit asked for. `latestMarks` is unit_id → its newest mark. */
export function cleaningStateByUnit(
  unitIds: readonly string[],
  latestMarks: ReadonlyMap<string, CleaningMark>,
  stays: readonly StayForCleaning[],
  now: number,
): Map<string, CleaningState> {
  const ended = latestEndedStayPerUnit(stays, now);
  const out = new Map<string, CleaningState>();
  for (const unitId of unitIds) {
    out.set(unitId, cleaningState(latestMarks.get(unitId), ended.get(unitId)));
  }
  return out;
}

/**
 * The marks to show: the server's latest mark per unit, except where a mark
 * made on this screen is NEWER than the server's for that unit.
 *
 * The Temizlik screen re-reads its list by itself. A re-read sent before the
 * cleaner tapped "Temiz" can arrive after it, without that tap in it; applied
 * as it is, the unit would jump back to Kirli until the next re-read. Once the
 * server's list contains the tap (same moment) or something newer, the server's
 * row is used again. A mark whose time cannot be read is never "newer".
 */
export function mergeLatestMarks<M extends CleaningMark>(
  fromServer: ReadonlyMap<string, M>,
  madeHere: ReadonlyMap<string, M>,
): Map<string, M> {
  const out = new Map(fromServer);
  for (const [unitId, local] of madeHere) {
    const localAt = Date.parse(local.updated_at);
    if (Number.isNaN(localAt)) continue;
    const server = out.get(unitId);
    const serverAt = server ? Date.parse(server.updated_at) : NaN;
    if (!server || Number.isNaN(serverAt) || localAt > serverAt) out.set(unitId, local);
  }
  return out;
}
