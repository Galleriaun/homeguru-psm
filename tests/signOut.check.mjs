// Fixture: signing out of ONE device.
//
// The bug this pins: Çıkış Yap called supabase.auth.signOut() with no scope,
// and supabase-js then asks for scope=global — every device of the account is
// logged out. Signing out must end this device's session only, and must take
// this device's push subscription with it.
//
// Two layers:
//   1. runSignOut() with stand-in steps — the order and every failure case.
//   2. The REAL src/lib/signOut.ts through the REAL supabase-js client, over
//      HTTP to a local server: the requests the app actually puts on the wire.
// Nothing here can reach a real Supabase project: the client is pinned to
// 127.0.0.1.
// Run: node tests/signOut.check.mjs
import { createServer } from 'node:http';
import './support/alias.mjs';
import { createHarness, id } from './support/harness.mjs';

const { ok, eq, rejects, doneWhenIdle } = createHarness('signOut');

// ───── local server: GoTrue's token + logout, PostgREST's DELETE ─────
const USER = id(7);
const ENDPOINT = 'https://push.invalid/send/device-A';
const state = { log: [], deleteStatus: 204, logoutStatus: 204 };

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
function session() {
  const now = Math.floor(Date.now() / 1000);
  const accessToken = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({
    sub: USER,
    role: 'authenticated',
    exp: now + 3600,
  })}.signature`;
  return {
    access_token: accessToken,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: now + 3600,
    refresh_token: 'refresh-token-1',
    user: {
      id: USER,
      aud: 'authenticated',
      role: 'authenticated',
      email: 'fixture@localhost',
      app_metadata: {},
      user_metadata: {},
      created_at: new Date(0).toISOString(),
    },
  };
}

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  req.resume();
  req.on('end', () => {
    const json = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const empty = (status) => {
      res.writeHead(status);
      res.end();
    };
    // Signing in only sets the test up; it is not part of what is asserted.
    if (req.method === 'POST' && url.pathname === '/auth/v1/token') return json(200, session());

    state.log.push({ method: req.method, path: url.pathname, params: url.searchParams });
    if (req.method === 'DELETE' && url.pathname === '/rest/v1/push_subscriptions') {
      if (state.deleteStatus === 204) return empty(204);
      return json(state.deleteStatus, {
        message: state.deleteStatus === 401 ? 'JWT expired' : 'boom',
        code: state.deleteStatus === 401 ? 'PGRST301' : 'XX000',
        details: null,
        hint: null,
      });
    }
    if (req.method === 'POST' && url.pathname === '/auth/v1/logout') {
      if (state.logoutStatus === 204) return empty(204);
      return json(state.logoutStatus, { code: state.logoutStatus, error_code: 'fixture', msg: 'boom' });
    }
    json(404, { message: `unexpected ${req.method} ${url.pathname}`, code: 'TEST' });
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
process.env.HG_FIXTURE_CLIENT = 'wire';
process.env.HG_FIXTURE_URL = `http://127.0.0.1:${server.address().port}`;

const { runSignOut, signOutThisDevice, signOutEverywhere } = await import(
  new URL('../src/lib/signOut.ts', import.meta.url).href
);
const { supabase } = await import(new URL('./support/wireSupabase.mjs', import.meta.url).href);

// ───── 1. the sequence, with stand-in steps ─────
const SUB = { endpoint: ENDPOINT };
function steps(overrides = {}) {
  const calls = [];
  return {
    calls,
    removePushRow: async () => {
      calls.push('row');
      return SUB;
    },
    dropBrowserPush: async (sub) => {
      calls.push(`drop:${sub.endpoint}`);
    },
    endSession: async (scope) => {
      calls.push(`end:${scope}`);
    },
    ...overrides,
  };
}

{
  const s = steps();
  await runSignOut('local', s);
  eq(s.calls.join(' | '), `row | drop:${ENDPOINT} | end:local`, 'order: push row, browser subscription, then the session');
}
{
  const s = steps();
  await runSignOut('global', s);
  eq(s.calls.at(-1), 'end:global', 'the scope asked for is the scope the session is ended with');
}
{
  // A browser with no push subscription: nothing to drop.
  const s = steps();
  s.removePushRow = async () => {
    s.calls.push('row');
    return null;
  };
  await runSignOut('local', s);
  eq(s.calls.join(' | '), 'row | end:local', 'no subscription on this browser → nothing is dropped, the session still ends');
}
{
  // The row could not be deleted: stop there, nothing else is touched.
  const s = steps();
  s.removePushRow = async () => {
    s.calls.push('row');
    throw new Error('row failed');
  };
  await rejects(() => runSignOut('local', s), 'a failed push-row delete stops the sign-out', /row failed/);
  eq(s.calls.join(' | '), 'row', 'after a failed push-row delete neither the browser nor the session is touched');
}
{
  // The browser refusing to unsubscribe must not keep the user logged in.
  const s = steps();
  s.dropBrowserPush = async () => {
    s.calls.push('drop');
    throw new Error('browser said no');
  };
  await runSignOut('local', s);
  eq(s.calls.join(' | '), 'row | drop | end:local', 'a browser that refuses to unsubscribe does not block the sign-out');
}
{
  // …and neither must one that never answers.
  const s = steps();
  s.dropBrowserPush = () => {
    s.calls.push('drop');
    return new Promise(() => {});
  };
  const started = Date.now();
  // Raced against a 3 s limit so that a sign-out which DOES wait forever fails
  // this check instead of hanging the whole test run.
  const finished = await new Promise((resolve) => {
    const limit = setTimeout(() => resolve(false), 3000);
    const settle = () => {
      clearTimeout(limit);
      resolve(true);
    };
    runSignOut('local', s, { dropTimeoutMs: 40 }).then(settle, settle);
  });
  const waited = Date.now() - started;
  ok(finished, 'a browser that never answers does not hang the sign-out');
  eq(s.calls.join(' | '), 'row | drop | end:local', 'a browser that never answers does not block the sign-out');
  ok(waited >= 30 && waited < 2000, `the wait for the browser is capped (waited ${waited} ms for a 40 ms cap)`);
}
{
  const s = steps();
  s.endSession = async (scope) => {
    s.calls.push(`end:${scope}`);
    throw new Error('session failed');
  };
  await rejects(() => runSignOut('local', s), 'a session that could not be ended is an error, not a silent return', /session failed/);
}

// ───── 2. the real module, on the wire ─────
const hasSession = async () => (await supabase.auth.getSession()).data.session !== null;
async function signIn() {
  const { error } = await supabase.auth.signInWithPassword({ email: 'fixture@localhost', password: 'x' });
  if (error) throw error;
  state.log = [];
  state.deleteStatus = 204;
  state.logoutStatus = 204;
}

/**
 * Makes this Node process look like a browser that holds a push subscription:
 * the three things isPushSupported() looks for, and a registration that hands
 * out the subscription. Node's own `navigator` object is kept and only gains a
 * `serviceWorker` — replacing the global itself makes process.exit() abort on
 * Windows. Returns the function that undoes it.
 */
function browserWithPush(unsubscribe) {
  const subscription = { endpoint: ENDPOINT, unsubscribe };
  globalThis.window = { PushManager: class {}, Notification: class {} };
  Object.defineProperty(globalThis.navigator, 'serviceWorker', {
    value: {
      getRegistration: async () => ({ pushManager: { getSubscription: async () => subscription } }),
    },
    configurable: true,
  });
  return () => {
    delete globalThis.window;
    delete globalThis.navigator.serviceWorker;
  };
}
const line = (entry) => `${entry.method} ${entry.path}`;
/** A query parameter of the n-th logged request; undefined when there is no such request. */
const param = (n, key) => state.log[n]?.params.get(key);

{
  // The bug itself: Çıkış Yap on a browser without push.
  await signIn();
  await signOutThisDevice();
  eq(state.log.length, 1, 'no push on this browser: exactly one request');
  eq(state.log.map(line).join(' | '), 'POST /auth/v1/logout', 'that request is the logout');
  eq(param(0, 'scope'), 'local', 'Çıkış Yap asks for scope=local — the other devices stay logged in');
  eq(await hasSession(), false, 'this device no longer holds a session');
}
{
  // The same on a browser that receives notifications.
  await signIn();
  const order = [];
  const restore = browserWithPush(async () => {
    order.push(`unsubscribe after ${state.log.length} request(s)`);
    return true;
  });
  try {
    await signOutThisDevice();
  } finally {
    restore();
  }
  eq(state.log.map(line).join(' | '), 'DELETE /rest/v1/push_subscriptions | POST /auth/v1/logout', 'push on this browser: its row is deleted, then the logout');
  eq(param(0, 'endpoint'), `eq.${ENDPOINT}`, 'the row deleted is THIS browser\'s (endpoint=eq.<its endpoint>)');
  eq([...(state.log[0]?.params.keys() ?? [])].join(','), 'endpoint', 'the delete carries no other filter');
  eq(param(1, 'scope'), 'local', 'the logout is still scope=local');
  eq(order.join(), 'unsubscribe after 1 request(s)', 'the browser subscription is dropped once, after the row and before the logout');
  eq(await hasSession(), false, 'this device no longer holds a session');
}
{
  // The password-reset screen: every device, on purpose.
  await signIn();
  await signOutEverywhere();
  eq(state.log.length, 1, 'sign out everywhere: one request');
  eq(param(0, 'scope'), 'global', 'after a password change the logout asks for scope=global');
  eq(await hasSession(), false, 'this device no longer holds a session');
}
{
  // The row cannot be deleted (server error): the user is told, nothing changed.
  await signIn();
  state.deleteStatus = 500;
  let dropped = 0;
  const restore = browserWithPush(async () => {
    dropped++;
    return true;
  });
  try {
    await rejects(() => signOutThisDevice(), 'a push row that cannot be deleted is reported', /Çıkış yapılamadı/);
  } finally {
    restore();
  }
  eq(state.log.map(line).join(' | '), 'DELETE /rest/v1/push_subscriptions', 'after that failure no logout request is sent');
  eq(dropped, 0, 'and the browser subscription is left alone');
  eq(await hasSession(), true, 'and the device is still logged in');
  await signOutThisDevice(); // leave no session behind for the next case
}
{
  // The session itself is no longer accepted (401): logging out must still work.
  await signIn();
  state.deleteStatus = 401;
  let dropped = 0;
  const restore = browserWithPush(async () => {
    dropped++;
    return true;
  });
  let refusal = null;
  try {
    await signOutThisDevice();
  } catch (e) {
    refusal = e;
  } finally {
    restore();
  }
  eq(refusal, null, 'a 401 on the row delete does not trap the user: the sign-out does not throw');
  eq(state.log.map(line).join(' | '), 'DELETE /rest/v1/push_subscriptions | POST /auth/v1/logout', 'a 401 on the row delete does not trap the user: the logout goes ahead');
  eq(dropped, 1, 'and the browser subscription is still dropped, which is what stops the notifications');
  eq(await hasSession(), false, 'and the device is logged out');
}
{
  // The logout request fails: an error, and the session is still there.
  await signIn();
  state.logoutStatus = 500;
  await rejects(() => signOutThisDevice(), 'a logout the server did not accept is reported', /Çıkış yapılamadı/);
  eq(await hasSession(), true, 'after a failed logout the device is still logged in');
  state.logoutStatus = 204;
  await signOutThisDevice();
}
{
  // The session was already ended from elsewhere (403): this device just forgets it.
  await signIn();
  state.logoutStatus = 403;
  let refusal = null;
  try {
    await signOutThisDevice();
  } catch (e) {
    refusal = e;
  }
  eq(refusal, null, 'a session the server no longer knows is not an error');
  eq(await hasSession(), false, 'a session the server no longer knows is simply dropped on this device');
}

server.close();
server.closeAllConnections();
doneWhenIdle();
