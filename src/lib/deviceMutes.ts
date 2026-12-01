/**
 * Bildirim Ayarları switches belong to the DEVICE (migration 148).
 *
 * A device's switches are one list: the events switched OFF on it. The list
 * lives in two places.
 *
 *   - On the device's push_subscriptions row (`muted_events`). That is what
 *     the send-push function reads when it decides which devices get a pop-up.
 *     A device only has a row while notifications are enabled on it.
 *   - In the browser's own storage, per user. That is what survives a logout
 *     (which deletes the row) and a subscription the browser dropped (which
 *     makes a new row): "Bildirimleri Etkinleştir" sends this copy along.
 *
 * The account's old switches (notification_preferences) are only where a
 * device STARTS from the first time. Nothing in the app writes them any more;
 * a device that has not opened this version yet still follows them.
 *
 * "No list" (null) and "empty list" ([]) are different things: null is a
 * device that has not got its own switches yet, [] is a device on which
 * everything is switched on.
 *
 * This file is the rules, with no Supabase in it; the real reads and writes
 * are wired up in src/lib/queries/notification_preferences.ts.
 */

/** The part of the browser's localStorage that is used here. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** A clean list — sorted, each event once — or null when `value` is not a list. */
export function normalizeMutes(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const events = value.filter((item): item is string => typeof item === 'string' && item !== '');
  return [...new Set(events)].sort();
}

/** Per user: two people sharing one computer each keep their own switches on it. */
export function mutesStorageKey(userId: string): string {
  return `homeguru-notif-mutes:${userId}`;
}

/** The browser's storage, or null where there is none (private mode, blocked). */
export function deviceStore(): KeyValueStore | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** The device's own copy of the list; null when it has none or it cannot be read. */
export function readLocalMutes(
  store: KeyValueStore | null | undefined,
  userId: string,
): string[] | null {
  if (!store) return null;
  try {
    const raw = store.getItem(mutesStorageKey(userId));
    return raw === null ? null : normalizeMutes(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** Best effort, like the theme: returns false where storage is unavailable. */
export function writeLocalMutes(
  store: KeyValueStore | null | undefined,
  userId: string,
  mutes: string[],
): boolean {
  if (!store) return false;
  try {
    store.setItem(mutesStorageKey(userId), JSON.stringify(normalizeMutes(mutes) ?? []));
    return true;
  } catch {
    return false;
  }
}

/** The list after one switch is flipped. `enabled` is the switch's NEW position. */
export function withEvent(mutes: string[], event: string, enabled: boolean): string[] {
  const next = mutes.filter((item) => item !== event);
  if (!enabled) next.push(event);
  return normalizeMutes(next) ?? [];
}

/**
 * The row "Bildirimleri Etkinleştir" writes. A device without a list sends no
 * `muted_events` at all, so that re-subscribing onto an existing row leaves
 * whatever list that row has; a device with a list sends it, which is how the
 * switches come back after a logout or a dropped subscription.
 */
export function withDeviceMutes<Row extends object>(
  row: Row,
  mutes: string[] | null,
): Row & { muted_events?: string[] } {
  return mutes === null ? row : { ...row, muted_events: mutes };
}

const sameList = (a: string[] | null, b: string[]) =>
  a !== null && a.length === b.length && a.every((item, i) => item === b[i]);

/** The reads and writes the two functions below need. */
export interface DeviceMutesIO {
  /** This browser's push endpoint; null when notifications are off on it. */
  endpoint: () => Promise<string | null>;
  /** This device's row; null when there is none. `mutes` is null when the row has no list. */
  loadRow: (endpoint: string) => Promise<{ mutes: string[] | null } | null>;
  /** Writes the list onto this device's row. False when there was no row to write. */
  saveRow: (endpoint: string, mutes: string[]) => Promise<boolean>;
  /** The events switched off in the account's old switches. */
  accountOff: () => Promise<string[]>;
  readLocal: () => string[] | null;
  writeLocal: (mutes: string[]) => void;
}

/**
 * The list this device shows when the settings are opened.
 *
 *   1. The row has a list → that list. (The device copy is brought in line.)
 *   2. Otherwise the device copy, if there is one → that list, and it is put
 *      back on the row when there is a row. If that write fails this throws:
 *      the screen must never show switches the server is not applying.
 *   3. Otherwise the device has no switches of its own yet → it starts from
 *      the account's. That becomes the device's own list — the row first, the
 *      device copy only once the row has it, so the two cannot disagree. If the
 *      row cannot be written the device simply stays without a list, and what
 *      is shown is still what applies.
 *
 * Rejects when the row or the account switches cannot be read.
 */
export async function loadDeviceMutes(io: DeviceMutesIO): Promise<string[]> {
  const endpoint = await io.endpoint();
  const row = endpoint === null ? null : await io.loadRow(endpoint);
  const local = io.readLocal();

  if (row !== null && row.mutes !== null) {
    if (!sameList(local, row.mutes)) io.writeLocal(row.mutes);
    return row.mutes;
  }

  if (local !== null) {
    if (row !== null && endpoint !== null) await io.saveRow(endpoint, local);
    return local;
  }

  const start = normalizeMutes(await io.accountOff()) ?? [];
  if (row !== null && endpoint !== null) {
    try {
      await io.saveRow(endpoint, start);
    } catch {
      return start;
    }
  }
  io.writeLocal(start);
  return start;
}

/**
 * A tap on a switch: `mutes` is the complete new list. The row is written
 * first — a failure rejects and leaves the device copy alone, so the caller
 * can put the switch back — and the device copy after it.
 */
export async function saveDeviceMutes(io: DeviceMutesIO, mutes: string[]): Promise<void> {
  const endpoint = await io.endpoint();
  if (endpoint !== null) await io.saveRow(endpoint, mutes);
  io.writeLocal(mutes);
}
