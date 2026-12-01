/**
 * What the Denetim Kaydı screen says about an audit_log row. The operator
 * should read a sentence, not decode JSON and raw action codes.
 *
 * Two kinds of row are written today, both about a guest's identity data:
 *   GUEST_DECRYPT          a guest card (TC kimlik / passport) was opened
 *                          (get_guest_decrypted, migration 030)
 *   GUEST_IDENTITY_LOOKUP  a guest was found by typing a TC kimlik / passport
 *                          number (find_guest_by_identity, migration 147)
 * Anything else falls back to its code, so a new kind of row still shows up.
 */

/** The part of an audit_log row these functions read. */
export interface AuditTextSource {
  action: string;
  metadata: unknown;
}

/** Turkish label for the raw `action` code (used in the filter dropdown). */
const ACTION_LABELS: Record<string, string> = {
  GUEST_DECRYPT: 'Misafir bilgisi görüntüleme',
  GUEST_IDENTITY_LOOKUP: 'Kimlik numarasıyla misafir arama',
};

/** The label of an action, or the code itself when it has none. */
export function actionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action;
}

/** Read a string field off the JSON metadata, safely. */
function metaString(entry: AuditTextSource, key: string): string | null {
  const m = entry.metadata;
  if (m && typeof m === 'object' && !Array.isArray(m)) {
    const v = (m as Record<string, unknown>)[key];
    return typeof v === 'string' ? v : null;
  }
  return null;
}

/** Which number found the guest, as find_guest_by_identity records it. */
const LOOKUP_BY: Record<string, string> = {
  tc: 'TC kimlik numarasıyla',
  passport: 'pasaport numarasıyla',
  'tc+passport': 'TC kimlik ve pasaport numarasıyla',
};

/** Turn an audit row into a plain Turkish sentence describing what happened. */
export function eventSentence(entry: AuditTextSource): string {
  if (entry.action === 'GUEST_DECRYPT') {
    const name = metaString(entry, 'guest_name');
    return name
      ? `${name} adlı misafirin hassas bilgileri (TC kimlik / pasaport) görüntülendi`
      : 'Bir misafirin hassas bilgileri görüntülendi';
  }
  if (entry.action === 'GUEST_IDENTITY_LOOKUP') {
    const name = metaString(entry, 'guest_name');
    const by = LOOKUP_BY[metaString(entry, 'matched') ?? ''] ?? 'kimlik numarasıyla';
    return `${name ? `${name} adlı misafir` : 'Bir misafir'} ${by} arandı ve bulundu`;
  }
  return actionLabel(entry.action);
}

/** Soft accent colour for the little category dot next to each event. */
export function eventAccent(action: string): string {
  return action === 'GUEST_DECRYPT' || action === 'GUEST_IDENTITY_LOOKUP' ? 'bg-amber-500' : 'bg-stone-400';
}
