#!/usr/bin/env node
/**
 * driver.mjs — launch HomeGuru PMS and drive it from the command line.
 *
 * Zero dependencies. Node 22+ ships a global `WebSocket` and `fetch`, and
 * Chrome is already installed on this machine, so the Chrome DevTools Protocol
 * is reachable without Playwright/Puppeteer (a ~150 MB browser download and a
 * semver-major dev dep we deliberately did not add to package.json).
 *
 * There is no tmux on Windows, so this is NOT a REPL. Instead Chrome stays
 * alive between invocations (`start` leaves it listening on --remote-debugging-port)
 * and every later command re-attaches to the same tab. That gives incremental,
 * stateful driving from plain one-shot shell commands:
 *
 *     node .claude/skills/run-homeguru-pms/driver.mjs up
 *     node .claude/skills/run-homeguru-pms/driver.mjs login
 *     node .claude/skills/run-homeguru-pms/driver.mjs goto /reservations
 *     node .claude/skills/run-homeguru-pms/driver.mjs shot reservations
 *     node .claude/skills/run-homeguru-pms/driver.mjs down
 *
 * `smoke` does the whole tour in one command. See SKILL.md.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, openSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(HERE, '../../..'); // .claude/skills/run-homeguru-pms → repo root
// Runtime junk (Chrome profile, pids, logs) lives in the OS temp dir, NOT in
// the repo: a headless Chrome profile alone is ~200 MB, which has no business
// sitting inside a project folder. Screenshots stay next to the skill so they
// are easy to find (gitignored by the existing `*.local` rule).
const RUN_DIR = path.join(os.tmpdir(), 'homeguru-pms-driver');
const SHOTS_DIR = path.join(HERE, 'shots.local');
const STATE_FILE = path.join(RUN_DIR, 'state.json');

const CHROME =
  process.env.CHROME_PATH ??
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const CDP_PORT = Number(process.env.CDP_PORT ?? 9222);
const API_PORT = Number(process.env.FAKEAPI_PORT ?? 54341);
const APP_PORT = Number(process.env.APP_PORT ?? 5173);
const APP_URL = process.env.APP_URL ?? `http://localhost:${APP_PORT}`;

const argv = process.argv.slice(2);
const cmd = argv[0] ?? 'help';
const args = argv.slice(1).filter((a) => !a.startsWith('--'));
const flag = (name) => argv.includes(`--${name}`);
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i !== -1 && argv[i + 1] ? argv[i + 1] : fallback;
};

const log = (...a) => console.log(...a);
const die = (msg) => {
  console.error(`✗ ${msg}`);
  process.exit(1);
};

// ---------------------------------------------------------------- state ----
const readState = () => {
  try {
    return JSON.parse(readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return {};
  }
};
const writeState = (s) => {
  mkdirSync(RUN_DIR, { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Any HTTP answer (even a 404) proves something is listening. Both hosts get
 * tried because they are NOT interchangeable here: Vite binds IPv6 `[::1]`
 * only, so `127.0.0.1:5173` is refused while `localhost:5173` answers, whereas
 * fakeapi and Chrome's CDP bind IPv4 `127.0.0.1` only.
 */
async function portOpen(port) {
  for (const host of ['127.0.0.1', 'localhost']) {
    try {
      await fetch(`http://${host}:${port}/`, { signal: AbortSignal.timeout(1500) });
      return true;
    } catch (e) {
      if (String(e).includes('SocketError') || String(e).includes('terminated')) return true;
    }
  }
  return false;
}

async function waitPort(port, label, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await portOpen(port)) return;
    await sleep(250);
  }
  die(`${label} did not come up on port ${port} within ${timeoutMs / 1000}s`);
}

/** Windows: killing `npm run dev` needs the whole process tree, not just the PID. */
function killTree(pid) {
  if (!pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F']);
  else {
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      /* already gone */
    }
  }
}

// ------------------------------------------------------------------ CDP ----
/**
 * The page-side collector. Installed via Page.addScriptToEvaluateOnNewDocument
 * so it survives every navigation for the life of the tab — that is what makes
 * error capture work across separate CLI invocations (each invocation opens a
 * fresh CDP session, so plain Runtime/Log events from earlier commands are gone).
 * It also counts in-flight fetches, which is how `goto` knows the SPA settled.
 */
const COLLECTOR = `
(() => {
  if (window.__drv) return;
  const drv = { errors: [], net: [], inflight: 0 };
  window.__drv = drv;
  const rec = (kind, msg) => drv.errors.push(kind + ': ' + String(msg).slice(0, 400));
  const origError = console.error;
  console.error = function (...a) {
    rec('console.error', a.map((x) => (x && x.message) ? x.message : String(x)).join(' '));
    return origError.apply(this, a);
  };
  window.addEventListener('error', (e) => rec('window.onerror', e.message));
  window.addEventListener('unhandledrejection', (e) => rec('unhandledrejection', e.reason));
  const origFetch = window.fetch;
  window.fetch = async function (...a) {
    drv.inflight++;
    try {
      const res = await origFetch.apply(this, a);
      if (!res.ok) {
        const u = typeof a[0] === 'string' ? a[0] : (a[0] && a[0].url) || '?';
        drv.net.push(res.status + ' ' + u.slice(0, 200));
      }
      return res;
    } finally {
      drv.inflight--;
    }
  };
})();
`;

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject, timer } = this.pending.get(msg.id);
        clearTimeout(timer); // an un-cleared timer keeps the event loop alive
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      }
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`CDP timeout: ${method}`));
        }
      }, 30000);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  /** Evaluate JS in the page and return the value (awaits promises). */
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true,
    });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description ?? 'page exception');
    }
    return r.result?.value;
  }

  close() {
    this.ws.close();
  }
}

async function attach() {
  let targets;
  try {
    targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`)).json();
  } catch {
    die(`no Chrome on CDP port ${CDP_PORT} — run: node ${path.relative(APP_ROOT, __filenameSafe())} up`);
  }
  const page = targets.find((t) => t.type === 'page' && !t.url.startsWith('devtools://'));
  if (!page) die('Chrome is running but has no page target');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('CDP websocket failed')), { once: true });
  });
  const cdp = new Cdp(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  return cdp;
}

function __filenameSafe() {
  return fileURLToPath(import.meta.url);
}

// ------------------------------------------------------------- services ----
function startFakeApi(role) {
  mkdirSync(RUN_DIR, { recursive: true });
  // Log to a file descriptor, NOT a pipe: piped stdio holds the parent's event
  // loop open, so the driver would sit there for 30s after every command.
  const fd = openSync(path.join(RUN_DIR, 'fakeapi.log'), 'a');
  const child = spawn(
    process.execPath,
    [path.join(HERE, 'fakeapi.mjs'), '--port', String(API_PORT), '--role', role],
    // detached on Windows too: a non-detached child shares the caller's job
    // object, so the server dies the moment the shell command that started it
    // returns — and the next driver command finds nothing listening.
    { cwd: APP_ROOT, detached: true, stdio: ['ignore', fd, fd] },
  );
  child.unref();
  return child.pid;
}

function startVite(real) {
  // One command string, not (cmd, args) — with shell:true Node warns DEP0190
  // about unescaped args, and npm on Windows is a .cmd shim that needs a shell.
  const child = spawn('npm run dev', {
    cwd: APP_ROOT,
    shell: true,
    detached: true, // see startFakeApi — must outlive the shell command
    stdio: 'ignore',
    env: real
      ? process.env // --real: .env.local applies, i.e. the PRODUCTION project
      : {
          ...process.env,
          // Vite gives an already-set shell env var priority over .env.local,
          // so this is what pins the app to the stub instead of production.
          VITE_SUPABASE_URL: `http://127.0.0.1:${API_PORT}`,
          VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fake',
        },
  });
  child.unref();
  return child.pid;
}

function startChrome(mobile) {
  const profile = path.join(RUN_DIR, 'chrome-profile');
  mkdirSync(profile, { recursive: true });
  const size = mobile ? '412,915' : '1440,900';
  const child = spawn(
    CHROME,
    [
      '--headless=new',
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${profile}`,
      `--window-size=${size}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--hide-scrollbars',
      // Chrome throttles/parks background tabs; headless has no foreground.
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      'about:blank',
    ],
    { detached: true, stdio: 'ignore' },
  );
  child.unref();
  return child.pid;
}

// -------------------------------------------------------------- helpers ----
async function settle(cdp, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  // 1) document parsed
  while (Date.now() < deadline) {
    if ((await cdp.eval('document.readyState')) === 'complete') break;
    await sleep(100);
  }
  // 2) React mounted something and the auth gate stopped saying "Yükleniyor…"
  while (Date.now() < deadline) {
    const state = await cdp.eval(`(() => {
      const root = document.getElementById('root');
      const txt = (document.body.innerText || '').trim();
      return { mounted: !!(root && root.children.length), loading: txt === 'Yükleniyor…' || txt === '', inflight: (window.__drv && window.__drv.inflight) || 0 };
    })()`);
    if (state.mounted && !state.loading && state.inflight === 0) break;
    await sleep(150);
  }
  await sleep(250); // let the last render paint
}

/**
 * Git Bash (MSYS) rewrites any argument that looks like a POSIX path, so
 * `goto /guests` arrives as `C:/Program Files/Git/guests`. Undo that, and
 * accept `guests` without the leading slash too.
 */
function normalizeRoute(route) {
  const stripped = route.replace(/^[A-Za-z]:[\\/].*?[\\/]Git[\\/]/, '').replace(/\\/g, '/');
  if (stripped.startsWith('http')) return stripped;
  return stripped.startsWith('/') ? stripped : `/${stripped}`;
}

async function goto(cdp, rawRoute) {
  const route = normalizeRoute(rawRoute);
  const url = route.startsWith('http') ? route : APP_URL + route;
  await cdp.send('Page.navigate', { url });
  await settle(cdp);
  return cdp.eval('location.pathname');
}

async function shot(cdp, name) {
  mkdirSync(SHOTS_DIR, { recursive: true });
  const params = { format: 'png' };
  if (flag('full')) {
    const m = await cdp.send('Page.getLayoutMetrics');
    const { width, height } = m.cssContentSize;
    Object.assign(params, {
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width, height, scale: 1 },
    });
  }
  const { data } = await cdp.send('Page.captureScreenshot', params);
  const file = path.join(SHOTS_DIR, `${name}.png`);
  writeFileSync(file, Buffer.from(data, 'base64'));
  return file;
}

/**
 * Typing into a React-controlled input. Setting `.value` directly does NOT
 * work — React tracks the previous value on the DOM node and swallows the
 * change event, so the field visually fills and the state stays empty. The
 * native setter + bubbling 'input' event is the standard workaround.
 */
const typeJs = (sel, value) => `(() => {
  const el = document.querySelector(${JSON.stringify(sel)});
  if (!el) return 'no-element';
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(proto.prototype, 'value').set;
  setter.call(el, ${JSON.stringify(value)});
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return 'ok';
})()`;

const clickJs = (target) => {
  if (target.startsWith('text=')) {
    const needle = target.slice(5);
    return `(() => {
      const wanted = ${JSON.stringify(needle)}.toLowerCase();
      const nodes = [...document.querySelectorAll('button, a, [role="button"], input[type="submit"]')];
      const el = nodes.find((n) => (n.innerText || n.value || '').trim().toLowerCase().includes(wanted));
      if (!el) return 'no-element';
      el.click();
      return 'ok';
    })()`;
  }
  return `(() => {
    const el = document.querySelector(${JSON.stringify(target)});
    if (!el) return 'no-element';
    el.click();
    return 'ok';
  })()`;
};

async function drainConsole(cdp) {
  return (
    (await cdp.eval(
      '(() => { const d = window.__drv || { errors: [], net: [] }; const out = { errors: [...d.errors], net: [...d.net] }; d.errors.length = 0; d.net.length = 0; return out; })()',
    )) ?? { errors: [], net: [] }
  );
}

async function doLogin(cdp) {
  // Safety rail: under --real the app talks to the production Supabase, where
  // these throwaway credentials would be a genuine auth attempt against a live
  // project holding real guest data. Refuse rather than try.
  if (readState().real) {
    die('refusing to log in: the app is pointed at production (--real). Run `down`, then `up`.');
  }
  await goto(cdp, '/login');
  await cdp.eval(typeJs('input[type="email"]', 'agent@localhost'));
  await cdp.eval(typeJs('input[type="password"]', 'not-checked-by-fakeapi'));
  await cdp.eval(clickJs('button[type="submit"]'));
  await settle(cdp);
  const at = await cdp.eval('location.pathname');
  if (at === '/login') throw new Error('login did not navigate away from /login');
  return at;
}

// The tour. Ordered the way a person would click through the app.
const TOUR = [
  ['/dashboard', 'dashboard'],
  ['/reservations', 'reservations'],
  ['/reservations/calendar', 'calendar'],
  ['/reservations/availability', 'availability'],
  ['/guests', 'guests'],
  ['/properties', 'properties'],
  ['/finance/cash', 'finance-cash'],
  ['/finance/expenses', 'finance-expenses'],
  ['/housekeeping', 'housekeeping'],
  ['/notifications', 'notifications'],
  ['/settings/audit', 'settings-audit'],
];

// ----------------------------------------------------------------- main ----
async function up() {
  const role = opt('role', 'SUPER_ADMIN');
  const real = flag('real');
  const state = readState();
  state.real = real;

  if (real) {
    log('! --real: Vite will use .env.local → the PRODUCTION Supabase project.');
    log('  No stub, no login (the driver refuses it). Read-only pages only.');
  } else if (!(await portOpen(API_PORT))) {
    state.apiPid = startFakeApi(role);
    await waitPort(API_PORT, 'fakeapi');
    state.startedApi = true;
    log(`✓ fakeapi   :${API_PORT}  (role=${role})`);
  } else {
    log(`• fakeapi   :${API_PORT}  already running (role flag ignored — restart to change it)`);
  }

  if (!(await portOpen(APP_PORT))) {
    state.vitePid = startVite(real);
    await waitPort(APP_PORT, 'vite dev server', 60000);
    state.startedVite = true;
    log(`✓ vite dev  :${APP_PORT}`);
  } else {
    log(`• vite dev  :${APP_PORT}  already running`);
  }

  if (!(await portOpen(CDP_PORT))) {
    state.chromePid = startChrome(flag('mobile'));
    await waitPort(CDP_PORT, 'chrome (CDP)');
    state.startedChrome = true;
    log(`✓ chrome    :${CDP_PORT}  ${flag('mobile') ? '412×915 (mobile)' : '1440×900'}`);
  } else {
    log(`• chrome    :${CDP_PORT}  already running`);
  }

  writeState(state);

  // Install the collector on the live tab (addScriptToEvaluateOnNewDocument
  // only fires on the NEXT document, so run it here too for the current one).
  const cdp = await attach();
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: COLLECTOR });
  await cdp.eval(COLLECTOR);
  cdp.close();
}

/**
 * Swap the signed-in user's role without touching the browser session: restart
 * fakeapi with a new --role, then reload. The fake JWT stays valid (nothing
 * verifies it), so the app just re-reads staff_profiles and re-gates itself.
 */
async function role() {
  const next = (args[0] ?? opt('role', '')).toUpperCase();
  if (!next) die('usage: driver.mjs role RECEPTION');
  const state = readState();
  killTree(state.apiPid);
  // Wait for the socket to actually close. Restarting too early means the new
  // process hits EADDRINUSE and exits while the dying one still answers the
  // health probe — the port looks up, but nothing is really serving.
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline && (await portOpen(API_PORT))) await sleep(200);
  state.apiPid = startFakeApi(next);
  await waitPort(API_PORT, 'fakeapi');
  writeState(state);
  await withPage(async (cdp) => {
    await goto(cdp, '/dashboard');
    const shown = await cdp.eval(
      '(document.body.innerText.match(/^.*$/m) || [""])[0]',
    );
    log(`✓ role=${next}  at ${await cdp.eval('location.pathname')}  (${shown || 'no header text'})`);
  });
}

/** PIDs currently LISTENING on a port. `npm run dev` exits its shell wrapper,
 *  orphaning the real vite process, so tracked PIDs alone are not enough. */
function pidsOnPort(port) {
  const out =
    process.platform === 'win32'
      ? spawnSync('netstat', ['-ano'], { encoding: 'utf8' }).stdout ?? ''
      : spawnSync('lsof', ['-ti', `tcp:${port}`], { encoding: 'utf8' }).stdout ?? '';
  if (process.platform !== 'win32') return out.split('\n').filter(Boolean);
  return [
    ...new Set(
      out
        .split('\n')
        .filter((l) => new RegExp(`:${port}\\s`).test(l) && l.includes('LISTENING'))
        .map((l) => l.trim().split(/\s+/).pop())
        .filter((p) => p && p !== '0'),
    ),
  ];
}

async function down() {
  const state = readState();
  for (const [key, label] of [
    ['chromePid', 'chrome'],
    ['vitePid', 'vite'],
    ['apiPid', 'fakeapi'],
  ]) {
    if (state[key]) {
      killTree(state[key]);
      log(`✓ stopped ${label} (pid ${state[key]})`);
    }
  }
  // Sweep the three ports this driver owns, in case something was orphaned.
  for (const [port, label] of [
    [CDP_PORT, 'chrome'],
    [APP_PORT, 'vite'],
    [API_PORT, 'fakeapi'],
  ]) {
    for (const pid of pidsOnPort(port)) {
      killTree(pid);
      log(`✓ stopped stray ${label} on :${port} (pid ${pid})`);
    }
  }
  if (existsSync(STATE_FILE)) rmSync(STATE_FILE);
}

async function withPage(fn) {
  const cdp = await attach();
  try {
    return await fn(cdp);
  } finally {
    cdp.close();
  }
}

async function smoke() {
  await up();
  const problems = [];
  const files = [];

  await withPage(async (cdp) => {
    const landed = await doLogin(cdp);
    log(`✓ login → ${landed}`);
    files.push(await shot(cdp, '00-after-login'));

    let i = 1;
    for (const [route, name] of TOUR) {
      const at = await goto(cdp, route);
      const file = await shot(cdp, `${String(i).padStart(2, '0')}-${name}`);
      files.push(file);
      const { errors, net } = await drainConsole(cdp);
      const redirected = at !== route;
      const bodyLen = await cdp.eval('(document.body.innerText || "").trim().length');

      // Hard failures: the page threw, or the app rendered nothing at all.
      for (const e of errors) {
        if (e.startsWith('window.onerror') || e.startsWith('unhandledrejection')) {
          problems.push(`${route}: ${e}`);
        }
      }
      if (bodyLen < 20) problems.push(`${route}: rendered almost no text (${bodyLen} chars)`);

      const notes = [];
      if (redirected) notes.push(`→ ${at} (role-gated)`);
      if (errors.length) notes.push(`${errors.length} console.error`);
      if (net.length) notes.push(`${net.length} failed request(s)`);
      log(`  ${route.padEnd(30)} ${path.basename(file).padEnd(24)} ${notes.join('  ')}`);
      i++;
    }
  });

  log(`\n${files.length} screenshots → ${path.relative(APP_ROOT, SHOTS_DIR)}`);
  if (problems.length) {
    console.error(`\n✗ ${problems.length} problem(s):`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  log('✓ smoke passed');
}

const HELP = `
driver.mjs — drive HomeGuru PMS from the shell (zero deps, CDP + installed Chrome)

  up [--role R] [--mobile]  start fakeapi + vite (pointed at fakeapi) + headless Chrome
  down                      stop everything this driver started
  smoke [--role R]          up + login + tour every route + screenshot each (exit 1 on failure)
  role <ROLE>               restart fakeapi as another role and reload (no re-login)

  login                     fill and submit the real login form against the stub
  goto <route>              navigate and wait for the SPA to settle
  shot <name> [--full]      PNG → .claude/skills/run-homeguru-pms/shots.local/<name>.png
  text                      dump the page's visible text
  click <sel|text=Label>    click a selector, or the first control containing Label
  type <sel> <value>        fill a React-controlled input properly
  eval <js>                 evaluate JS in the page, print the JSON result
  console                   drain collected console errors + failed requests
  routes <a,b,c>            goto + shot each route in one go

  --role   SUPER_ADMIN (default) | PROPERTY_MANAGER | RECEPTION | HOUSEKEEPING
           | YETKILI | TEKNIK_PERSONEL | YONETICI_BORNOVA | PERSONEL_BORNOVA
  --mobile 412×915 viewport instead of 1440×900 (this app is mobile-first)
  --real   up only: no stub — Vite uses .env.local (PRODUCTION). Login refused.
`;

const main = {
  up,
  down,
  role,
  smoke,
  help: async () => log(HELP),
  login: () => withPage(async (cdp) => log(`✓ login → ${await doLogin(cdp)}`)),
  goto: () => withPage(async (cdp) => log(await goto(cdp, args[0] ?? '/dashboard'))),
  shot: () => withPage(async (cdp) => log(await shot(cdp, args[0] ?? 'shot'))),
  text: () => withPage(async (cdp) => log(await cdp.eval('document.body.innerText'))),
  click: () => withPage(async (cdp) => log(await cdp.eval(clickJs(args[0] ?? '')))),
  type: () => withPage(async (cdp) => log(await cdp.eval(typeJs(args[0] ?? '', args[1] ?? '')))),
  eval: () => withPage(async (cdp) => log(JSON.stringify(await cdp.eval(args.join(' ')), null, 2))),
  console: () => withPage(async (cdp) => log(JSON.stringify(await drainConsole(cdp), null, 2))),
  routes: () =>
    withPage(async (cdp) => {
      for (const r of (args[0] ?? '').split(',').filter(Boolean)) {
        const at = await goto(cdp, r);
        const file = await shot(cdp, r.replace(/^\//, '').replace(/\//g, '-') || 'root');
        log(`${r} → ${at}  ${path.basename(file)}`);
      }
    }),
};

const handler = main[cmd];
if (!handler) die(`unknown command "${cmd}"\n${HELP}`);
handler().catch((e) => die(e.message ?? String(e)));
