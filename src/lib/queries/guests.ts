import { supabase } from '@/lib/supabase';
import { softDeleteEntity } from '@/lib/queries/trash';
import type { GuestRow, DecryptedGuest } from '@/types/database';

/**
 * SQLSTATEs that only ever arrive on a message we wrote ourselves, in Turkish,
 * for the user to read:
 *   P0001  a plain `RAISE EXCEPTION` — e.g. the duplicate-TC / duplicate-passport
 *          blocks in migrations 140/141
 *   42501  insufficient_privilege — e.g. "Bu misafire erişim yetkiniz yok"
 *          (get_guest_decrypted) and the fingerprint guard in migration 142
 *   HG409  the TC kimlik / passport is already on file (migration 147)
 * For those, appending "(P0001)" is noise: the sentence already says everything
 * the user can act on.
 *
 * Every OTHER code is deliberately kept. On a genuine database failure (23503
 * foreign key, 23505 unique, …) the code is the useful half of a bug report.
 */
const DUPLICATE_GUEST_CODE = 'HG409';
const AUTHORED_CODES = new Set(['P0001', '42501', DUPLICATE_GUEST_CODE]);

/**
 * A guest could not be created / updated because its TC kimlik or passport
 * number already belongs to a guest (SQLSTATE HG409, migration 147).
 *
 * The refusal names nobody — since 145 any role that makes reservations was
 * told the NAME behind any number, with no trace. A screen that catches this
 * asks findGuestByIdentity() instead, which is audited, and offers the existing
 * guest for selection.
 */
export class DuplicateGuestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DuplicateGuestError';
  }
}

const describeErr = (e: { message: string; details?: string; hint?: string; code?: string }) =>
  `${e.message}${e.details ? ` — ${e.details}` : ''}${e.hint ? ` [${e.hint}]` : ''}${
    e.code && !AUTHORED_CODES.has(e.code) ? ` (${e.code})` : ''
  }`;

/**
 * Formats a Supabase error for display. Same shape as the `wrapErr` in the
 * sibling query modules, minus the code for the authored errors above. The
 * duplicate refusal becomes a DuplicateGuestError so a screen can recognise it
 * without reading the sentence.
 */
const wrapErr = (e: { message: string; details?: string; hint?: string; code?: string }) =>
  e.code === DUPLICATE_GUEST_CODE ? new DuplicateGuestError(describeErr(e)) : new Error(describeErr(e));

/** Lightweight guest summary for list pages (no encrypted fields, no decryption). */
export interface GuestSummary {
  id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  nationality: string | null;
  is_problematic: boolean;
  created_at: string;
  created_by: string | null;
}

export interface GuestInput {
  full_name: string;
  tc_kimlik?: string | null;
  passport?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  nationality?: string | null;
  is_problematic?: boolean;
  problematic_note?: string | null;
}

/**
 * Lists guests visible to the current user (RLS-filtered).
 * Selects only non-sensitive fields — no decryption, no audit log entry.
 * Includes is_problematic so list rows can flag warned guests at a glance
 * (migration 043).
 */
export async function listGuests(): Promise<GuestSummary[]> {
  const { data, error } = await supabase
    .from('guests')
    .select('id, full_name, phone, email, nationality, is_problematic, created_at, created_by')
    .order('full_name');
  if (error) throw wrapErr(error);
  return data ?? [];
}

/**
 * IDs of guests who have at least one (active) reservation at a Bornova mülk.
 * Powers the "Bornova" filter on the misafir list for the Yönetici / Alt
 * Yönetici (a guest is "Bornova" only by virtue of a Bornova reservation).
 */
export async function listBornovaGuestIds(): Promise<Set<string>> {
  // 1) the Bornova mülk ids, then 2) the guests with a reservation in them.
  // (Two plain queries — avoids the embedded-filter syntax that silently failed.)
  const { data: props, error: pe } = await supabase
    .from('properties')
    .select('id')
    .eq('region', 'bornova');
  if (pe) throw wrapErr(pe);
  const ids = (props ?? []).map((p) => p.id);
  if (ids.length === 0) return new Set();

  // Soft-deleted reservations live in trash_entries, not here — no deleted_at
  // column to filter (filtering a missing column errored and broke the filter).
  const { data, error } = await supabase
    .from('reservations')
    .select('guest_id')
    .in('property_id', ids);
  if (error) throw wrapErr(error);
  return new Set((data ?? []).map((r) => (r as { guest_id: string }).guest_id));
}

/**
 * Fetches a guest with TC/passport decrypted server-side.
 * Each call writes an entry to audit_log (KVKK requirement).
 */
export async function getGuestDecrypted(id: string): Promise<DecryptedGuest | null> {
  const { data, error } = await supabase.rpc('get_guest_decrypted', { _id: id });
  if (error) throw wrapErr(error);
  return data?.[0] ?? null;
}

/** Creates a guest. Sensitive fields are encrypted server-side. */
export async function createGuest(input: GuestInput): Promise<GuestRow> {
  const { data, error } = await supabase.rpc('create_guest', {
    _full_name: input.full_name,
    _tc_kimlik: input.tc_kimlik ?? null,
    _passport: input.passport ?? null,
    _phone: input.phone ?? null,
    _email: input.email ?? null,
    _address: input.address ?? null,
    _nationality: input.nationality ?? null,
    _is_problematic: input.is_problematic ?? false,
    _problematic_note: input.problematic_note ?? null,
  });
  if (error) throw wrapErr(error);
  return data;
}

/** Updates a guest. Passing NULL for TC/passport clears that field. */
export async function updateGuest(id: string, input: GuestInput): Promise<GuestRow> {
  const { data, error } = await supabase.rpc('update_guest', {
    _id: id,
    _full_name: input.full_name,
    _tc_kimlik: input.tc_kimlik ?? null,
    _passport: input.passport ?? null,
    _phone: input.phone ?? null,
    _email: input.email ?? null,
    _address: input.address ?? null,
    _nationality: input.nationality ?? null,
    _is_problematic: input.is_problematic ?? false,
    _problematic_note: input.problematic_note ?? null,
  });
  if (error) throw wrapErr(error);
  return data;
}

/** A guest that already holds a TC kimlik / passport number. */
export interface GuestIdentityMatch {
  id: string;
  full_name: string;
  phone: string | null;
  /** Which number matched: 'tc', 'passport' or 'tc+passport'. */
  matched: string;
}

/**
 * The guest(s) that already hold this TC kimlik and / or passport number —
 * every one of them, old duplicate records included.
 *
 * Backed by find_guest_by_identity (migration 147): only for the roles that
 * make reservations, a full 11-digit TC or a real passport only, and ONE AUDIT
 * ROW PER GUEST RETURNED. Call it when there is a reason — after a
 * DuplicateGuestError — not to browse. With nothing to look up it makes no
 * request at all.
 *
 * The numbers are sent as typed (trimmed); the database normalises them exactly
 * as create_guest does, so "found here" and "refused there" cannot disagree.
 */
export async function findGuestByIdentity(input: {
  tc_kimlik?: string | null;
  passport?: string | null;
}): Promise<GuestIdentityMatch[]> {
  const tc = (input.tc_kimlik ?? '').trim();
  const passport = (input.passport ?? '').trim();
  if (!tc && !passport) return [];

  const { data, error } = await supabase.rpc('find_guest_by_identity', {
    _tc_kimlik: tc || null,
    _passport: passport || null,
  });
  if (error) throw wrapErr(error);

  const seen = new Set<string>();
  const out: GuestIdentityMatch[] = [];
  for (const row of (data ?? []) as unknown[]) {
    const r = row as { id?: unknown; full_name?: unknown; phone?: unknown; matched?: unknown } | null;
    if (!r || typeof r.id !== 'string' || typeof r.full_name !== 'string') {
      throw new Error('Kayıtlı misafir okunamadı.');
    }
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    out.push({
      id: r.id,
      full_name: r.full_name,
      phone: typeof r.phone === 'string' ? r.phone : null,
      matched: typeof r.matched === 'string' ? r.matched : '',
    });
  }
  return out;
}

/**
 * Quick-toggle the "Sorunlu Misafir" flag on a guest, with an optional note.
 * Backed by set_guest_problematic (migration 043) which runs SECURITY INVOKER
 * — RLS on guests is the security boundary, same as updateGuest. Since
 * migration 147 it REJECTS when nothing was written (a guest this role may not
 * edit); before, it resolved with an empty row and the dialog said "saved".
 */
export async function setGuestProblematic(
  id: string,
  isProblematic: boolean,
  note: string | null,
): Promise<GuestRow> {
  const { data, error } = await supabase.rpc('set_guest_problematic', {
    _id: id,
    _is_problematic: isProblematic,
    _note: note,
  });
  if (error) throw wrapErr(error);
  return data;
}

/**
 * Counts the rows that block a guest delete (FK RESTRICT on reservations
 * and ledger_entries). Used to produce a helpful error message — the user
 * may have already deleted the reservation but orphaned ledger entries
 * (with reservation_id = NULL) still keep the guest pinned.
 */
export async function countGuestReferences(
  id: string,
): Promise<{ reservations: number; ledgerEntries: number }> {
  const [r, l] = await Promise.all([
    supabase
      .from('reservations')
      .select('id', { count: 'exact', head: true })
      .eq('guest_id', id),
    supabase
      .from('ledger_entries')
      .select('id', { count: 'exact', head: true })
      .eq('guest_id', id),
  ]);
  return {
    reservations: r.count ?? 0,
    ledgerEntries: l.count ?? 0,
  };
}

/** Deletes a guest. Only SUPER_ADMIN is permitted per RLS. */
export async function deleteGuest(id: string): Promise<void> {
  const { error } = await supabase.from('guests').delete().eq('id', id);
  if (!error) return;

  // FK violation: figure out exactly what's blocking so the user knows what to fix.
  if (error.code === '23503') {
    const refs = await countGuestReferences(id).catch(() => null);
    if (refs) {
      const parts: string[] = [];
      if (refs.reservations > 0) parts.push(`${refs.reservations} rezervasyon`);
      if (refs.ledgerEntries > 0) parts.push(`${refs.ledgerEntries} cari hareket`);
      if (parts.length > 0) {
        throw new Error(
          `Bu misafire bağlı ${parts.join(' ve ')} bulunduğu için silinemez. Önce ilgili kayıtları kaldırın.`,
        );
      }
    }
    throw new Error(
      'Bu misafir başka kayıtlara bağlı olduğu için silinemez. Önce bağlı kayıtları kaldırın.',
    );
  }

  throw wrapErr(error);
}

/**
 * Cascade delete: soft-deletes every reservation + ledger entry tied to
 * the guest (each lands in Çöp Kutusu), then hard-deletes the guest.
 *
 * Note: guests aren't in trash scope, so the guest goes away permanently.
 * Restoring the cascaded ledgers/reservations later will fail because
 * their guest_id FK points to a row that no longer exists.
 *
 * Aborts on first sub-delete failure (no transaction wrapping — each soft
 * delete is its own RPC call). Re-running is safe; already-deleted rows
 * are skipped automatically.
 */
export async function cascadeDeleteGuest(id: string): Promise<void> {
  const [ledgerRes, resvRes] = await Promise.all([
    supabase.from('ledger_entries').select('id').eq('guest_id', id),
    supabase.from('reservations').select('id').eq('guest_id', id),
  ]);
  if (ledgerRes.error) throw new Error(`Cari hareketler okunamadı: ${ledgerRes.error.message}`);
  if (resvRes.error) throw new Error(`Rezervasyonlar okunamadı: ${resvRes.error.message}`);

  for (const row of ledgerRes.data ?? []) {
    await softDeleteEntity('ledger_entries', row.id);
  }
  for (const row of resvRes.data ?? []) {
    await softDeleteEntity('reservations', row.id);
  }

  // Final hard delete of the guest itself.
  await deleteGuest(id);
}
