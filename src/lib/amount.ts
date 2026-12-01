/**
 * Reads a money amount that came from the database.
 *
 * Amounts are Postgres numeric(10,2); PostgREST may hand one back as a number
 * or as a string, and TypeScript cannot see which at a supabase-js boundary.
 *
 * Returns the number, or NaN when the value is not a readable amount. It never
 * throws: each caller decides what "unreadable" means where it stands — an
 * error on a screen that would otherwise add it into a total, "no badge" on a
 * list.
 *
 * null and '' are unreadable on purpose. Number() turns both into 0, so a
 * missing amount used to become "nothing owed" / "nothing paid". This was
 * written four times and two of the copies had that hole; this is the one copy.
 *
 * Only a number or a non-empty string is read. Anything else (boolean, array,
 * object, bigint) is unreadable, even where Number() would have made something
 * of it.
 */
export function parseAmount(raw: unknown): number {
  const n =
    typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
  return Number.isFinite(n) ? n : NaN;
}
