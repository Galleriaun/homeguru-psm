# CLAUDE.md — HomeGuru PMS

Notes for every Claude Code session working in this repo. This repo is **public**: never write secrets, keys, or guest/staff personal data in this file.

- Design: [`ARCHITECTURE.md`](ARCHITECTURE.md). Session state and the go-live order for unreleased work: [`handoff.md`](handoff.md) — read it first.
- Run the app locally with made-up data (never production): `.claude/skills/run-homeguru-pms/` (`SKILL.md`).

## What this is

Property Management System for HomeGuru, a multi-property short-term rental business. It supports any number of hotels (with rooms) and standalone apartments. The app is used in daily production by real staff. Expect zero tolerance for mistakes, especially in anything touching money: verify, don't assume.

## Working rules (owner's, not optional)

**Tests first, then implementation.** Before writing code for a feature or a fix, write the test that proves it, run it and **watch it fail** for the expected reason, then implement until it passes.
- **Database changes:** add the new `PASS N` block to `supabase/tests/rls_smoke_test.sql` **before** writing the migration, then write the migration to make it pass. The owner runs that file in the Supabase SQL editor, so the test and the migration are handed over together.
- **Client logic** (money math, selectors, filters, parsers): there is no unit-test runner. The check is a Node fixture in `tests/*.check.mjs` that imports the real module, and it is added to `npm test`.
- **Bug fixes:** first a test that reproduces the bug, then the fix.
- **Not testable up front** (pure layout or visual work): say so before starting and verify in the browser afterwards. Never skip the test silently.

**Git**
- Never `git add -A`. Stage an explicit file list, then check `git status --short`. Unfinished work often sits in the working tree.
- Never put `Co-Authored-By` or any Claude attribution in a commit message or PR body.
- Commit and push only when your user asks. A push to `main` redeploys the live site, so **before every push run `npm test`, `npm run typecheck`, `npm run lint` and `npm run build`, and push only if all four pass.** Afterwards confirm the GitHub run's `build`, `test` and `deploy` jobs are green. Database changes go live only after the owner has run their migration.

**Production**
- Never log in to or write to the production Supabase database. Read-only diagnostic SQL may be *handed to the owner to run*, and it must return no guest or staff names.
- Don't run the app, even against the local test app, unless asked. Each approval covers that task only.
- Keep verification runs short: say the expected time up front and run the smallest set that answers the question.

**Code**
- Never call `supabase.auth.signOut()` directly, because it signs out every device. Go through `src/lib/signOut.ts`.
- Untrusted in-app links (notifications, push, `?from=`) go through `isSafeInAppPath` (`src/lib/safePath.ts`) before `navigate()`.
- If a row "exists in the database but is missing from the UI", check PostgREST's row limit (the `Content-Range` header) before suspecting caching or RLS. Long lists must page (see `fetchAll`).

## Stack (locked)

- **Frontend:** Vite + React 18 + TypeScript + Tailwind CSS + shadcn/ui
- **PWA:** `vite-plugin-pwa` (installable on iOS and Android through the browser)
- **Calendar:** FullCalendar `resource-timeline`
- **Backend:** Supabase (Postgres, Auth, Storage, Edge Functions, Realtime), EU/Frankfurt
- **Hosting:** GitHub Pages for the frontend (`https://galleriaun.github.io/homeguru-psm/`; the repo slug is `homeguru-psm`)
- **CI/CD:** GitHub Actions: `deploy.yml` (build, then deploy) and `keepalive.yml`

## Critical conventions

- **Guests are not users.** They never log in. Only staff authenticate, and signups are disabled in Supabase. Staff roles: `SUPER_ADMIN`, `PROPERTY_MANAGER`, `YONETICI_BORNOVA`, `RECEPTION`, `HOUSEKEEPING`, `YETKILI`, `PERSONEL_BORNOVA`, `TEKNIK_PERSONEL` (see `src/lib/rbac.ts`).
- **Two property types** with different flows: `HOTEL` (reception handles money) and `APARTMENT` (the housekeeper collects payment on delivery). Permissions depend on the property type.
- **Double-booking prevention** is enforced in the database: `reservations` has `stay_start` + `stay_end`, a generated `stay tstzrange`, and an `EXCLUDE USING gist` constraint. Never bypass it.
- **Branch and region isolation** is enforced by Postgres RLS, never by filtering in the client. `branch_id` comes from the signed-in user, never from the request body.
- **KVKK encryption:** TC kimlik and passport numbers are encrypted at rest with `pgcrypto`. Phone, email and address are plaintext (not special-category data under KVKK) and protected by RBAC plus the audit log.
- **Free-tier mitigations** (while on the Supabase free plan):
  1. The keepalive GitHub Action pings the database every 6 days, which prevents the 7-day auto-pause.
  2. Images are compressed to about 200 KB JPEG, max 1280 px, before any upload (`browser-image-compression`).
  3. No video uploads.
  4. Photo auto-delete is intentionally skipped. This is a known risk; watch storage.
- **Timezone:** Turkey is UTC+3 all year (no DST since 2016). `pg_cron` runs in UTC, so `21:05 UTC` = 00:05 Istanbul.
- **WhatsApp:** today only `wa.me` deep links. For automated guest messages the owner chose Meta's WhatsApp Cloud API directly (not built yet). SMS is the fallback.

## Compliance non-negotiables

- **KBS submissions** are a legal obligation. Every check-in produces a `kbs_submissions` row; an Edge Function submits it with retries.
- **KVKK açık rıza** must be recorded (`consent_given_at`, `consent_version`) before a reservation can become `active`.
- **Audit log:** every access to encrypted fields and every financial state change.
- **Pre-launch checklist** in `ARCHITECTURE.md` section 18.

## Database and secrets

- Migrations live in `supabase/migrations/` and are numbered. The owner runs them by hand in the SQL editor, in order. Check `handoff.md` for written-but-unapplied ones before picking the next number.
- Required Supabase extensions: `pgcrypto`, `btree_gist`, `pg_cron`.
- GitHub repo secrets used by the workflows: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_VAPID_PUBLIC_KEY`, `VITE_GOOGLE_OAUTH_CLIENT_ID`. All are baked into the public bundle and safe by design; RLS is the security boundary. Never add a server-side key (secret key, service role key) to GitHub secrets: anyone with write access can make a workflow print it.

## Known dependency debt — deferred on purpose (updated 2026-12-01)

The owner chose to leave these open. **Do not upgrade any of them without the owner's explicit approval.** When asked, bring proof first: what changes, which APIs the app uses, and a browser check in the local test app. The app is used every day by real staff, and a broken router or service worker takes the whole app down. A bad service worker also stays on installed phones.

On 2026-12-01 a lockfile-only `npm audit fix` (no `--force`) brought `npm audit` from 22 to 12. What is left:

1. **React Router 6.30.6 → v7 (2 alerts).** Owed, not cancelled.
   - Why it can wait: the open-redirect alert is blocked in our own code by `isSafeInAppPath` (`src/lib/safePath.ts`), and the `deserializeErrors` alert needs server rendering, which this app doesn't have.
   - Why it is cheap: only 11 symbols are used (`BrowserRouter`, `Routes`, `Route`, `Link`, `NavLink`, `Navigate`, `Outlet`, `useLocation`, `useNavigate`, `useParams`, `useSearchParams`). There is no data router, no loaders and no SSR.
   - When upgrading: **remove** the two v7 future flags in `src/main.tsx`, because v7 rejects them. Check login, reservations, calendar, finance and notification links in a browser before merging.
2. **vite 5 → 8, with vite-plugin-pwa 0.20 → 1.x.** These are dev and build tools; none of their code ships in the app. `blockOpenInEditor()` in `vite.config.ts` already blocks the launch-editor advisory. The PWA plugin builds the service worker, so treat this upgrade as a service-worker change.
3. **typescript-eslint 7 → 8 (and its minimatch).** Lint only.
4. **glob / workbox-build.** These come in through vite-plugin-pwa and are fixed by item 2.

Never run `npm audit fix --force`, which would do all of these at once. Don't force every `brace-expansion` copy to v5 either: v5 is ESM-only and eslint's chain needs CommonJS.
