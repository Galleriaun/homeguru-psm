# CLAUDE.md — HomeGuru PMS

Notes for every Claude Code session working in this repo. This repo is **public**: never write secrets, keys, or guest/staff personal data in this file.

- Design: [`ARCHITECTURE.md`](ARCHITECTURE.md). Session state and the go-live order for unreleased work: [`handoff.md`](handoff.md) — read it first.
- Run the app locally with made-up data (never production): `.claude/skills/run-homeguru-pms/` (`SKILL.md`).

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
