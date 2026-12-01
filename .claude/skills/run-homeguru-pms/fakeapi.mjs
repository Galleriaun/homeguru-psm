#!/usr/bin/env node
/**
 * fakeapi.mjs — a local stand-in for Supabase, just real enough that the
 * HomeGuru frontend boots past `ProtectedRoute` and renders its screens.
 *
 * WHY THIS EXISTS
 * The only real backend for this app is the production Supabase project
 * (`.env.local`), which holds live guest data — TC kimlik, passports, money.
 * Driving the app for a screenshot must never touch it. There is no local
 * Supabase either (no Docker, no supabase CLI on this machine). So instead of
 * logging in anywhere, we point Vite at this process: it speaks enough GoTrue
 * and enough PostgREST for supabase-js to believe it is talking to a project.
 *
 * WHAT IT IS NOT
 * Not a database. No SQL, no RLS, no joins. Rows come from fixtures.json
 * verbatim (embedded refs like `guest:guests(...)` are pre-nested in the
 * fixture). Only `eq` filters are honoured; every other operator is ignored,
 * so counts and "filtered" lists are approximate by design. It proves the UI
 * renders — never that a query is correct.
 *
 * Zero dependencies: node:http only.
 *
 *   node fakeapi.mjs --port 54341 --role SUPER_ADMIN
 */
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i !== -1 && argv[i + 1] ? argv[i + 1] : fallback;
};

const PORT = Number(arg('port', 54341));
const ROLE = arg('role', 'SUPER_ADMIN');
const FIXTURES_PATH = arg('fixtures', path.join(HERE, 'fixtures.json'));

/**
 * Fixtures may use date tokens so the data is always "today's" data, whenever
 * the skill is run: `@date`, `@date+2`, `@date-1` → YYYY-MM-DD, and `@ts`,
 * `@ts+2` → full ISO at 00:00 UTC. Without this, a hard-coded stay_start means
 * the Panel's check-in tiles read 0 forever and every screenshot looks broken.
 */
function resolveTokens(value) {
  if (typeof value === 'string') {
    const m = /^@(date|ts|now)(?:([+-])(\d+))?$/.exec(value);
    if (!m) return value;
    if (m[1] === 'now') return new Date().toISOString();
    const d = new Date();
    d.setUTCHours(0, 0, 0, 0);
    if (m[2]) d.setUTCDate(d.getUTCDate() + (m[2] === '-' ? -1 : 1) * Number(m[3]));
    return m[1] === 'date' ? d.toISOString().slice(0, 10) : d.toISOString();
  }
  if (Array.isArray(value)) return value.map(resolveTokens);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveTokens(v)]));
  }
  return value;
}

const fixtures = resolveTokens(JSON.parse(readFileSync(FIXTURES_PATH, 'utf8')));

// Stable identity for the signed-in fake user. staff_profiles.user_id is
// rewritten to this below so useAuth's `.eq('user_id', id).single()` matches.
const USER_ID = '00000000-0000-4000-8000-000000000001';
const EMAIL = 'agent@localhost';

const tables = fixtures.tables ?? {};
const rpc = fixtures.rpc ?? {};

// The role knob. `--role RECEPTION` is what makes the whole RBAC surface
// (src/App.tsx route guards + src/lib/rbac.ts) reachable without seven real
// accounts. Raw role string, not baseRole() — the router checks both.
if (Array.isArray(tables.staff_profiles)) {
  for (const row of tables.staff_profiles) {
    if (row.__self) {
      row.user_id = USER_ID;
      row.role = ROLE;
      delete row.__self;
    }
  }
}

// --- fake JWT -------------------------------------------------------------
// supabase-js parses the access token (it reads `exp` to decide when to
// refresh), so it must be three base64url segments with real JSON in the
// middle. Nothing verifies the signature — no server is checking.
const b64url = (obj) =>
  Buffer.from(JSON.stringify(obj)).toString('base64url');
const EXP = Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 365;
const ACCESS_TOKEN = [
  b64url({ alg: 'HS256', typ: 'JWT' }),
  b64url({ sub: USER_ID, email: EMAIL, role: 'authenticated', aud: 'authenticated', exp: EXP }),
  'fake-signature-not-verified',
].join('.');

const USER = {
  id: USER_ID,
  aud: 'authenticated',
  role: 'authenticated',
  email: EMAIL,
  email_confirmed_at: new Date().toISOString(),
  phone: '',
  confirmed_at: new Date().toISOString(),
  last_sign_in_at: new Date().toISOString(),
  app_metadata: { provider: 'email', providers: ['email'] },
  user_metadata: { full_name: 'Agent Sürücü' },
  identities: [],
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  is_anonymous: false,
};

const SESSION = {
  access_token: ACCESS_TOKEN,
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: EXP,
  refresh_token: 'fake-refresh-token',
  user: USER,
};

// 1×1 slate-gray PNG — served for every storage object so photo grids show a
// placeholder instead of a broken-image icon. Deliberately NOT the ubiquitous
// red 1×1: stretched across a gallery tile it reads as an error state.
// (getPublicUrl() builds the /storage/v1/object/public/... URL client-side, so
// these are plain GETs — no signing round trip to fake.)
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPo6JkCAANIAam9SRu9AAAAAElFTkSuQmCC',
  'base64',
);

// PostgREST reserved query params — everything else is treated as a filter.
const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns']);

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,HEAD,OPTIONS',
  // supabase-js sends apikey + x-client-info on every call and Prefer/Range on
  // many; a missing entry here fails preflight and the app silently shows zeros.
  'Access-Control-Allow-Headers':
    'accept, accept-profile, apikey, authorization, content-type, content-profile, prefer, range, x-client-info, x-supabase-api-version',
  'Access-Control-Expose-Headers': 'content-range, content-length',
  'Access-Control-Max-Age': '86400',
};

function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body);
  const payload = isBuf ? body : Buffer.from(body === undefined ? '' : JSON.stringify(body));
  res.writeHead(status, {
    ...CORS,
    'Content-Type': isBuf ? 'image/png' : 'application/json; charset=utf-8',
    'Content-Length': payload.length,
    ...headers,
  });
  // HEAD must not carry a body but still needs the headers (that is exactly
  // how supabase-js `{ count: 'exact', head: true }` reads its counts).
  res.end(res.req.method === 'HEAD' ? undefined : payload);
}

/** Apply the `col=eq.value` filters we understand; ignore every other operator. */
function applyFilters(rows, params) {
  let out = rows;
  for (const [key, raw] of params) {
    if (RESERVED.has(key)) continue;
    if (!raw.startsWith('eq.')) continue; // gte/lt/neq/in/or → ignored on purpose
    const want = raw.slice(3);
    out = out.filter((r) => {
      if (!(key in r)) return true; // unknown column: don't filter the row away
      return String(r[key]) === want;
    });
  }
  return out;
}

// --- test control ---------------------------------------------------------
// POST /__control with JSON lets a check change what the stub answers WHILE the
// page is open — the only way to see a screen react to a failure or to time
// passing:
//   { "reset": true }                           back to the fixture file
//   { "fail": ["rpc/cleaning_snapshot", "housekeeping_issues"] }   → HTTP 500
//   { "rpcError": { "create_guest": { "code": "HG409", "message": "…" } } }   → HTTP 400
//   { "rpc": { "cleaning_snapshot": { … } } }   replace an rpc's answer
// cleaning_snapshot's server_now is always the stub's clock at the moment of the
// call, like the real function's now().
//   { "fail": ["auth/v1/logout"] }              the sign-out request → HTTP 500
// GET /__requests returns every request the page has made since the last reset
// (method + path with its query) — how a check sees WHAT the app asked for,
// e.g. logout?scope=local.
const control = { fail: new Set(), rpcError: {}, rpc: {} };
const requests = [];

const server = createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const { pathname, searchParams } = url;
  const method = req.method ?? 'GET';

  if (method === 'OPTIONS') {
    res.writeHead(204, CORS);
    res.end();
    return;
  }

  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (pathname === '/__requests') return send(res, 200, requests);
    if (pathname !== '/__control') {
      requests.push(`${method} ${pathname}${url.search}`);
      if (requests.length > 500) requests.shift();
    }

    // ---- GoTrue -----------------------------------------------------------
    if (pathname === '/auth/v1/token') return send(res, 200, SESSION);
    if (pathname === '/auth/v1/user') return send(res, 200, USER);
    if (pathname === '/auth/v1/signup') return send(res, 200, SESSION);
    if (pathname === '/auth/v1/logout') {
      if (control.fail.has('auth/v1/logout')) {
        return send(res, 500, { code: 500, error_code: 'unexpected_failure', msg: 'fakeapi: forced failure' });
      }
      return send(res, 204, '');
    }

    // ---- test control -----------------------------------------------------
    if (pathname === '/__control') {
      let c = {};
      try {
        c = body ? JSON.parse(body) : {};
      } catch {
        return send(res, 400, { message: 'fakeapi: bad control JSON' });
      }
      if (c.reset) {
        requests.length = 0;
        control.fail.clear();
        control.rpcError = {};
        control.rpc = {};
      }
      for (const name of c.fail ?? []) control.fail.add(name);
      Object.assign(control.rpcError, c.rpcError ?? {});
      Object.assign(control.rpc, c.rpc ?? {});
      return send(res, 200, {
        fail: [...control.fail],
        rpcError: Object.keys(control.rpcError),
        rpc: Object.keys(control.rpc),
      });
    }

    // ---- Storage ----------------------------------------------------------
    if (pathname.startsWith('/storage/v1/object')) {
      if (method === 'GET') return send(res, 200, PIXEL);
      return send(res, 200, { Key: pathname.split('/object/').pop() ?? 'x' });
    }

    // ---- PostgREST: RPC ---------------------------------------------------
    if (pathname.startsWith('/rest/v1/rpc/')) {
      const fn = pathname.slice('/rest/v1/rpc/'.length);
      if (control.fail.has(`rpc/${fn}`)) {
        return send(res, 500, { code: 'XX000', message: 'fakeapi: forced failure', details: null, hint: null });
      }
      if (fn in control.rpcError) {
        return send(res, 400, { details: null, hint: null, ...control.rpcError[fn] });
      }
      let value = fn in control.rpc ? control.rpc[fn] : fn in rpc ? rpc[fn] : null;
      if (fn === 'cleaning_snapshot' && value && typeof value === 'object') {
        value = { ...value, server_now: new Date().toISOString() };
      }
      return send(res, 200, value);
    }

    // ---- PostgREST: tables ------------------------------------------------
    if (pathname.startsWith('/rest/v1/')) {
      const table = pathname.slice('/rest/v1/'.length);
      if (control.fail.has(table)) {
        return send(res, 500, { code: 'XX000', message: 'fakeapi: forced failure', details: null, hint: null });
      }
      const all = Array.isArray(tables[table]) ? tables[table] : [];

      if (method === 'POST' || method === 'PATCH' || method === 'PUT') {
        // Writes are accepted and thrown away. Echo the payload back so
        // `.insert(...).select().single()` resolves instead of hanging.
        let parsed = null;
        try {
          parsed = body ? JSON.parse(body) : null;
        } catch {
          /* ignore */
        }
        const row = { id: '00000000-0000-4000-8000-0000000000ff', ...(Array.isArray(parsed) ? parsed[0] : parsed) };
        const wantsObject = (req.headers.accept ?? '').includes('vnd.pgrst.object');
        return send(res, 201, wantsObject ? row : [row]);
      }
      if (method === 'DELETE') return send(res, 200, []);

      const rows = applyFilters(all, searchParams);
      const limit = Number(searchParams.get('limit') ?? 0);
      const page = limit > 0 ? rows.slice(0, limit) : rows;

      const headers = {};
      const prefer = req.headers.prefer ?? '';
      if (prefer.includes('count=')) {
        headers['Content-Range'] = rows.length
          ? `0-${rows.length - 1}/${rows.length}`
          : `*/0`;
      }

      // `.single()` / `.maybeSingle()` ask for a bare object via Accept.
      if ((req.headers.accept ?? '').includes('vnd.pgrst.object')) {
        if (page.length === 0) {
          return send(res, 406, {
            code: 'PGRST116',
            details: 'The result contains 0 rows',
            hint: null,
            message: 'JSON object requested, multiple (or no) rows returned',
          }, headers);
        }
        return send(res, 200, page[0], headers);
      }

      return send(res, 200, page, headers);
    }

    send(res, 404, { message: `fakeapi: unhandled ${method} ${pathname}` });
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`fakeapi listening on http://127.0.0.1:${PORT}  (role=${ROLE})`);
});
