import { supabase } from '@/lib/supabase';
import {
  DEFAULT_CLEANING_STATUS,
  type CleaningMark,
  type StayForCleaning,
} from '@/lib/cleaningState';
import type { Database, HousekeepingStatus } from '@/types/database';

type TaskRow = Database['public']['Tables']['housekeeping_tasks']['Row'];
type TaskInsert = Database['public']['Tables']['housekeeping_tasks']['Insert'];

export type HousekeepingTask = TaskRow;

const wrapErr = (e: { message: string; details?: string; hint?: string; code?: string }) =>
  new Error(
    `${e.message}${e.details ? ` — ${e.details}` : ''}${e.hint ? ` [${e.hint}]` : ''}${e.code ? ` (${e.code})` : ''}`,
  );

/**
 * Append a new status-change event. We never UPDATE — the row history
 * doubles as an audit trail. The returned row carries the SERVER's updated_at;
 * the Temizlik screen puts it straight into its marks (see CleaningSnapshot).
 */
export async function recordTaskStatus(input: TaskInsert): Promise<TaskRow> {
  const { data, error } = await supabase
    .from('housekeeping_tasks')
    .insert(input)
    .select()
    .single();
  if (error) throw wrapErr(error);
  return data;
}

/** Default status for units with no recorded task history. */
export const DEFAULT_STATUS: HousekeepingStatus = DEFAULT_CLEANING_STATUS;

/**
 * How far back the Temizlik screen looks for stays that have ended. Limit, by
 * design: a unit last stayed in longer ago than this falls back to its last
 * cleaning mark alone.
 */
export const CLEANING_LOOKBACK_DAYS = 90;

/** A unit's latest cleaning mark, with who made it (for "Son Değiştiren"). */
export interface UnitCleaningMark extends CleaningMark {
  unit_id: string;
  /** null when the database wrote the mark itself (a stay completed by the job). */
  updated_by: string | null;
}

/**
 * Everything that decides which units need cleaning, as of ONE moment on the
 * server. Feed it to cleaningStateByUnit(unitIds, marks, stays, serverNow).
 */
export interface CleaningSnapshot {
  /** The database's clock when the snapshot was taken (epoch ms). */
  serverNow: number;
  /** unit_id → that unit's LATEST cleaning mark. */
  marks: Map<string, UnitCleaningMark>;
  /**
   * The stays whose stay_end lies between serverNow − CLEANING_LOOKBACK_DAYS
   * and serverNow + 1 day. The day ahead is there on purpose: an overnight
   * stay's stay_end is UTC midnight of its checkout date, hours before the
   * 11:00 checkout itself, and a day-use stay may end later today — so the
   * screen knows when to look again (nextStayEndAfter).
   */
  stays: StayForCleaning[];
}

const HK_STATUSES: readonly string[] = ['DIRTY', 'IN_PROGRESS', 'CLEAN'];
const STAY_TYPES: readonly string[] = ['OVERNIGHT', 'DAYUSE'];

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const stringOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/** Thrown when cleaning_snapshot() answers with something that is not its agreed shape. */
const badShape = (what: string) => new Error(`Temizlik verisi okunamadı: ${what}.`);

/**
 * Loads the cleaning snapshot with ONE call to cleaning_snapshot() (migration
 * 146). It replaces two table reads — the whole cleaning history and 90 days
 * of reservations — and brings the server's clock with it.
 *
 * - SECURITY INVOKER on the database side: the caller's own policies decide
 *   which units and stays come back, exactly as they did for the table reads.
 * - It carries no guest and no money column; cleaning staff load this.
 * - A function returns one value, so the server's row cap (Max Rows) cannot
 *   cut it — a dropped stay would be a room that never shows as Kirli.
 * - All or nothing: a failed call, or an answer that is not the agreed shape,
 *   throws. A list that quietly reads "Temiz" is the worst outcome here.
 */
export async function loadCleaningSnapshot(): Promise<CleaningSnapshot> {
  const { data, error } = await supabase.rpc('cleaning_snapshot', {
    p_lookback_days: CLEANING_LOOKBACK_DAYS,
  });
  if (error) throw wrapErr(error);

  const raw: unknown = data;
  if (!isRecord(raw)) throw badShape('beklenen yapı gelmedi');

  const serverNow = typeof raw.server_now === 'string' ? Date.parse(raw.server_now) : NaN;
  if (Number.isNaN(serverNow)) throw badShape('sunucu saati yok');
  if (!Array.isArray(raw.marks) || !Array.isArray(raw.stays)) throw badShape('liste gelmedi');

  const marks = new Map<string, UnitCleaningMark>();
  for (const m of raw.marks as unknown[]) {
    if (
      !isRecord(m) ||
      typeof m.unit_id !== 'string' ||
      typeof m.status !== 'string' ||
      !HK_STATUSES.includes(m.status) ||
      typeof m.updated_at !== 'string'
    ) {
      throw badShape('bir temizlik işareti bozuk');
    }
    marks.set(m.unit_id, {
      unit_id: m.unit_id,
      status: m.status as HousekeepingStatus,
      updated_at: m.updated_at,
      updated_by: stringOrNull(m.updated_by),
    });
  }

  const stays: StayForCleaning[] = [];
  for (const s of raw.stays as unknown[]) {
    if (
      !isRecord(s) ||
      typeof s.stay_type !== 'string' ||
      !STAY_TYPES.includes(s.stay_type) ||
      typeof s.status !== 'string'
    ) {
      throw badShape('bir konaklama satırı bozuk');
    }
    stays.push({
      unit_id: stringOrNull(s.unit_id),
      stay_end: stringOrNull(s.stay_end),
      stay_type: s.stay_type as StayForCleaning['stay_type'],
      late_checkout_hours: typeof s.late_checkout_hours === 'number' ? s.late_checkout_hours : null,
      status: s.status as StayForCleaning['status'],
      completed_at: stringOrNull(s.completed_at),
    });
  }

  return { serverNow, marks, stays };
}
