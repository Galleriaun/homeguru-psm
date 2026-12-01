// Fixture: the send-push Edge Function — who gets a pop-up, who gets a row in
// the Bildirimler list.
//
// This loads the REAL supabase/functions/send-push/index.ts and calls the
// handler it registers; only Deno and its two imports are stand-ins (see
// tests/support/edgeDeps.mjs). It is the only automated check on that file:
// supabase/ is outside typecheck and lint, and there is no Deno to run it on.
//
// The rules (migration 148):
//   - the Bildirimler list gets a row for EVERY recipient;
//   - the pop-up is decided per DEVICE: a device with its own list
//     (push_subscriptions.muted_events is an array) is skipped when the event
//     is in it; a device without one (NULL) follows the account's old switch
//     in notification_preferences.
// Run: node tests/sendPush.check.mjs
import { createHarness, id } from './support/harness.mjs';
import { world, reset, loadFunction } from './support/edgeDeps.mjs';

const { ok, eq, doneWhenIdle } = createHarness('sendPush');

const FILE = new URL('../supabase/functions/send-push/index.ts', import.meta.url).href;
const ENV = {
  SUPABASE_URL: 'http://127.0.0.1:1',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-fixture',
  VAPID_SUBJECT: 'mailto:fixture@localhost',
  VAPID_PUBLIC_KEY: 'vapid-public',
  VAPID_PRIVATE_KEY: 'vapid-private',
};
const handler = await loadFunction(FILE, ENV);

async function call(body, headers = { Authorization: 'Bearer service-role-fixture' }, on = handler) {
  const response = await on(
    new Request('http://127.0.0.1/functions/v1/send-push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON — the caller looks at text */
  }
  return { status: response.status, json, text };
}

// ───── people and devices ─────
const ANA = id(1); // manager, two devices
const BORA = id(2); // manager, one device
const CAN = id(3); // manager, no device at all
const DENIZ = id(4); // reception — not a recipient of the events below
const staff = [
  { user_id: ANA, role: 'PROPERTY_MANAGER' },
  { user_id: BORA, role: 'PROPERTY_MANAGER' },
  { user_id: CAN, role: 'PROPERTY_MANAGER' },
  { user_id: DENIZ, role: 'RECEPTION' },
];
const device = (n, user_id, muted_events) => ({
  id: id(100 + n),
  user_id,
  endpoint: `https://push.invalid/${n}`,
  p256dh: `p${n}`,
  auth: `a${n}`,
  user_agent: 'fixture',
  ...(muted_events === undefined ? {} : { muted_events }),
});
const EVENT = {
  roles: ['PROPERTY_MANAGER'],
  title: 'Yeni rezervasyon',
  body: 'Oda 101',
  url: '/reservations/1',
  kind: 'reservation',
  event_type: 'new_reservation',
  data: { id: 'r1' },
};
const pushedTo = () => world.pushes.map((p) => p.endpoint.replace('https://push.invalid/', '')).sort().join(',');
const listedFor = () =>
  (world.tables.notifications ?? []).map((row) => row.user_id).sort().join(',');
const names = (...ids) => [...ids].sort().join(',');

// ═════ what must hold before and after 148 ═════

{
  // The request itself.
  reset({ staff_profiles: staff });
  const noAuth = await call(EVENT, {});
  eq(noAuth.status, 401, 'a request with no Authorization header is refused (401)');
  const noTitle = await call({ kind: 'system' });
  eq(noTitle.status, 400, 'a request with no title is refused (400)');
  const badJson = await call('{not json');
  eq(badJson.status, 400, 'a body that is not JSON is refused (400)');
  eq(world.pushes.length, 0, 'none of those sent anything');
}
{
  // Devices that have no list of their own: everyone with the role gets it.
  reset({
    staff_profiles: staff,
    push_subscriptions: [device(1, ANA, null), device(2, ANA, null), device(3, BORA, null), device(9, DENIZ, null)],
  });
  const r = await call(EVENT);
  eq(r.status, 200, 'legacy devices: the call succeeds');
  eq(pushedTo(), '1,2,3', 'legacy devices: every device of every recipient gets the pop-up, nobody else\'s');
  eq(r.json?.sent, 3, 'legacy devices: sent = 3');
  eq(listedFor(), names(ANA, BORA, CAN), 'legacy devices: one Bildirimler row per recipient, with or without a device');
  const row = world.tables.notifications[0];
  ok(
    row.title === EVENT.title && row.body === EVENT.body && row.url === EVENT.url &&
      row.kind === 'reservation' && row.event_type === 'new_reservation',
    'the Bildirimler row carries title, body, url, kind and event_type',
  );
  const p = world.pushes[0];
  ok(
    p.payload.title === EVENT.title && p.payload.body === EVENT.body && p.payload.url === EVENT.url &&
      p.payload.tag === 'reservation:r1' && p.keys.p256dh === 'p1' && p.keys.auth === 'a1',
    'the pop-up carries title, body, url, the kind:id tag, and the device\'s keys',
  );
}
{
  // The account switch still rules a device that has no list of its own.
  reset({
    staff_profiles: staff,
    notification_preferences: [
      { user_id: ANA, event_type: 'new_reservation', enabled: false },
      { user_id: BORA, event_type: 'new_issue', enabled: false }, // another event: irrelevant here
      { user_id: BORA, event_type: 'new_reservation', enabled: true },
    ],
    push_subscriptions: [device(1, ANA, null), device(2, ANA, null), device(3, BORA, null)],
  });
  await call(EVENT);
  eq(pushedTo(), '3', 'a device with no list of its own follows the account switch: off for the account → no pop-up');
}
{
  // A database that does not have migration 148 yet: no muted_events column.
  reset({
    staff_profiles: staff,
    notification_preferences: [{ user_id: ANA, event_type: 'new_reservation', enabled: false }],
    push_subscriptions: [device(1, ANA), device(3, BORA)],
  });
  world.missingColumns = { push_subscriptions: ['muted_events'] };
  const r = await call(EVENT);
  eq(r.status, 200, 'without migration 148 the function still answers 200');
  eq(pushedTo(), '3', 'without migration 148 it behaves as before: the account switch decides');
}
{
  // No event_type: nothing is filtered.
  reset({
    staff_profiles: staff,
    notification_preferences: [{ user_id: ANA, event_type: 'new_reservation', enabled: false }],
    push_subscriptions: [device(1, ANA, ['new_reservation']), device(3, BORA, null)],
  });
  await call({ roles: ['PROPERTY_MANAGER'], title: 'Duyuru', kind: 'system' });
  eq(pushedTo(), '1,3', 'a push with no event_type goes to every device, whatever the switches say');
  eq(listedFor(), names(ANA, BORA, CAN), 'and is listed for every recipient');
  eq(world.pushes[0].payload.tag, 'system', 'with no data.id the tag is the kind alone');
}
{
  // Recipients: explicit ids and roles together, each person once.
  reset({ staff_profiles: staff, push_subscriptions: [device(1, ANA, null), device(9, DENIZ, null)] });
  await call({ ...EVENT, user_ids: [DENIZ, ANA] });
  eq(listedFor(), names(ANA, BORA, CAN, DENIZ), 'user_ids and roles are merged without duplicates');
  eq(pushedTo(), '1,9', 'and their devices are pushed once each');
}
{
  reset({ staff_profiles: staff });
  const none = await call({ ...EVENT, roles: ['HOUSEKEEPING'] });
  eq(none.json?.reason, 'no recipients', 'a role nobody has: "no recipients"');
  eq(listedFor(), '', 'and nothing is listed');
  const noDevice = await call(EVENT);
  eq(noDevice.json?.reason, 'no subscriptions', 'recipients without any device: "no subscriptions"');
  eq(listedFor(), names(ANA, BORA, CAN), 'they are still listed');
}
{
  // Dead endpoints are cleaned up; other failures are not.
  reset({
    staff_profiles: staff,
    push_subscriptions: [device(1, ANA, null), device(2, ANA, null), device(3, BORA, null), device(4, CAN, null)],
  });
  world.pushStatus = { 'https://push.invalid/1': 410, 'https://push.invalid/2': 404, 'https://push.invalid/3': 500 };
  const r = await call(EVENT);
  eq(r.json?.sent, 1, 'three of four deliveries fail: sent = 1');
  eq(r.json?.expired, 2, 'expired counts the 410 and the 404');
  eq(
    world.tables.push_subscriptions.map((s) => s.endpoint.slice(-1)).sort().join(','),
    '3,4',
    'the 410 and 404 subscriptions are deleted; the 500 one is kept',
  );
}

// ═════ what 148 changes ═════

{
  // One person, two devices, one of them switched off for this event.
  reset({
    staff_profiles: staff,
    push_subscriptions: [
      device(1, ANA, ['new_reservation']), // the computer: off
      device(2, ANA, ['new_issue']), // the phone: this event is on
      device(3, BORA, []),
    ],
  });
  const r = await call(EVENT);
  eq(pushedTo(), '2,3', 'PER DEVICE: the device that switched the event off is skipped, the same person\'s other device is not');
  eq(r.json?.sent, 2, 'sent counts the devices actually pushed');
  eq(r.json?.total, 2, 'total counts the devices attempted');
  eq(listedFor(), names(ANA, BORA, CAN), 'the Bildirimler list still has the event for everyone');
  await call({ ...EVENT, event_type: 'new_issue', kind: 'issue' });
  eq(
    world.pushes.slice(2).map((p) => p.endpoint.slice(-1)).sort().join(','),
    '1,3',
    'another event flips it: the list is per event',
  );
}
{
  // The device's own list wins over the account's old switch — both ways.
  reset({
    staff_profiles: staff,
    notification_preferences: [
      { user_id: ANA, event_type: 'new_reservation', enabled: false },
      { user_id: BORA, event_type: 'new_reservation', enabled: true },
    ],
    push_subscriptions: [
      device(1, ANA, ['new_issue']), // own list, this event on → pop-up although the account says off
      device(2, ANA, []), // own EMPTY list = everything on → pop-up
      device(3, BORA, ['new_reservation']), // own list, off → no pop-up although the account says on
      device(4, ANA, null), // no list → the account's "off" still applies
    ],
  });
  await call(EVENT);
  eq(pushedTo(), '1,2', 'a device with its own list ignores the account switch; an empty list means everything on; NULL still follows the account');
}
{
  // The Bildirimler list: everyone, whatever any switch says.
  reset({
    staff_profiles: staff,
    notification_preferences: [{ user_id: CAN, event_type: 'new_reservation', enabled: false }],
    push_subscriptions: [device(1, ANA, ['new_reservation']), device(2, ANA, ['new_reservation'])],
  });
  const r = await call(EVENT);
  eq(
    listedFor(),
    names(ANA, BORA, CAN),
    'LIST: a row for everyone — the account that switched it off (Can), and the person whose every device is off (Ana)',
  );
  eq(pushedTo(), '', 'nobody gets a pop-up when every device has it off');
  eq(r.json?.sent, 0, 'sent = 0');
  eq(r.json?.reason, 'all muted', 'and the reason says so');
}
{
  // Everyone opted out at account level, devices without a list: listed, not pushed.
  reset({
    staff_profiles: [{ user_id: ANA, role: 'PROPERTY_MANAGER' }],
    notification_preferences: [{ user_id: ANA, event_type: 'new_reservation', enabled: false }],
    push_subscriptions: [device(1, ANA, null)],
  });
  const r = await call(EVENT);
  eq(listedFor(), names(ANA), 'LIST: the old "all opted out" case now writes the row');
  eq(pushedTo(), '', 'and still sends no pop-up');
  eq(r.json?.sent, 0, 'sent = 0');
}
{
  // A muted device with a dead endpoint is not contacted, so it is not cleaned up here.
  reset({
    staff_profiles: [{ user_id: ANA, role: 'PROPERTY_MANAGER' }],
    push_subscriptions: [device(1, ANA, ['new_reservation']), device(2, ANA, [])],
  });
  world.pushStatus = { 'https://push.invalid/1': 410 };
  const r = await call(EVENT);
  eq(r.json?.expired, 0, 'a switched-off device is not contacted at all');
  eq(world.tables.push_subscriptions.length, 2, 'so its row is left alone');
}

// ═════ the deferred shared secret is not switched on by any of this ═════
{
  eq(
    world.warnings.filter((w) => w.includes('PUSH_SECRET not set')).length,
    1,
    'with no PUSH_SECRET the function warns once at load and enforces nothing',
  );
  const withSecret = await loadFunction(FILE, { ...ENV, PUSH_SECRET: 's3cret' }, 'with-secret');
  reset({ staff_profiles: staff, push_subscriptions: [device(1, ANA, null)] });
  const refused = await call(EVENT, { Authorization: 'Bearer x' }, withSecret);
  eq(refused.status, 403, 'WITH PUSH_SECRET set, a call without x-push-secret is refused (403)');
  const wrong = await call(EVENT, { Authorization: 'Bearer x', 'x-push-secret': 'nope' }, withSecret);
  eq(wrong.status, 403, 'and so is a wrong one');
  const right = await call(EVENT, { Authorization: 'Bearer x', 'x-push-secret': 's3cret' }, withSecret);
  eq(right.status, 200, 'and the right one is accepted');
  eq(pushedTo(), '1', 'which then delivers as usual');
}

doneWhenIdle();
