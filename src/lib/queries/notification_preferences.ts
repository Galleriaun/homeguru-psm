import { supabase } from '@/lib/supabase';
import { getCurrentSubscription } from '@/lib/push';
import {
  deviceStore,
  normalizeMutes,
  readLocalMutes,
  writeLocalMutes,
  type DeviceMutesIO,
  type KeyValueStore,
} from '@/lib/deviceMutes';
import type { Role } from '@/types/database';

/**
 * The set of event keys the ring-icon settings modal toggles. Must stay in
 * sync with the CHECK constraint on notification_preferences.event_type
 * (migration 052) and the literals the DB triggers pass to _send_push_async
 * (migration 053).
 */
export type NotificationEventType =
  | 'new_issue'
  | 'payment_unconfirmed'
  | 'pending_approval'
  | 'pending_google_reservation'
  | 'new_reservation'
  | 'reservation_changed'
  | 'reservation_auto_completed'
  | 'salary_auto_paid'
  | 'upcoming_reservation_2d';

export const NOTIFICATION_EVENT_TYPES: readonly NotificationEventType[] = [
  'new_issue',
  'payment_unconfirmed',
  'pending_approval',
  'pending_google_reservation',
  'new_reservation',
  'reservation_changed',
  'upcoming_reservation_2d',
  'reservation_auto_completed',
  'salary_auto_paid',
] as const;

/** Human-readable Turkish labels shown in the settings modal. */
export const NOTIFICATION_EVENT_LABELS: Record<NotificationEventType, string> = {
  new_issue: 'Yeni sorun bildirimi',
  payment_unconfirmed: 'Onay bekleyen tahsilat',
  pending_approval: 'Onay bekleyen gider / kasa hareketi',
  pending_google_reservation: 'Yeni Google takvim rezervasyonu',
  new_reservation: 'Yeni rezervasyon',
  reservation_changed: 'Rezervasyon değişikliği (gün / tutar)',
  upcoming_reservation_2d: 'Yaklaşan rezervasyon (2 gün önce)',
  reservation_auto_completed: 'Rezervasyon otomatik tamamlandı',
  salary_auto_paid: 'Otomatik maaş ödemesi',
};

/** Short helper line under each toggle. Optional cosmetic detail. */
export const NOTIFICATION_EVENT_HINTS: Record<NotificationEventType, string> = {
  new_issue: 'Bir personel yeni sorun bildirdiğinde.',
  payment_unconfirmed: 'Onay bekleyen yeni bir tahsilat girildiğinde.',
  pending_approval: 'Yetkili olmayan bir personel gider veya kasa hareketi gönderdiğinde.',
  pending_google_reservation: 'Google Takvim\'e dışarıdan (örn. Meta AI) yeni rezervasyon eklendiğinde.',
  new_reservation: 'Sisteme yeni bir rezervasyon eklendiğinde.',
  reservation_changed: 'Bir rezervasyonun tarihi veya tutarı değiştirildiğinde.',
  upcoming_reservation_2d: 'Bir rezervasyonun girişine 2 gün kala.',
  reservation_auto_completed: 'Sistem bir rezervasyonu otomatik tamamladığında.',
  salary_auto_paid: 'Sistem otomatik maaş ödemesi yaptığında.',
};

/**
 * Which staff roles actually RECEIVE each event's push, by RAW role — mirrors the
 * trigger recipient lists (migrations 070 / 072 / 114 / 115). The settings modal
 * uses this to show a role only the toggles it can act on. KEEP IN SYNC WITH THE DB.
 */
export const EVENT_RECIPIENT_ROLES: Record<NotificationEventType, Role[]> = {
  new_issue: ['SUPER_ADMIN', 'PROPERTY_MANAGER', 'YONETICI_BORNOVA', 'TEKNIK_PERSONEL'],
  payment_unconfirmed: ['SUPER_ADMIN', 'PROPERTY_MANAGER', 'YONETICI_BORNOVA'],
  pending_approval: ['SUPER_ADMIN'],
  pending_google_reservation: ['SUPER_ADMIN'],
  new_reservation: ['SUPER_ADMIN', 'PROPERTY_MANAGER', 'YONETICI_BORNOVA', 'PERSONEL_BORNOVA', 'RECEPTION', 'HOUSEKEEPING', 'YETKILI'],
  reservation_changed: ['SUPER_ADMIN', 'PROPERTY_MANAGER', 'YONETICI_BORNOVA'],
  reservation_auto_completed: ['SUPER_ADMIN', 'PROPERTY_MANAGER', 'YONETICI_BORNOVA'],
  salary_auto_paid: ['SUPER_ADMIN'],
  upcoming_reservation_2d: ['SUPER_ADMIN', 'PROPERTY_MANAGER', 'YONETICI_BORNOVA', 'PERSONEL_BORNOVA', 'RECEPTION', 'HOUSEKEEPING', 'YETKILI'],
};

/** Event types the given (raw) role can actually receive — drives the role-aware
 *  settings modal so no one sees a toggle for a push they'll never get. */
export function eventsForRole(role: Role | undefined): NotificationEventType[] {
  if (!role) return [];
  return NOTIFICATION_EVENT_TYPES.filter((k) => EVENT_RECIPIENT_ROLES[k].includes(role));
}

/**
 * Load this ACCOUNT's per-event switches (notification_preferences, 052).
 * Returns a fully-populated map: any event type without an explicit row
 * defaults to enabled=true (matches the Edge Function's logic in send-push).
 *
 * Since migration 148 the switches on screen belong to the device, and nothing
 * in the app writes this table any more. It is still read for two reasons: it
 * is what a device starts from the first time, and it is what a device that
 * has not opened this version yet keeps following.
 */
export async function listNotificationPreferences(): Promise<
  Record<NotificationEventType, boolean>
> {
  const defaults: Record<NotificationEventType, boolean> = {
    new_issue: true,
    payment_unconfirmed: true,
    pending_approval: true,
    pending_google_reservation: true,
    new_reservation: true,
    reservation_changed: true,
    upcoming_reservation_2d: true,
    reservation_auto_completed: true,
    salary_auto_paid: true,
  };
  const { data, error } = await supabase
    .from('notification_preferences')
    .select('event_type, enabled');
  if (error) throw new Error(error.message);
  for (const row of data ?? []) {
    if (row.event_type in defaults) {
      defaults[row.event_type as NotificationEventType] = row.enabled;
    }
  }
  return defaults;
}

/**
 * The real reads and writes behind loadDeviceMutes() / saveDeviceMutes() in
 * src/lib/deviceMutes.ts, for the signed-in user on this browser.
 *
 * The device's row is found by this browser's push endpoint. RLS is own-rows
 * (050), so a row another user left under the same endpoint is simply not
 * there: it is neither read nor written.
 */
export function deviceMutesIO(
  userId: string,
  store: KeyValueStore | null = deviceStore(),
): DeviceMutesIO {
  return {
    endpoint: async () => (await getCurrentSubscription())?.endpoint ?? null,
    loadRow: async (endpoint) => {
      const { data, error } = await supabase
        .from('push_subscriptions')
        .select('muted_events')
        .eq('endpoint', endpoint)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data ? { mutes: normalizeMutes(data.muted_events) } : null;
    },
    saveRow: async (endpoint, mutes) => {
      const { data, error } = await supabase
        .from('push_subscriptions')
        .update({ muted_events: mutes })
        .eq('endpoint', endpoint)
        .select('id');
      if (error) throw new Error(error.message);
      return (data?.length ?? 0) > 0;
    },
    accountOff: async () => {
      const account = await listNotificationPreferences();
      return NOTIFICATION_EVENT_TYPES.filter((event) => !account[event]);
    },
    readLocal: () => readLocalMutes(store, userId),
    writeLocal: (mutes) => {
      writeLocalMutes(store, userId, mutes);
    },
  };
}
