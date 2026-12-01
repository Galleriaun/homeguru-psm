---
name: run-homeguru-pms
description: Run, launch, start, drive, smoke-test or screenshot the HomeGuru PMS app locally. Use when you need to see a UI change actually working in the browser, capture screenshots of any screen, or check how a screen looks for a given staff role (SUPER_ADMIN, RECEPTION, HOUSEKEEPING, YETKILI, TEKNIK_PERSONEL…) — without touching the production Supabase.
---

# Run HomeGuru PMS

A Vite + React SPA whose only real backend is the **production** Supabase project
(`.env.local`) holding live guest data. So the harness never logs in there. Instead
`fakeapi.mjs` impersonates Supabase locally and `driver.mjs` drives headless Chrome
over the DevTools Protocol. Zero dependencies are added to the project — Node's
built-in `WebSocket`/`fetch` plus the Chrome already installed on this machine.

All paths below are relative to the repo root (`homeguru-pms/`).

## Prerequisites

Nothing to install. Verified on Node v24.15.0 + Chrome 150 on Windows 11.
Chrome elsewhere: set `CHROME_PATH`. Ports used: 5173 (Vite), 54341 (stub), 9222 (CDP).

## Run it (agent path)

```bash
node .claude/skills/run-homeguru-pms/driver.mjs smoke
```

Starts everything, logs in, visits 11 routes, writes 12 PNGs, exits non-zero if a
page threw or rendered nothing. ~20 s cold. Real output:

```
✓ fakeapi   :54341  (role=SUPER_ADMIN)
✓ vite dev  :5173
✓ chrome    :9222  1440×900
✓ login → /dashboard
  /dashboard                     01-dashboard.png
  /reservations                  02-reservations.png
  ...
12 screenshots → .claude\skills\run-homeguru-pms\shots.local
✓ smoke passed
```

**Then open the PNGs** (`shots.local/`, gitignored). A screenshot you did not look
at proves nothing.

### Driving it by hand

Chrome stays alive between commands, so each call re-attaches to the same tab
(there is no tmux on Windows — this replaces it):

```bash
node .claude/skills/run-homeguru-pms/driver.mjs up          # or: up --mobile --role RECEPTION
node .claude/skills/run-homeguru-pms/driver.mjs login
node .claude/skills/run-homeguru-pms/driver.mjs goto reservations/calendar
node .claude/skills/run-homeguru-pms/driver.mjs shot my-change
node .claude/skills/run-homeguru-pms/driver.mjs text
node .claude/skills/run-homeguru-pms/driver.mjs console
node .claude/skills/run-homeguru-pms/driver.mjs down        # always finish with this
```

| command | what it does |
|---|---|
| `up [--role R] [--mobile] [--real]` | start stub + Vite + headless Chrome |
| `down` | stop everything, including anything orphaned on the three ports |
| `smoke [--role R]` | up + login + tour + screenshots, exit 1 on failure |
| `role <ROLE>` | restart the stub as another role and reload — no re-login |
| `goto <route>` · `shot <name> [--full]` · `text` | navigate / capture / dump visible text |
| `click <sel\|text=Label>` · `type <sel> <value>` | interact (typing handles React inputs) |
| `eval <js>` · `console` | evaluate in-page / drain console errors + failed requests |
| `routes a,b,c` | goto + shot several routes in one call |

### Checking a role

RBAC is this app's crux (`src/App.tsx` gates ~30 routes), and the role is a flag:

```bash
node .claude/skills/run-homeguru-pms/driver.mjs role TEKNIK_PERSONEL
node .claude/skills/run-homeguru-pms/driver.mjs goto guests        # → /dashboard (blocked)
node .claude/skills/run-homeguru-pms/driver.mjs goto housekeeping  # → /housekeeping (allowed)
```

Verified: `RECEPTION` loses Temizlik/Finans in the nav and is bounced from
`/finance/cash` and `/settings/audit`; `TEKNIK_PERSONEL` is bounced from `/guests`
and `/properties`. Roles: `SUPER_ADMIN` `PROPERTY_MANAGER` `YONETICI_BORNOVA`
`RECEPTION` `HOUSEKEEPING` `YETKILI` `PERSONEL_BORNOVA` `TEKNIK_PERSONEL`.

### Against the real (production) config

```bash
node .claude/skills/run-homeguru-pms/driver.mjs down
node .claude/skills/run-homeguru-pms/driver.mjs up --real
node .claude/skills/run-homeguru-pms/driver.mjs goto login
node .claude/skills/run-homeguru-pms/driver.mjs shot real-login
```

`--real` drops the stub so Vite uses `.env.local`. `login` is **refused** in this
mode — those credentials would be a real auth attempt against a live project. Use
it only to confirm the app boots against the real config.

## Human path

```bash
npm run dev          # http://localhost:5173 — talks to PRODUCTION Supabase
```

Pointing a normal dev server at the stub instead (shell env beats `.env.local`):

```bash
node .claude/skills/run-homeguru-pms/fakeapi.mjs --port 54341 --role SUPER_ADMIN &
VITE_SUPABASE_URL=http://127.0.0.1:54341 VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_fake npm run dev
```

Log in with anything (`agent@localhost` / any password) — the stub accepts all.

## Checks

```bash
npm run typecheck    # ~12 s, clean
npm run build        # ~26 s, clean (main chunk 433 kB / 99.8 kB gzip)
npm run lint         # ~8 s, clean
```

There is no unit/e2e test suite. Database behaviour (RLS, the 133 migrations) is
**not** covered here — run `supabase/tests/rls_smoke_test.sql` in the SQL editor.

## What the stub does and does not do

`fakeapi.mjs` serves GoTrue (`token`/`user`/`logout`, unsigned JWT), PostgREST-shaped
reads from `fixtures.json`, `rpc/*`, and a gray 1×1 PNG for any storage object.
Add rows to `fixtures.json` to make a screen non-empty; a table that is absent
returns `[]`. Date tokens `@date`, `@ts+2`, `@now` resolve at start, so fixture
stays are always relative to today.

Only `eq` filters are honoured — `gte`/`lt`/`neq`/`or` are ignored, so the Panel's
counts are approximate (it reports 2 check-ins today from 2 total reservations).
**It proves the UI renders; it never proves a query is correct.**

### Changing the stub's answers while the page is open

`POST http://127.0.0.1:54341/__control` with a JSON body (added 2026-10-07). This
is how a screen is watched reacting to a failure, or to time passing:

| body | effect |
|---|---|
| `{"reset": true}` | back to `fixtures.json` |
| `{"fail": ["rpc/cleaning_snapshot", "housekeeping_issues"]}` | those answer HTTP 500 |
| `{"rpcError": {"create_guest": {"code": "HG409", "message": "…"}}}` | that rpc answers HTTP 400 with this error |
| `{"rpc": {"cleaning_snapshot": { … }}}` | replaces that rpc's answer |
| `{"fail": ["auth/v1/logout"]}` | the sign-out request answers HTTP 500 (added 2026-10-07, evening) |

`GET http://127.0.0.1:54341/__requests` returns every request the page has made
since the last `{"reset": true}` — method, path and query, e.g.
`POST /auth/v1/logout?scope=local`. That is how a check sees WHAT the app asked
for, not just that the screen moved on.

There is no service worker under `vite dev`, so the browser never holds a push
subscription here: "Bildirimleri Etkinleştir" cannot succeed, and the Bildirim
Ayarları switches take their device-only path (browser storage, no row write).

`cleaning_snapshot`'s `server_now` is always the stub's clock at the moment of the
call, like the real function's `now()` — so a stay that "ends in 40 seconds" does
end, and the Temizlik screen can be watched turning a unit Kirli by itself.
Without an `rpc.cleaning_snapshot` (fixture or control) Temizlik shows
*"Temizlik verisi okunamadı"*: that is a fixture gap, not a broken app.
To make the screen believe it came back into view:
`driver.mjs eval "document.dispatchEvent(new Event('visibilitychange'))"`.

## Gotchas

- **Vite binds IPv6 `[::1]` only.** `curl 127.0.0.1:5173` is refused while
  `localhost:5173` answers. The stub and CDP are the opposite (IPv4 only). The
  driver probes both.
- **Git Bash mangles route arguments.** `goto /guests` arrives as
  `C:/Program Files/Git/guests`. The driver strips that, but prefer the
  slash-less form (`goto guests`) or use PowerShell.
- **Child servers must be `detached: true` on Windows**, otherwise they share the
  calling shell's job object and die the moment that command returns — the next
  driver command then finds nothing listening and the app shows *"Hesabınıza henüz
  bir rol atanmadı"* (profile fetch failed).
- **`npm run dev` orphans the real Vite process** when its shell wrapper exits, so
  killing the tracked PID is not enough; `down` also sweeps the three ports.
- **Restarting the stub too fast** hits `EADDRINUSE` while the dying process still
  answers the health probe — port looks up, nothing serves. `role` waits for close.
- **Typing into React inputs** needs the native value setter + a bubbling `input`
  event; assigning `.value` fills the box but leaves state empty.
- **The page collector is installed via `Page.addScriptToEvaluateOnNewDocument`** so
  it survives navigations — each CLI invocation is a fresh CDP session, so plain
  console events from earlier commands are otherwise lost.
- **Calendar shows only `region == null` properties** in its default "Ana Grup"
  view; a fixture with any other region renders an empty grid.
- **Kasa needs a `cash_accounts` row**, else it renders *"Kasa bulunamadı. Kasa
  migration'ları uygulanmalı."* — that is a fixture gap, not a broken app.

## Troubleshooting

| symptom | fix |
|---|---|
| `no Chrome on CDP port 9222` | `driver.mjs up` first |
| `vite dev server did not come up` | something else holds 5173 → `driver.mjs down`, retry |
| `Cannot navigate to invalid URL` | Git Bash path mangling → drop the leading slash |
| Page shows "rol atanmadı" | stub died → `down` then `up` |
| `role X` seems ignored | a stub started outside the driver is still up → `down` first |
| Screenshots blank | you screenshotted before `login`, or the route is role-blocked |
| Chrome left running | `driver.mjs down` (sweeps ports 5173 / 54341 / 9222) |
