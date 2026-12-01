// HomeGuru PMS — send-push Edge Function.
//
// POST /functions/v1/send-push
// Auth: requires the project's service_role key in the Authorization header
//       (DB triggers via pg_net + the app's own admin code can call this).
//
// Body shape:
//   {
//     "user_ids"?:   string[],          // explicit recipient list
//     "roles"?:      string[],          // OR resolve recipients by staff role
//     "title":       string,            // required
//     "body"?:       string,
//     "url"?:        string,
//     "kind":        'issue' | 'payment' | 'reservation' | 'system',
//     "event_type"?: string,            // fine-grained key for opt-in filter
//                                        // (matches notification_preferences)
//     "data"?:       Record<string, unknown>
//   }
//
// What it does:
//   1. Resolve recipients from user_ids + roles (deduped).
//   2. Insert a row into `notifications` — the in-app Bildirimler list — for
//      EVERY recipient. The list shows everything a role receives.
//   3. Look up the recipients' push_subscriptions (one row per device).
//   4. Decide per DEVICE whether it gets the pop-up (migration 148):
//        - the device has its own list (muted_events is an array): it is
//          skipped when the event is in that list;
//        - it has none yet (NULL — it has not opened the new app): the
//          account's old switch in notification_preferences (052) decides.
//   5. Send Web Push to each remaining device in parallel via VAPID.
//   6. Delete subscriptions the push service rejects with 404/410 (gone).
//
// tests/sendPush.check.mjs loads THIS file and calls the handler below; it is
// the only automated check on it (supabase/ is outside typecheck and lint).

import { createClient } from 'npm:@supabase/supabase-js@2';
import webPush from 'npm:web-push@3.6.7';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const VAPID_SUBJECT = Deno.env.get('VAPID_SUBJECT')!;
const VAPID_PUBLIC_KEY = Deno.env.get('VAPID_PUBLIC_KEY')!;
const VAPID_PRIVATE_KEY = Deno.env.get('VAPID_PRIVATE_KEY')!;
// Shared secret that only the DB pipeline (via Vault) knows. When set, callers
// must present a matching `x-push-secret` header — closes the "any Bearer token
// works" gap where any authenticated user / the public anon key could invoke
// this. Left optional so the fix rolls out without a breakage gap (migration
// 130 / SETUP.md §8a); set it to activate enforcement.
const PUSH_SECRET = Deno.env.get('PUSH_SECRET');
if (!PUSH_SECRET) {
  console.warn(
    '[send-push] PUSH_SECRET not set — x-push-secret enforcement is OFF; ' +
      'any valid project Bearer token can invoke this. See SETUP.md §8a.',
  );
}

webPush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

/** Constant-time string compare so a mismatch can't be timed out byte by byte. */
function safeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

interface SendPushBody {
  user_ids?: string[];
  roles?: string[];
  title: string;
  body?: string;
  url?: string;
  kind: 'issue' | 'payment' | 'reservation' | 'system';
  /** Fine-grained event key — matches notification_preferences.event_type. */
  event_type?: string;
  data?: Record<string, unknown>;
}

/** One device: a row of push_subscriptions. */
interface DeviceRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  /** Migration 148. Absent on a database that does not have it yet. */
  muted_events?: string[] | null;
}

/**
 * Whether a device sits this event out (migration 148).
 *
 *  - muted_events is an array: the device's OWN, complete list of switched-off
 *    events. It alone decides — [] means everything is on — and the account
 *    switch is not consulted.
 *  - anything else (NULL, or no such column before 148): the device has no
 *    list of its own yet and follows the account switch, exactly as every
 *    device did before 148. That keeps a phone still running the old app
 *    working: its switches write notification_preferences.
 */
function isMuted(device: DeviceRow, eventType: string, accountOff: Set<string>): boolean {
  if (Array.isArray(device.muted_events)) return device.muted_events.includes(eventType);
  return accountOff.has(device.user_id);
}

Deno.serve(async (req) => {
  // Layer 1 — the gateway already validated the Bearer is a signed JWT for THIS
  // project, so we only sanity-check the header shape here. This alone is NOT a
  // real boundary: the public anon key (in the client bundle) and any user's JWT
  // both pass it — hence layer 2 below.
  const auth = req.headers.get('Authorization');
  if (!auth?.startsWith('Bearer ')) {
    return new Response('Unauthorized', { status: 401 });
  }

  // Layer 2 — the real boundary: the caller must know the shared secret that
  // only the DB pipeline holds (Vault → x-push-secret header, migration 130).
  // Key-format-agnostic, so it sidesteps the legacy-JWT vs sb_secret_ trap that
  // made service-role equality fragile. Enforced only when PUSH_SECRET is
  // configured, so enabling it is a deliberate, gap-free switch.
  if (PUSH_SECRET) {
    const provided = req.headers.get('x-push-secret');
    if (!provided || !safeEqual(provided, PUSH_SECRET)) {
      return new Response('Forbidden', { status: 403 });
    }
  }

  let payload: SendPushBody;
  try {
    payload = await req.json();
  } catch {
    return new Response('Invalid JSON', { status: 400 });
  }
  if (!payload.title || !payload.kind) {
    return new Response('Missing title/kind', { status: 400 });
  }

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });

  // Resolve recipients.
  const recipientSet = new Set<string>(payload.user_ids ?? []);
  if (payload.roles && payload.roles.length > 0) {
    const { data: rows } = await supabase
      .from('staff_profiles')
      .select('user_id')
      .in('role', payload.roles);
    for (const r of rows ?? []) recipientSet.add(r.user_id);
  }
  const recipients = [...recipientSet];

  if (recipients.length === 0) {
    return Response.json({ sent: 0, reason: 'no recipients' });
  }

  // The account-level switches (migration 052): who has an explicit
  // enabled=false row for this event. Missing rows mean "enabled". Since 148
  // this no longer removes anyone from the recipients — it only decides for a
  // DEVICE that has no list of its own yet (isMuted above).
  const accountOff = new Set<string>();
  if (payload.event_type) {
    const { data: prefs } = await supabase
      .from('notification_preferences')
      .select('user_id, enabled')
      .eq('event_type', payload.event_type)
      .in('user_id', recipients);
    for (const p of prefs ?? []) {
      if (p.enabled === false) accountOff.add(p.user_id);
    }
  }

  // The Bildirimler list (one row per recipient). Everyone the event is for
  // gets the row, whatever their switches say: the switches decide what pops
  // up on a device, not what the list shows (owner decision, 2026-10-07).
  await supabase.from('notifications').insert(
    recipients.map((uid) => ({
      user_id: uid,
      title: payload.title,
      body: payload.body ?? null,
      url: payload.url ?? null,
      kind: payload.kind,
      event_type: payload.event_type ?? null,
      data: payload.data ?? null,
    })),
  );

  // The recipients' devices. select('*') on purpose: naming muted_events here
  // would make this query fail — and stop every push — on a database that does
  // not have migration 148 yet. Without the column every device simply has no
  // list of its own.
  const { data: subs, error: subsErr } = await supabase
    .from('push_subscriptions')
    .select('*')
    .in('user_id', recipients);

  if (subsErr) {
    return new Response(`subs lookup failed: ${subsErr.message}`, { status: 500 });
  }
  if (!subs || subs.length === 0) {
    return Response.json({ sent: 0, reason: 'no subscriptions' });
  }

  // Per device: which of them get the pop-up. A push with no event_type is not
  // something a switch exists for, so nothing is filtered.
  const eventType = payload.event_type;
  const devices = subs as DeviceRow[];
  const targets = eventType
    ? devices.filter((device) => !isMuted(device, eventType, accountOff))
    : devices;
  if (targets.length === 0) {
    return Response.json({ sent: 0, reason: 'all muted', muted: devices.length });
  }

  // Build the push payload. `tag` collapses repeat notifications of the same
  // kind+entity so a flurry of triggers doesn't stack 10 banners.
  const tag =
    payload.data && typeof payload.data === 'object' && 'id' in payload.data
      ? `${payload.kind}:${String((payload.data as Record<string, unknown>).id)}`
      : payload.kind;
  const pushPayload = JSON.stringify({
    title: payload.title,
    body: payload.body,
    url: payload.url,
    tag,
  });

  const expiredSubIds: string[] = [];
  let successCount = 0;

  await Promise.allSettled(
    targets.map(async (sub) => {
      try {
        await webPush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          pushPayload,
        );
        successCount++;
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          // Subscription is gone (user uninstalled / browser purged).
          expiredSubIds.push(sub.id);
        }
        console.warn('[send-push] failed', sub.endpoint, status, err);
      }
    }),
  );

  if (expiredSubIds.length > 0) {
    await supabase.from('push_subscriptions').delete().in('id', expiredSubIds);
  }

  return Response.json({
    sent: successCount,
    total: targets.length,
    muted: devices.length - targets.length,
    expired: expiredSubIds.length,
  });
});
