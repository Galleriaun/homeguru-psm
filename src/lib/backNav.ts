import { isSafeInAppPath } from '@/lib/safePath';

/**
 * Where "← Geri", "İptal" and a finished save take the user.
 *
 * A detail page's "← Geri" steps one entry back in the history. A form opened
 * from it must therefore step back too: if it LINKS to the detail page instead,
 * the history reads Liste → Detay → Düzenle → Detay and the next "← Geri"
 * lands on Düzenle again (the loop reported on 2026-10-07).
 *
 * No React in here, so tests/backNav.check.mjs can replay the paths on the
 * router's own history.
 */

export type BackStep = { kind: 'back' } | { kind: 'go'; to: string };
export type SaveStep = { kind: 'back' } | { kind: 'replace'; to: string };

/**
 * react-router gives the first entry of a tab the key "default" (deep link,
 * typed address, new tab). There is no in-app page behind it, so stepping back
 * would leave the app — go to `fallback` instead.
 */
export function backStep(locationKey: string, fallback: string): BackStep {
  return locationKey === 'default' ? { kind: 'go', to: fallback } : { kind: 'back' };
}

/**
 * The reservation form's page to go to when it was opened directly: the
 * reservation when editing, else the page named by ?from= (the Takvim and
 * Müsaitlik send it), else the list. ?from= comes from the address bar, so only
 * a path that stays on this origin is honoured.
 */
export function reservationFormFallback(args: {
  isEdit: boolean;
  id: string | undefined;
  from: string | null | undefined;
}): string {
  if (args.isEdit) return args.id ? `/reservations/${args.id}` : '/reservations';
  return isSafeInAppPath(args.from) ? args.from : '/reservations';
}

/**
 * After Kaydet on Düzenle. Opened from the Detay (its "Düzenle" link sets
 * `fromDetail`), the Detay is the entry right behind: step back to it, so the
 * history does not end up holding it twice. Opened from anywhere else (the
 * Takvim's action sheet, a typed address), Düzenle is replaced by the Detay.
 */
export function afterEditSave(locationKey: string, locationState: unknown, id: string): SaveStep {
  const fromDetail =
    typeof locationState === 'object' &&
    locationState !== null &&
    (locationState as { fromDetail?: unknown }).fromDetail === true;
  return fromDetail && locationKey !== 'default'
    ? { kind: 'back' }
    : { kind: 'replace', to: `/reservations/${id}` };
}
