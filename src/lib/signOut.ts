import { supabase } from '@/lib/supabase';
import { getCurrentSubscription } from '@/lib/push';

/**
 * Signing out.
 *
 * 'local' ends the session on THIS device only; the account's other devices
 * stay logged in. 'global' ends every session of the account, on every device.
 *
 * supabase-js defaults to 'global' when signOut() is called with no scope —
 * that default is why logging out on a computer used to log the phone out too.
 * Nothing in the app may call supabase.auth.signOut() directly: go through
 * signOutThisDevice() / signOutEverywhere(), which always name the scope.
 */
export type SignOutScope = 'local' | 'global';

/** The part of a browser PushSubscription the sign-out needs. */
export interface DevicePush {
  endpoint: string;
  unsubscribe?: () => Promise<boolean>;
}

export interface SignOutSteps {
  /**
   * Deletes this browser's push_subscriptions row and returns the browser
   * subscription it belonged to; null when this browser has none. Throws when
   * the row could not be deleted.
   */
  removePushRow: () => Promise<DevicePush | null>;
  /** Tears down the browser's own subscription. */
  dropBrowserPush: (subscription: DevicePush) => Promise<void>;
  /** Ends the session. Throws when the server did not accept it. */
  endSession: (scope: SignOutScope) => Promise<void>;
}

/** How long the browser gets to drop its subscription before the sign-out goes on without it. */
export const DROP_TIMEOUT_MS = 5000;

/** Resolves when `work` settles or after `ms`, whichever comes first. Never rejects. */
function settledWithin(work: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    const finish = () => {
      clearTimeout(timer);
      resolve();
    };
    work.then(finish, finish);
  });
}

/**
 * The sign-out sequence. The order is the point:
 *
 *   1. This device's push row is deleted while there is still a session to
 *      delete it with (the row is own-rows RLS). A failure stops here, so the
 *      user is never logged out of a device that goes on receiving the
 *      account's notifications — and nothing has been changed yet.
 *   2. The browser drops its own subscription. Best effort and capped: a
 *      browser that refuses or never answers must not keep anyone logged in.
 *   3. The session is ended. A failure is an error for the caller to show.
 */
export async function runSignOut(
  scope: SignOutScope,
  steps: SignOutSteps,
  options: { dropTimeoutMs?: number } = {},
): Promise<void> {
  const subscription = await steps.removePushRow();
  if (subscription) {
    await settledWithin(
      // The wrapper turns a synchronous throw into a rejection too.
      (async () => steps.dropBrowserPush(subscription))(),
      options.dropTimeoutMs ?? DROP_TIMEOUT_MS,
    );
  }
  await steps.endSession(scope);
}

const RETRY = 'İnternet bağlantınızı kontrol edip tekrar deneyin.';

const steps: SignOutSteps = {
  async removePushRow() {
    // getCurrentSubscription(), not unsubscribeFromPush(): that one awaits
    // serviceWorker.ready, which never resolves when no service worker is
    // registered — the sign-out would hang.
    const subscription = await getCurrentSubscription();
    if (!subscription) return null;
    const { error, status } = await supabase
      .from('push_subscriptions')
      .delete()
      .eq('endpoint', subscription.endpoint);
    // 401: the session itself is no longer accepted, so the row cannot be
    // deleted by anyone on this device — and refusing to log out would trap the
    // user. Go on: dropping the browser subscription (step 2) is what stops the
    // notifications, and the server removes the dead row on its next send.
    if (error && status !== 401) {
      throw new Error(
        `Çıkış yapılamadı: bu cihazın bildirim aboneliği kaldırılamadı. ${RETRY} (${error.message})`,
      );
    }
    return subscription;
  },
  async dropBrowserPush(subscription) {
    await subscription.unsubscribe?.();
  },
  async endSession(scope) {
    // supabase-js already treats "the server no longer knows this session"
    // (401 / 403 / 404) as signed out and clears the device; what comes back
    // as an error here is a real failure, with the session still in place.
    const { error } = await supabase.auth.signOut({ scope });
    if (error) throw new Error(`Çıkış yapılamadı. ${RETRY} (${error.message})`);
  },
};

/** Çıkış Yap: this device only, and this device stops receiving notifications. */
export function signOutThisDevice(): Promise<void> {
  return runSignOut('local', steps);
}

/** After a password change: every device of the account. */
export function signOutEverywhere(): Promise<void> {
  return runSignOut('global', steps);
}
