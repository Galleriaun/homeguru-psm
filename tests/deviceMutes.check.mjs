// Fixture: Bildirim Ayarları switches, per DEVICE (migration 148).
//
// A device keeps its own list of switched-off events in two places: on its
// push_subscriptions row (what the send-push function reads) and in the
// browser's own storage (what survives a logout, and a subscription the
// browser dropped). The account's old switches in notification_preferences are
// only where a device STARTS from.
//
// Three layers:
//   1. the pure rules in src/lib/deviceMutes.ts;
//   2. loadDeviceMutes() / saveDeviceMutes() with stand-in IO — which place
//      wins, what is written, in which order, and what a failure leaves behind;
//   3. the real IO in src/lib/queries/notification_preferences.ts through the
//      real supabase-js client, over HTTP to a local server.
// Nothing here can reach a real Supabase project: the client is pinned to
// 127.0.0.1.
// Run: node tests/deviceMutes.check.mjs
import { createServer } from 'node:http';
import './support/alias.mjs';
import { createHarness, id } from './support/harness.mjs';

const { ok, eq, rejects, doneWhenIdle } = createHarness('deviceMutes');

// ───── local server (layer 3) ─────
const state = { log: [], tables: {}, patchStatus: 200 };
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  let raw = '';
  req.on('data', (chunk) => (raw += chunk));
  req.on('end', () => {
    const table = url.pathname.replace('/rest/v1/', '');
    const entry = {
      method: req.method,
      table,
      params: url.searchParams,
      prefer: req.headers.prefer ?? '',
      body: raw === '' ? null : JSON.parse(raw),
    };
    state.log.push(entry);
    const json = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const rows = state.tables[table] ?? [];
    const endpoint = url.searchParams.get('endpoint');
    const hit = endpoint ? rows.filter((row) => `eq.${row.endpoint}` === endpoint) : rows;
    if (req.method === 'GET') {
      const columns = (url.searchParams.get('select') ?? '*').split(',');
      return json(200, hit.map((row) => Object.fromEntries(columns.map((c) => [c, row[c]]))));
    }
    if (req.method === 'PATCH' && table === 'push_subscriptions') {
      if (state.patchStatus !== 200) {
        return json(state.patchStatus, { message: 'boom', code: 'XX000', details: null, hint: null });
      }
      for (const row of hit) Object.assign(row, entry.body);
      return json(200, hit.map((row) => ({ id: row.id })));
    }
    json(404, { message: `unexpected ${req.method} ${url.pathname}`, code: 'TEST' });
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
process.env.HG_FIXTURE_CLIENT = 'wire';
process.env.HG_FIXTURE_URL = `http://127.0.0.1:${server.address().port}`;

const lib = await import(new URL('../src/lib/deviceMutes.ts', import.meta.url).href);
const {
  normalizeMutes,
  mutesStorageKey,
  readLocalMutes,
  writeLocalMutes,
  withEvent,
  withDeviceMutes,
  loadDeviceMutes,
  saveDeviceMutes,
} = lib;
const queries = await import(new URL('../src/lib/queries/notification_preferences.ts', import.meta.url).href);

const USER = id(7);
const OTHER = id(8);
const list = (value) => (value === null ? 'null' : JSON.stringify(value));
/** An in-memory stand-in for the browser's localStorage. */
function store(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => (key in data ? data[key] : null),
    setItem: (key, value) => {
      data[key] = String(value);
    },
  };
}

// ═════ 1. the pure rules ═════

eq(list(normalizeMutes(null)), 'null', 'normalize: null is "no list", not an empty list');
eq(list(normalizeMutes(undefined)), 'null', 'normalize: undefined is "no list"');
eq(list(normalizeMutes('new_issue')), 'null', 'normalize: a bare string is not a list');
eq(list(normalizeMutes({ 0: 'new_issue' })), 'null', 'normalize: an object is not a list');
eq(list(normalizeMutes([])), '[]', 'normalize: an empty list stays an empty list (everything on)');
eq(list(normalizeMutes(['new_issue', 'a', 'new_issue'])), '["a","new_issue"]', 'normalize: sorted, each event once');
eq(list(normalizeMutes(['a', 1, null, '', { x: 1 }])), '["a"]', 'normalize: anything that is not an event key is dropped');

eq(mutesStorageKey(USER), `homeguru-notif-mutes:${USER}`, 'the device copy is stored per user on this device');

{
  const s = store();
  eq(list(readLocalMutes(s, USER)), 'null', 'storage: nothing stored → no list');
  eq(writeLocalMutes(s, USER, ['b', 'a']), true, 'storage: a list is written');
  eq(s.data[mutesStorageKey(USER)], '["a","b"]', 'storage: it is stored normalized, as JSON');
  eq(list(readLocalMutes(s, USER)), '["a","b"]', 'storage: and read back');
  eq(list(readLocalMutes(s, OTHER)), 'null', 'storage: another user on the same device does not get it');
  writeLocalMutes(s, USER, []);
  eq(list(readLocalMutes(s, USER)), '[]', 'storage: an empty list is kept as a list, not as "nothing"');
}
{
  const key = mutesStorageKey(USER);
  eq(list(readLocalMutes(store({ [key]: '{not json' }), USER)), 'null', 'storage: damaged content reads as no list');
  eq(list(readLocalMutes(store({ [key]: '"new_issue"' }), USER)), 'null', 'storage: content that is not a list reads as no list');
  eq(list(readLocalMutes(store({ [key]: '["b",3,"a"]' }), USER)), '["a","b"]', 'storage: a list with junk in it is cleaned on the way out');
  eq(list(readLocalMutes(null, USER)), 'null', 'storage: no storage at all → no list');
  const broken = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
  };
  eq(list(readLocalMutes(broken, USER)), 'null', 'storage: a storage that throws on read → no list, no crash');
  eq(writeLocalMutes(broken, USER, ['a']), false, 'storage: a storage that throws on write → false, no crash');
  eq(writeLocalMutes(null, USER, ['a']), false, 'storage: no storage at all → false');
}
{
  const before = ['b'];
  eq(list(withEvent(before, 'a', false)), '["a","b"]', 'switching an event OFF adds it to the list');
  eq(list(withEvent(['a', 'b'], 'a', true)), '["b"]', 'switching it ON takes it out');
  eq(list(withEvent(['a'], 'a', false)), '["a"]', 'switching off what is already off changes nothing');
  eq(list(withEvent(['a'], 'b', true)), '["a"]', 'switching on what is already on changes nothing');
  eq(list(before), '["b"]', 'the list handed in is not modified');
}
{
  const row = { user_id: USER, endpoint: 'e' };
  const plain = withDeviceMutes(row, null);
  eq('muted_events' in plain, false, 'subscribe: a device with no list sends NO muted_events — an existing row keeps what it has');
  eq(list(withDeviceMutes(row, ['a']).muted_events), '["a"]', 'subscribe: a device with a list sends it with the new subscription');
  eq(list(withDeviceMutes(row, []).muted_events), '[]', 'subscribe: an empty list is sent as an empty list');
  eq(withDeviceMutes(row, ['a']).endpoint, 'e', 'subscribe: the rest of the row is untouched');
}

// ═════ 2. which place wins, what gets written ═════

const ENDPOINT = 'https://push.invalid/send/device-A';
/** Stand-in IO that records every call in order. */
function io({ endpoint = ENDPOINT, row = null, local = null, accountOff = [], fail = {} } = {}) {
  const calls = [];
  const box = { local, row };
  return {
    calls,
    box,
    endpoint: async () => endpoint,
    loadRow: async (e) => {
      calls.push(`loadRow:${e}`);
      if (fail.loadRow) throw new Error('loadRow failed');
      return box.row;
    },
    saveRow: async (e, mutes) => {
      calls.push(`saveRow:${list(mutes)}`);
      if (fail.saveRow) throw new Error('saveRow failed');
      if (!box.row) return false;
      box.row = { mutes };
      return true;
    },
    accountOff: async () => {
      calls.push('accountOff');
      if (fail.accountOff) throw new Error('accountOff failed');
      return accountOff;
    },
    readLocal: () => box.local,
    writeLocal: (mutes) => {
      calls.push(`writeLocal:${list(mutes)}`);
      box.local = mutes;
    },
  };
}
const trail = (x) => x.calls.join(' | ');

{
  // The device's row has a list: that is the device's switches.
  const x = io({ row: { mutes: ['new_issue'] }, local: null, accountOff: ['new_reservation'] });
  eq(list(await loadDeviceMutes(x)), '["new_issue"]', 'load: the row\'s own list is what the device shows');
  eq(trail(x), `loadRow:${ENDPOINT} | writeLocal:["new_issue"]`, 'load: it is copied to the device; the account switches are not even read');
}
{
  const x = io({ row: { mutes: ['new_issue'] }, local: ['new_issue'] });
  await loadDeviceMutes(x);
  eq(trail(x), `loadRow:${ENDPOINT}`, 'load: row and device copy agree → nothing is written');
}
{
  const x = io({ row: { mutes: [] }, local: ['new_issue'], accountOff: ['new_reservation'] });
  eq(list(await loadDeviceMutes(x)), '[]', 'load: an EMPTY row list is a list — everything on, the account switches do not come back');
  eq(trail(x), `loadRow:${ENDPOINT} | writeLocal:[]`, 'load: and the row wins over a different device copy');
}
{
  // First time on a device that receives notifications: start from the account.
  const x = io({ row: { mutes: null }, local: null, accountOff: ['new_reservation', 'new_issue'] });
  eq(list(await loadDeviceMutes(x)), '["new_issue","new_reservation"]', 'first open: the device starts from the account\'s switches');
  eq(
    trail(x),
    `loadRow:${ENDPOINT} | accountOff | saveRow:["new_issue","new_reservation"] | writeLocal:["new_issue","new_reservation"]`,
    'first open: that becomes the device\'s OWN list — the row first, then the device copy',
  );
  eq(list(x.box.row.mutes), '["new_issue","new_reservation"]', 'first open: the row now carries the list');
}
{
  // …and if the row could not be written, the device simply has no list yet — on both sides.
  const x = io({ row: { mutes: null }, local: null, accountOff: ['new_issue'], fail: { saveRow: true } });
  eq(list(await loadDeviceMutes(x)), '["new_issue"]', 'first open, row write fails: the screen still shows what applies (the account switches)');
  eq(trail(x), `loadRow:${ENDPOINT} | accountOff | saveRow:["new_issue"]`, 'first open, row write fails: the device copy is NOT written — screen and server stay in step');
  eq(list(x.box.local), 'null', 'so the device is still without a list of its own');
}
{
  // Notifications are off on this device: the list lives on the device only.
  const x = io({ endpoint: null, local: null, accountOff: ['new_issue'] });
  eq(list(await loadDeviceMutes(x)), '["new_issue"]', 'no notifications here: the device starts from the account\'s switches');
  eq(trail(x), 'accountOff | writeLocal:["new_issue"]', 'no notifications here: kept on the device; no row is read or written');
}
{
  const x = io({ endpoint: null, local: ['new_issue'], accountOff: ['new_reservation'] });
  eq(list(await loadDeviceMutes(x)), '["new_issue"]', 'no notifications here, device has a list: that list');
  eq(trail(x), '', 'and nothing is read from the account or written anywhere');
}
{
  // The browser holds a subscription but there is no row for it (cleaned up server-side).
  const x = io({ row: null, local: null, accountOff: [] });
  eq(list(await loadDeviceMutes(x)), '[]', 'subscription without a row: starts from the account (everything on)');
  eq(trail(x), `loadRow:${ENDPOINT} | accountOff | writeLocal:[]`, 'subscription without a row: kept on the device, no row write attempted');
}
{
  // The device has a list but its row lost it (e.g. the column was dropped and re-added).
  const x = io({ row: { mutes: null }, local: ['new_issue'], accountOff: ['new_reservation'] });
  eq(list(await loadDeviceMutes(x)), '["new_issue"]', 'row without a list, device with one: the device\'s list');
  eq(trail(x), `loadRow:${ENDPOINT} | saveRow:["new_issue"]`, 'and it is put back on the row');
  const y = io({ row: { mutes: null }, local: ['new_issue'], fail: { saveRow: true } });
  await rejects(() => loadDeviceMutes(y), 'if it cannot be put back, that is an error — the screen must not show switches the server does not apply', /saveRow failed/);
}
{
  await rejects(() => loadDeviceMutes(io({ fail: { loadRow: true } })), 'load: a row that cannot be read is an error', /loadRow failed/);
  await rejects(
    () => loadDeviceMutes(io({ row: { mutes: null }, fail: { accountOff: true } })),
    'load: account switches that cannot be read are an error',
    /accountOff failed/,
  );
}

{
  // A tap.
  const x = io({ row: { mutes: ['a'] }, local: ['a'] });
  await saveDeviceMutes(x, ['a', 'b']);
  eq(trail(x), 'saveRow:["a","b"] | writeLocal:["a","b"]', 'tap: the row is written first, then the device copy');
}
{
  const x = io({ row: { mutes: ['a'] }, local: ['a'], fail: { saveRow: true } });
  await rejects(() => saveDeviceMutes(x, ['a', 'b']), 'tap: a row that cannot be written is an error', /saveRow failed/);
  eq(list(x.box.local), '["a"]', 'tap: and the device copy keeps the old list');
}
{
  const x = io({ row: null, local: ['a'] });
  await saveDeviceMutes(x, ['b']);
  eq(trail(x), 'saveRow:["b"] | writeLocal:["b"]', 'tap, subscription without a row: kept on the device');
  const y = io({ endpoint: null, local: ['a'] });
  await saveDeviceMutes(y, ['b']);
  eq(trail(y), 'writeLocal:["b"]', 'tap, notifications off here: kept on the device, no row write attempted');
}

// ═════ 3. the real IO, on the wire ═════

/** Makes this Node process look like a browser that holds (or lacks) a push subscription. */
function browser(endpoint) {
  const subscription = endpoint ? { endpoint } : null;
  globalThis.window = { PushManager: class {}, Notification: class {} };
  Object.defineProperty(globalThis.navigator, 'serviceWorker', {
    value: { getRegistration: async () => ({ pushManager: { getSubscription: async () => subscription } }) },
    configurable: true,
  });
  return () => {
    delete globalThis.window;
    delete globalThis.navigator.serviceWorker;
  };
}
const line = (entry) => `${entry.method} ${entry.table}`;

eq(typeof queries.setNotificationPreference, 'undefined', 'the per-ACCOUNT write (setNotificationPreference) is gone from the app');

{
  // First open on a device that receives notifications.
  state.log = [];
  state.tables = {
    push_subscriptions: [{ id: id(1), endpoint: ENDPOINT, muted_events: null }],
    notification_preferences: [
      { event_type: 'new_reservation', enabled: false },
      { event_type: 'new_issue', enabled: true },
    ],
  };
  const s = store();
  const restore = browser(ENDPOINT);
  let got;
  try {
    got = await loadDeviceMutes(queries.deviceMutesIO(USER, s));
  } finally {
    restore();
  }
  eq(list(got), '["new_reservation"]', 'wire: first open starts from the account\'s switched-off events');
  eq(
    state.log.map(line).join(' | '),
    'GET push_subscriptions | GET notification_preferences | PATCH push_subscriptions',
    'wire: the device row is read, the account switches are read, the device row is written',
  );
  const [read, , write] = state.log;
  eq(read?.params.get('endpoint'), `eq.${ENDPOINT}`, 'wire: the row read is THIS browser\'s (endpoint=eq.<its endpoint>)');
  eq(read?.params.get('select'), 'muted_events', 'wire: only the list is read');
  eq(write?.params.get('endpoint'), `eq.${ENDPOINT}`, 'wire: the row written is THIS browser\'s');
  eq(list(write?.body ?? null), '{"muted_events":["new_reservation"]}', 'wire: the write carries the list and nothing else');
  eq(list(state.tables.push_subscriptions[0].muted_events ?? null), '["new_reservation"]', 'wire: the row now has the list');
  eq(s.data[mutesStorageKey(USER)], '["new_reservation"]', 'wire: and so does the device');
  ok(!state.log.some((e) => e.table === 'notification_preferences' && e.method !== 'GET'), 'wire: nothing is written to the per-account table');
}
{
  // A tap on that device.
  state.log = [];
  const s = store({ [mutesStorageKey(USER)]: '["new_reservation"]' });
  const restore = browser(ENDPOINT);
  try {
    await saveDeviceMutes(queries.deviceMutesIO(USER, s), ['new_issue', 'new_reservation']);
  } finally {
    restore();
  }
  eq(state.log.map(line).join(' | '), 'PATCH push_subscriptions', 'wire: a tap is ONE request, to the device\'s row');
  eq(list(state.log[0]?.body ?? null), '{"muted_events":["new_issue","new_reservation"]}', 'wire: carrying the complete new list');
  eq(s.data[mutesStorageKey(USER)], '["new_issue","new_reservation"]', 'wire: the device copy follows');
}
{
  // A tap that the server refuses: an error, and the device copy does not move.
  state.log = [];
  state.patchStatus = 500;
  const s = store({ [mutesStorageKey(USER)]: '["new_reservation"]' });
  const restore = browser(ENDPOINT);
  try {
    await rejects(() => saveDeviceMutes(queries.deviceMutesIO(USER, s), []), 'wire: a refused write is reported', /boom/);
  } finally {
    restore();
    state.patchStatus = 200;
  }
  eq(s.data[mutesStorageKey(USER)], '["new_reservation"]', 'wire: after a refused write the device copy is unchanged');
}
{
  // Notifications off on this device: the list never leaves the device.
  state.log = [];
  const s = store({ [mutesStorageKey(USER)]: '["new_issue"]' });
  const restore = browser(null);
  let got;
  try {
    got = await loadDeviceMutes(queries.deviceMutesIO(USER, s));
    await saveDeviceMutes(queries.deviceMutesIO(USER, s), []);
  } finally {
    restore();
  }
  eq(list(got), '["new_issue"]', 'wire, notifications off: the device\'s own list is shown');
  eq(state.log.length, 0, 'wire, notifications off: loading and tapping send no request at all');
  eq(s.data[mutesStorageKey(USER)], '[]', 'wire, notifications off: the tap is kept on the device');
}
{
  // Another user's row under this browser's endpoint is invisible (RLS): no row.
  state.log = [];
  state.tables = { push_subscriptions: [], notification_preferences: [] };
  const s = store();
  const restore = browser(ENDPOINT);
  let got;
  try {
    got = await loadDeviceMutes(queries.deviceMutesIO(USER, s));
  } finally {
    restore();
  }
  eq(list(got), '[]', 'wire, no row visible for this endpoint: everything on');
  eq(state.log.map(line).join(' | '), 'GET push_subscriptions | GET notification_preferences', 'wire, no row visible: no write is attempted');
}

server.close();
server.closeAllConnections();
doneWhenIdle();
