import { supabase } from '@/lib/supabase';
import { istanbulToday } from '@/lib/utils';
import { listAllUnits } from '@/lib/queries/units';
import { loadCleaningSnapshot } from '@/lib/queries/housekeeping';
import { cleaningStateByUnit } from '@/lib/cleaningState';

/**
 * Compact counts that the Panel renders as today's-at-a-glance tiles.
 * Each value is RLS-filtered server-side, so a RECEPTION user in property X
 * automatically sees only their own branch's numbers.
 *
 * null = this count could NOT be loaded. It is not zero: the tile shows "—".
 * The Panel used to show 0 here, so a failed load read "0 Kirli Daire".
 */
export interface DashboardCounts {
  checkInsToday: number | null;
  checkOutsToday: number | null;
  activeNow: number | null;
  pendingPayments: number | null;
  openIssues: number | null;
  dirtyUnits: number | null;
}

function addDaysStr(dateStr: string, days: number): string {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Fire the count queries in parallel. RLS does the per-branch filtering
 * server-side, so each user automatically gets numbers for what they can see.
 * A query that errors makes ITS count null rather than blowing up the whole
 * dashboard (a missing kasa permission shouldn't hide today's check-ins) — and
 * rather than pretending the answer is 0.
 */
export async function loadDashboardCounts(): Promise<DashboardCounts> {
  const today = istanbulToday();
  const tomorrow = addDaysStr(today, 1);
  const todayISO = new Date(`${today}T00:00:00Z`).toISOString();
  const tomorrowISO = new Date(`${tomorrow}T00:00:00Z`).toISOString();

  const countOrNull = async (
    p: PromiseLike<{ count: number | null; error: unknown }>,
  ): Promise<number | null> => {
    try {
      const { count, error } = await p;
      // No error but no count either is still "not known".
      if (error || typeof count !== 'number') return null;
      return count;
    } catch {
      return null;
    }
  };

  // Dirty units, by the same rule as the Temizlik page (cleaningState.ts): the
  // latest cleaning mark, unless a stay on the unit has ended since — judged at
  // the SERVER's clock, which comes with the snapshot. Units with no history
  // default to DIRTY. One small call (cleaning_snapshot, migration 146) instead
  // of the whole cleaning history plus 90 days of reservations.
  const dirtyUnitsCount = async (): Promise<number | null> => {
    try {
      const [units, snapshot] = await Promise.all([listAllUnits(), loadCleaningSnapshot()]);
      const states = cleaningStateByUnit(
        units.map((u) => u.id),
        snapshot.marks,
        snapshot.stays,
        snapshot.serverNow,
      );
      return units.filter((u) => states.get(u.id)?.status === 'DIRTY').length;
    } catch {
      return null;
    }
  };

  const [
    checkInsToday,
    checkOutsToday,
    activeNow,
    pendingPayments,
    openIssues,
    dirtyUnits,
  ] = await Promise.all([
      countOrNull(
        supabase
          .from('reservations')
          .select('id', { count: 'exact', head: true })
          .gte('stay_start', todayISO)
          .lt('stay_start', tomorrowISO)
          .neq('status', 'cancelled'),
      ),
      countOrNull(
        supabase
          .from('reservations')
          .select('id', { count: 'exact', head: true })
          .gte('stay_end', todayISO)
          .lt('stay_end', tomorrowISO)
          .neq('status', 'cancelled'),
      ),
      // "Şu an Aktif" — trust the status alone. The auto-complete job flips
      // active → completed when the actual end-time passes, so counting
      // status='active' captures both overnight + day-use stays currently in
      // progress. The previous UTC-midnight date filter missed day-use rows
      // (stay_start at 14:00 Istanbul > midnight UTC = todayISO).
      countOrNull(
        supabase
          .from('reservations')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'active'),
      ),
      countOrNull(
        supabase
          .from('payment_collections')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'UNCONFIRMED'),
      ),
      countOrNull(
        supabase
          .from('housekeeping_issues')
          .select('id', { count: 'exact', head: true })
          .neq('status', 'RESOLVED'),
      ),
      dirtyUnitsCount(),
    ]);

  return {
    checkInsToday,
    checkOutsToday,
    activeNow,
    pendingPayments,
    openIssues,
    dirtyUnits,
  };
}
