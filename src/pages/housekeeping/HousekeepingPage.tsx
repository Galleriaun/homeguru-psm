import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { can } from '@/lib/rbac';
import { listProperties, sortHotelsFirst, type Property } from '@/lib/queries/properties';
import { listAllUnits, type Unit } from '@/lib/queries/units';
import {
  loadCleaningSnapshot,
  recordTaskStatus,
  DEFAULT_STATUS,
  type CleaningSnapshot,
  type UnitCleaningMark,
} from '@/lib/queries/housekeeping';
import { cleaningStateByUnit, mergeLatestMarks, nextStayEndAfter } from '@/lib/cleaningState';
import { listOpenIssueCountsByUnit } from '@/lib/queries/housekeepingIssues';
import { loadStaffDirectory } from '@/lib/queries/staff_directory';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { IssuesModal } from './IssuesModal';
import { cn, formatDateTime, formatRoomType } from '@/lib/utils';
import type { HousekeepingStatus } from '@/types/database';

const STATUS_LABELS: Record<HousekeepingStatus, string> = {
  DIRTY: 'Kirli',
  IN_PROGRESS: 'Temizleniyor',
  CLEAN: 'Temiz',
};

// Inactive state: outlined; active state: filled. Each status gets a semantic color.
const STATUS_ACTIVE: Record<HousekeepingStatus, string> = {
  DIRTY: 'bg-red-600 text-white hover:bg-red-700',
  IN_PROGRESS: 'bg-amber-500 text-white hover:bg-amber-600',
  CLEAN: 'bg-emerald-600 text-white hover:bg-emerald-700',
};
const STATUS_INACTIVE =
  'border border-stone-300 text-stone-700 hover:bg-stone-100 dark:border-stone-600 dark:text-stone-300 dark:hover:bg-stone-800';

// "ISSUES" is a virtual filter — not a HousekeepingStatus value; it surfaces
// units that have one or more open housekeeping_issues regardless of clean state.
type FilterOption = 'ALL' | HousekeepingStatus | 'ISSUES';

const FILTER_LABELS: Record<FilterOption, string> = {
  ALL: 'Tümü',
  DIRTY: 'Kirli',
  IN_PROGRESS: 'Temizleniyor',
  CLEAN: 'Temiz',
  ISSUES: 'Sorunlu',
};

/** The list is re-read this often while the screen is visible. */
const REFRESH_EVERY_MS = 5 * 60_000;
/** …and this long after a stay's end, so the server's clock has passed it too. */
const AFTER_STAY_END_MS = 2_000;
/** setTimeout cannot wait longer than this (2^31 − 1 ms). */
const MAX_TIMEOUT_MS = 2_147_483_647;

const istanbulClockFmt = new Intl.DateTimeFormat('tr-TR', {
  timeZone: 'Europe/Istanbul',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export function HousekeepingPage() {
  const { profile, user } = useAuth();
  const [properties, setProperties] = useState<Property[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  /**
   * What decides "Kirli", as of ONE moment on the server: its clock, the latest
   * mark of each unit, and the stays that ended recently or end within a day
   * (cleaning_snapshot, migration 146). The list is computed AT that moment —
   * never at the device's clock — and the screen re-reads when the next stay
   * ends, every few minutes, and when it comes back into view.
   */
  const [snapshot, setSnapshot] = useState<CleaningSnapshot | null>(null);
  /** Marks made on this screen that the snapshot in hand may not contain yet. */
  const [marksMadeHere, setMarksMadeHere] = useState<Map<string, UnitCleaningMark>>(() => new Map());
  /** True when the latest re-read failed: the list shown is the last good one. */
  const [refreshFailed, setRefreshFailed] = useState(false);
  const refreshing = useRef(false);
  // Honour ?filter=… so the dashboard tiles land on the right view:
  // "Açık Sorun" → Sorunlu, "Kirli Daireler" → Kirli; otherwise Tümü.
  const [searchParams] = useSearchParams();
  const filterParam = searchParams.get('filter');
  const [filter, setFilter] = useState<FilterOption>(
    filterParam === 'issues' ? 'ISSUES' : filterParam === 'dirty' ? 'DIRTY' : 'ALL',
  );
  /** Cross-cutting filter: scope rendering to Binalar only, Daireler only, or both. */
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'HOTEL' | 'APARTMENT'>('ALL');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Per-unit "busy while saving" tracking so the right button stays interactive.
  const [savingUnitId, setSavingUnitId] = useState<string | null>(null);

  // Open-issues count per unit (for the alert badge on each card)
  const [openIssueCounts, setOpenIssueCounts] = useState<Map<string, number>>(() => new Map());
  const [issueModalUnit, setIssueModalUnit] = useState<Unit | null>(null);
  /** user_id → staff name, for the "Son Değiştiren" line on each card. */
  const [staffMap, setStaffMap] = useState<Map<string, string>>(() => new Map());

  const canWrite = Boolean(profile && can(profile.role, 'housekeeping:write'));
  // Issue reporting is split from cleaning-status write (housekeeping:write) so
  // a read-only role (Teknik Personel) can file/resolve issues without being
  // able to change Kirli/Temizleniyor/Temiz status.
  const canWriteIssue = Boolean(profile && can(profile.role, 'issue:write'));
  const canDelete = profile?.role === 'SUPER_ADMIN';

  useEffect(() => {
    setLoading(true);
    // The snapshot is part of the same all-or-nothing load on purpose: without
    // it a unit whose guest has left would quietly read "Temiz".
    Promise.all([
      listProperties(),
      listAllUnits(),
      listOpenIssueCountsByUnit(),
      loadCleaningSnapshot(),
    ])
      .then(([p, u, ic, snap]) => {
        setProperties(p);
        setUnits(u);
        setOpenIssueCounts(ic);
        setSnapshot(snap);
      })
      .catch((e) => setError(e?.message ?? 'Yüklenemedi'))
      .finally(() => setLoading(false));
  }, []);

  // Re-read the snapshot. Never while the screen is hidden (a phone in a pocket
  // should not keep downloading; coming back into view re-reads anyway) and
  // never two at once. A failed re-read keeps the last good list and says so.
  const refreshSnapshot = useCallback(() => {
    if (document.visibilityState !== 'visible' || refreshing.current) return;
    refreshing.current = true;
    loadCleaningSnapshot()
      .then((snap) => {
        // Answers can arrive out of order; an older one never replaces a newer.
        setSnapshot((prev) => (prev && prev.serverNow > snap.serverNow ? prev : snap));
        setRefreshFailed(false);
      })
      .catch(() => setRefreshFailed(true))
      .finally(() => {
        refreshing.current = false;
      });
  }, []);

  // Every few minutes, and whenever the screen comes back into view.
  useEffect(() => {
    const timer = setInterval(refreshSnapshot, REFRESH_EVERY_MS);
    document.addEventListener('visibilitychange', refreshSnapshot);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshSnapshot);
    };
  }, [refreshSnapshot]);

  // And at the next moment a stay ends — that is when the list in hand stops
  // being right. A stay's end is a moment, not an event we are told of.
  useEffect(() => {
    if (!snapshot) return;
    const next = nextStayEndAfter(snapshot.stays, snapshot.serverNow);
    if (next === null) return;
    const wait = Math.min(next - snapshot.serverNow + AFTER_STAY_END_MS, MAX_TIMEOUT_MS);
    const timer = setTimeout(refreshSnapshot, wait);
    return () => clearTimeout(timer);
  }, [snapshot, refreshSnapshot]);

  // Best-effort: resolves updated_by → staff name for the "Son Değiştiren" line.
  useEffect(() => {
    loadStaffDirectory()
      .then(setStaffMap)
      .catch(() => {});
  }, []);

  // Called by IssuesModal after a create or resolve so the badge updates
  // without forcing a full page reload.
  const refreshIssueCounts = () => {
    listOpenIssueCountsByUnit()
      .then(setOpenIssueCounts)
      .catch(() => {
        // Non-fatal: badge stays stale until next full refresh.
      });
  };

  // Latest cleaning mark per unit: the server's, or a newer one made here.
  const currentByUnit = useMemo(
    () => mergeLatestMarks(snapshot?.marks ?? new Map<string, UnitCleaningMark>(), marksMadeHere),
    [snapshot, marksMadeHere],
  );

  // The state shown for each unit: its latest mark, unless a stay on it has
  // ended since — then it is Kirli, whatever the reservation's status says.
  // "Ended" is judged at the SERVER's clock (snapshot.serverNow): the marks
  // carry server time, so a fast phone used to show Kirli early and a "Temiz"
  // tapped in that gap did not stick. See cleaningState.ts. Units without any
  // history default to DIRTY.
  const stateByUnit = useMemo(
    () =>
      cleaningStateByUnit(
        units.map((u) => u.id),
        currentByUnit,
        snapshot?.stays ?? [],
        snapshot?.serverNow ?? 0,
      ),
    [units, currentByUnit, snapshot],
  );
  const statusOf = (unitId: string): HousekeepingStatus =>
    stateByUnit.get(unitId)?.status ?? DEFAULT_STATUS;

  // Group units by property, hotel-first; sort units alphabetically within property.
  const grouped = useMemo(() => {
    const propsSorted = sortHotelsFirst(properties);
    return propsSorted.map((p) => ({
      property: p,
      units: units
        .filter((u) => u.property_id === p.id)
        .sort((a, b) => a.name.localeCompare(b.name, 'tr', { numeric: true })),
    }));
  }, [properties, units]);

  const totalCount = units.length;
  const dirtyCount = units.filter((u) => statusOf(u.id) === 'DIRTY').length;
  const inProgressCount = units.filter((u) => statusOf(u.id) === 'IN_PROGRESS').length;
  const cleanCount = units.filter((u) => statusOf(u.id) === 'CLEAN').length;
  const issuesCount = units.filter((u) => (openIssueCounts.get(u.id) ?? 0) > 0).length;

  const matchesFilter = (unitId: string): boolean => {
    if (filter === 'ALL') return true;
    if (filter === 'ISSUES') return (openIssueCounts.get(unitId) ?? 0) > 0;
    return statusOf(unitId) === filter;
  };

  const handleChangeStatus = async (unit: Unit, newStatus: HousekeepingStatus) => {
    if (!canWrite) return;
    const current = statusOf(unit.id);
    if (current === newStatus) return; // no-op

    setSavingUnitId(unit.id);
    setError(null);
    try {
      const created = await recordTaskStatus({
        property_id: unit.property_id,
        unit_id: unit.id,
        status: newStatus,
        updated_by: user?.id ?? null,
      });
      // The row the server returned, with the SERVER's time on it. Kept beside
      // the snapshot so a re-read that was already on its way cannot undo it.
      setMarksMadeHere((prev) =>
        new Map(prev).set(unit.id, {
          unit_id: unit.id,
          status: created.status,
          updated_at: created.updated_at,
          updated_by: created.updated_by,
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Durum güncellenemedi');
    } finally {
      setSavingUnitId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-stone-900 dark:text-stone-100">Temizlik</h1>
        <p className="mt-1 text-sm text-stone-600 dark:text-stone-300">
          Mülk bazında oda / daire temizlik durumu
        </p>
      </div>

      {/* Mülk-type filter chips (Bina / Daire) — independent from status. */}
      <div className="flex flex-wrap gap-2">
        {(['ALL', 'HOTEL', 'APARTMENT'] as const).map((t) => {
          const isActive = typeFilter === t;
          const count =
            t === 'ALL' ? properties.length : properties.filter((p) => p.type === t).length;
          const label = t === 'ALL' ? 'Tüm Mülkler' : t === 'HOTEL' ? 'Binalar' : 'Daireler';
          return (
            <button
              key={t}
              onClick={() => setTypeFilter(t)}
              className={cn(
                // border on BOTH states so width stays constant and the row
                // doesn't reflow when the user toggles filters.
                'rounded-full border px-4 py-1 text-sm font-medium transition-colors',
                isActive
                  ? 'border-emerald-600 bg-emerald-600 text-white'
                  : 'border-stone-300 text-stone-700 hover:bg-stone-100 dark:border-stone-600 dark:text-stone-300 dark:hover:bg-stone-800',
              )}
            >
              {label} <span className="ml-1 text-xs opacity-80">({count})</span>
            </button>
          );
        })}
      </div>

      {/* Status filter chips with counts. */}
      <div className="flex flex-wrap gap-2">
        {(['ALL', 'DIRTY', 'IN_PROGRESS', 'CLEAN', 'ISSUES'] as const).map((f) => {
          const count =
            f === 'ALL'
              ? totalCount
              : f === 'DIRTY'
                ? dirtyCount
                : f === 'IN_PROGRESS'
                  ? inProgressCount
                  : f === 'CLEAN'
                    ? cleanCount
                    : issuesCount;
          const isActive = filter === f;
          // Kirli + Sorunlu get a red palette so a real "needs attention"
          // signal sticks out from the neutral other filters.
          const isAlert = f === 'DIRTY' || f === 'ISSUES';
          return (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={cn(
                'rounded-full border px-4 py-1 text-sm font-medium transition-colors',
                isActive && isAlert
                  ? 'border-red-600 bg-red-600 text-white dark:border-red-500 dark:bg-red-600'
                  : isActive
                    ? 'border-stone-900 bg-stone-900 text-white dark:border-stone-100 dark:bg-stone-100 dark:text-stone-900'
                    : isAlert
                      ? 'border-red-300 text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-400 dark:hover:bg-red-950/30'
                      : 'border-stone-300 text-stone-700 hover:bg-stone-100 dark:border-stone-600 dark:text-stone-300 dark:hover:bg-stone-800',
              )}
            >
              {FILTER_LABELS[f]} <span className="ml-1 text-xs opacity-70">({count})</span>
            </button>
          );
        })}
      </div>

      {error && (
        <Card className="border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950/40">
          <p className="text-sm text-red-700 dark:text-red-400">{error}</p>
        </Card>
      )}

      {/* The list below is the last one that loaded; say so, and from when. */}
      {refreshFailed && snapshot && (
        <Card className="border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/40">
          <p className="text-sm text-amber-800 dark:text-amber-300" role="status">
            Liste yenilenemedi — son güncelleme {istanbulClockFmt.format(new Date(snapshot.serverNow))}
          </p>
        </Card>
      )}

      {loading && <p className="text-sm text-stone-600 dark:text-stone-300">Yükleniyor…</p>}

      {!loading && !error && totalCount === 0 && (
        <Card>
          <p className="text-center text-sm text-stone-600 dark:text-stone-300">
            Henüz birim eklenmemiş.
          </p>
        </Card>
      )}

      {issueModalUnit && user && (
        <IssuesModal
          unitId={issueModalUnit.id}
          unitName={issueModalUnit.name}
          propertyId={issueModalUnit.property_id}
          reportedByUserId={user.id}
          canWrite={canWriteIssue}
          canDelete={canDelete}
          onClose={() => setIssueModalUnit(null)}
          onChange={refreshIssueCounts}
        />
      )}

      {!loading && (
        <>
          {(['HOTEL', 'APARTMENT'] as const).map((typeKey) => {
            // Honour the top Bina / Daire filter — skip the whole section
            // when the user has narrowed to the other type.
            if (typeFilter !== 'ALL' && typeFilter !== typeKey) return null;
            const groupsForType = grouped.filter((g) => g.property.type === typeKey);
            // Drop properties whose units are all filtered out, so empty
            // sections don't render an orphan "Binalar" / "Daireler" header.
            const visibleGroups = groupsForType
              .map((g) => ({ ...g, visible: g.units.filter((u) => matchesFilter(u.id)) }))
              .filter((g) => g.visible.length > 0);
            if (visibleGroups.length === 0) return null;
            const sectionTitle = typeKey === 'HOTEL' ? 'Binalar' : 'Daireler';
            return (
              <section key={typeKey} className="space-y-4">
                <h2 className="border-b border-stone-200 pb-1 text-xl font-bold text-stone-900 dark:border-stone-700 dark:text-stone-100">
                  {sectionTitle}
                </h2>
                {visibleGroups.map((g) => (
                  <Fragment key={g.property.id}>
                    <section className="space-y-3">
                      <h3 className="text-base font-semibold text-stone-800 dark:text-stone-200">
                        {g.property.name}
                      </h3>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {g.visible.map((unit) => {
                          const latest = currentByUnit.get(unit.id);
                          const current = statusOf(unit.id);
                          // Set when the unit is Kirli because a stay ended after
                          // its last mark — the mark's time and author would then
                          // describe the cleaning BEFORE that stay, so they are
                          // not shown.
                          const stayEndedAt = stateByUnit.get(unit.id)?.stayEndedAt ?? null;
                          const isSaving = savingUnitId === unit.id;
                          const openIssues = openIssueCounts.get(unit.id) ?? 0;
                          return (
                            <Card key={unit.id} className="space-y-3">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <p className="text-base font-semibold text-stone-900 dark:text-stone-100">
                                    {unit.name}
                                  </p>
                                  <p className="text-xs text-stone-600 dark:text-stone-300">
                                    {formatRoomType(unit.room_type)}
                                  </p>
                                  {/* Cleaning-status metadata. */}
                                  <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
                                    {stayEndedAt
                                      ? `Rezervasyon bitti: ${formatDateTime(stayEndedAt)}`
                                      : latest
                                        ? `Son güncelleme: ${formatDateTime(latest.updated_at)}`
                                        : 'Henüz kayıt yok'}
                                  </p>
                                  {(() => {
                                    const changer =
                                      !stayEndedAt && latest?.updated_by
                                        ? staffMap.get(latest.updated_by)
                                        : undefined;
                                    if (!changer) return null;
                                    return (
                                      <p className="text-xs text-stone-500 dark:text-stone-400">
                                        Son Değiştiren: {changer}
                                      </p>
                                    );
                                  })()}
                                </div>
                                <div className="flex items-center gap-2">
                                  {isSaving && (
                                    <span className="text-xs text-stone-500">Kaydediliyor…</span>
                                  )}
                                  {openIssues > 0 && (
                                    <span
                                      title={`${openIssues} açık sorun`}
                                      className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-700 dark:bg-red-950/40 dark:text-red-300"
                                    >
                                      ⚠ {openIssues}
                                    </span>
                                  )}
                                </div>
                              </div>

                              {/* Status buttons: current is filled, others are outlined.
                                  Hidden for read-only roles (e.g. Teknik Personel) —
                                  only cleaning staff change Kirli/Temiz status. */}
                              {canWrite && (
                                <div className="grid grid-cols-3 gap-2">
                                  {(['DIRTY', 'IN_PROGRESS', 'CLEAN'] as const).map((s) => {
                                    const isCurrent = s === current;
                                    return (
                                      <button
                                        key={s}
                                        type="button"
                                        disabled={isSaving}
                                        onClick={() => handleChangeStatus(unit, s)}
                                        className={cn(
                                          'rounded-md px-2 py-2 text-xs font-medium transition-colors',
                                          isCurrent ? STATUS_ACTIVE[s] : STATUS_INACTIVE,
                                          isSaving && 'cursor-not-allowed opacity-60',
                                        )}
                                      >
                                        {STATUS_LABELS[s]}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}

                              <Button
                                variant="secondary"
                                size="sm"
                                className="w-full"
                                onClick={() => setIssueModalUnit(unit)}
                              >
                                Sorunlar
                                {openIssues > 0 && (
                                  <span className="ml-1 text-xs text-red-600 dark:text-red-400">
                                    ({openIssues})
                                  </span>
                                )}
                              </Button>
                            </Card>
                          );
                        })}
                      </div>
                    </section>
                  </Fragment>
                ))}
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}
