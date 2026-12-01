import { useEffect, useState } from 'react';
import {
  deviceMutesIO,
  NOTIFICATION_EVENT_LABELS,
  NOTIFICATION_EVENT_HINTS,
  eventsForRole,
  type NotificationEventType,
} from '@/lib/queries/notification_preferences';
import { loadDeviceMutes, saveDeviceMutes, withEvent } from '@/lib/deviceMutes';
import { useAuth } from '@/hooks/useAuth';
import { Card } from '@/components/ui/Card';

/**
 * Per-device notification toggles, shown as a card on the Profil page (moved
 * here from the old bell-icon modal). Each row is an event type the push
 * pipeline supports.
 *
 * The switches belong to THIS device (migration 148): what is kept is the list
 * of events switched off here — on this device's push subscription row, which
 * is what send-push reads, and in the browser's own storage, which is what
 * brings the switches back after a logout. The first time, a device starts
 * from the account's old switches. The rules are in src/lib/deviceMutes.ts.
 *
 * The switches decide what pops up on this device only; the Bildirimler list
 * shows every event the role receives, whatever is switched off.
 *
 * Only the events this role can actually receive a push for are shown (mirrors
 * the trigger recipient lists).
 *
 * `bare` renders the content without the outer Card, so it can share a single
 * card with the push-enable section on the Profil page.
 */
export function NotificationSettingsCard({ bare = false }: { bare?: boolean }) {
  /** The events switched OFF on this device; null while loading. */
  const [mutes, setMutes] = useState<string[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  /** Per-event row spinner so toggles feel responsive without a global lock. */
  const [savingKey, setSavingKey] = useState<NotificationEventType | null>(null);
  const { profile, user } = useAuth();
  const userId = user?.id;
  const visibleEventTypes = eventsForRole(profile?.role);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    loadDeviceMutes(deviceMutesIO(userId))
      .then((list) => {
        if (!cancelled) setMutes(list);
      })
      .catch((e) => {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : 'Tercihler yüklenemedi');
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const toggle = async (event_type: NotificationEventType) => {
    if (!mutes || savingKey || !userId) return;
    const turnOn = mutes.includes(event_type);
    const next = withEvent(mutes, event_type, turnOn);
    // Optimistic flip so the switch responds instantly.
    setMutes(next);
    setSavingKey(event_type);
    setSaveError(null);
    try {
      await saveDeviceMutes(deviceMutesIO(userId), next);
    } catch (err) {
      // Revert on failure.
      setMutes(mutes);
      setSaveError(err instanceof Error ? err.message : 'Tercih kaydedilemedi.');
    } finally {
      setSavingKey(null);
    }
  };

  const content = (
    <>
      <h2 className="text-lg font-semibold text-stone-900 dark:text-stone-100">
        Bildirim Ayarları
      </h2>
      <p className="mt-1 text-sm text-stone-600 dark:text-stone-300">
        Hangi olaylar için bu cihaza anlık bildirim gönderileceğini seçin.
        Seçimleriniz yalnızca bu cihaz için geçerlidir; Bildirimler listesi her
        zaman tüm olayları gösterir.
      </p>

      {loadError && (
        <p className="mt-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-400">
          {loadError}
        </p>
      )}

      {!loadError && mutes === null && (
        <p className="mt-3 text-sm text-stone-600 dark:text-stone-300">Yükleniyor…</p>
      )}

      {mutes &&
        (visibleEventTypes.length === 0 ? (
          <p className="mt-3 text-sm text-stone-600 dark:text-stone-300">
            Rolünüz için yapılandırılabilir bir bildirim yok.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-stone-200 dark:divide-stone-700">
            {visibleEventTypes.map((key) => {
              const enabled = !mutes.includes(key);
              const busy = savingKey === key;
              return (
                <li key={key} className="flex items-start justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-stone-900 dark:text-stone-100">
                      {NOTIFICATION_EVENT_LABELS[key]}
                    </p>
                    <p className="text-xs text-stone-500 dark:text-stone-400">
                      {NOTIFICATION_EVENT_HINTS[key]}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    aria-label={NOTIFICATION_EVENT_LABELS[key]}
                    onClick={() => toggle(key)}
                    disabled={busy}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-60 ${
                      enabled ? 'bg-emerald-600' : 'bg-stone-300 dark:bg-stone-600'
                    }`}
                  >
                    <span
                      className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                        enabled ? 'translate-x-5' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </li>
              );
            })}
          </ul>
        ))}

      {saveError && (
        <p className="mt-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-400">
          {saveError}
        </p>
      )}
    </>
  );

  return bare ? content : <Card>{content}</Card>;
}
