# HomeGuru PMS — session handoff (2026-10-07 22:20, the session that added per-device logout and notification switches)

Project: `C:\Users\Lrx\homeguru-pms` (Vite + React + TS + Supabase, deployed to GitHub Pages at https://galleriaun.github.io/homeguru-psm/ — the URL slug is spelled `homeguru-psm`, the local folder is `homeguru-pms`).

This file replaces the earlier 2026-10-07 handoffs. Since 2026-12-01 it is committed (owner's decision, so collaborators' Claude sessions can read it). The repo is public: never write secrets, guests' or staff's personal data, or production keys in it.

## READ FIRST — Claude sessions run by a collaborator (added 2026-12-01)

If you are a Claude session working for someone **other than the owner**, these rules apply on top of `CLAUDE.md`. The app is in daily use by real staff, with real money and guest personal data (KVKK). Move slowly, and ask instead of assuming. **When unsure, stop and ask your user. Do not guess, and do not "just try it".**

**Needs the owner's explicit approval first.** Your user's word alone is not enough for these. Ask your user to get the owner's OK in writing:
- Any SQL on the production database, read-only or not. Write it and hand it over; the owner runs it.
- Anything in the Supabase dashboard: Edge Functions, secrets, Auth settings, storage, extensions, members.
- New, rotated or exposed keys and secrets, and any change to `.github/workflows/`, repo settings or branch rules.
- Dependency upgrades beyond a lockfile-only patch (see "Known dependency debt" in `CLAUDE.md`).
- Deleting anything: files, branches, tables, rows, storage objects.

**Pushing to `main` (no owner approval needed, but these checks are)**
- A push to `main` redeploys the live site. **Before every push, run all four and push only if all four pass:** `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`. Never push with a failing or skipped check, and never comment out a test to make it pass.
- The deploy runs the tests again and doesn't update the site if they fail. That's a safety net, not a reason to skip the local run.
- After the push, check that the GitHub run's `build`, `test` and `deploy` jobs are all green, and tell your user. If the live site breaks, `git revert` the commit and push again at once.
- If a change touches the database, it must not go live before the owner has run its migration. Say so, and wait.
- Bigger changes go on a branch first. Never `git push --force`, and never rewrite history on `main`.

**Always**
- Stage files by name; never `git add -A`. One change per commit, with a message that says what changed and how it was tested.
- Tests first (`CLAUDE.md`), and report failures as they are.
- New migrations take the next free number. 148 is the last one applied as of 2026-12-01; check `supabase/migrations/` and this file before choosing one. Add the smoke-test `PASS` block first. Never apply a migration yourself.
- Check the UI only with the local test app (`.claude/skills/run-homeguru-pms/`, made-up data). Never log in to production, and never use real guest or staff data in tests, screenshots, commits or pull requests.
- The repo is public: no keys, passwords, e-mails, phone numbers or guest data in code, commits, pull requests or this file.
- Don't rewrite the owner's sections of this file. Add your notes under a dated heading of your own at the end.

## Where things stand

**GO-LIVE DONE on 2026-12-01 — the bullets below this box are the state BEFORE it, kept as history.**
- Owner ran 146, 147, 148 in the SQL editor → all three `OK`; then the whole `rls_smoke_test.sql` → `ALL TESTS PASSED (rolled back)` (incl. PASS 36–38). *(owner's word)*
- Owner deployed the new `send-push` from the dashboard. Test call through `supabase/tests/send_push_test.sql` (request 66175) answered `200 {"sent":3,"total":3,"muted":0,"expired":0}` — the `muted` key exists only in the new function — and the pop-up arrived. *(owner's word + the reply they pasted)*
- The 54-file batch is pushed as `8fbdfd3`; GitHub's `build`, `test` and `deploy` jobs all succeeded and the site answers 200. *(checked)*
- The Uzat / Geç Çıkış reload workaround is no longer needed; Çıkış Yap now logs out only that device.
- **Still open after go-live:** (1) the owner's three checks under "The owner's checks after go-live" — check 1: phone still logged in right after Çıkış Yap on the PC (owner, 2026-12-01); the after-an-hour look, check 2 and check 3 not reported yet; (2) DONE 2026-12-01 — the owner ran the query "Tamamlandı although their end is still ahead" after go-live: no rows, nothing to fix; (3) 146's KB figure was not noted — if the Temizlik screen feels slow, rerun 146's summary or measure one refresh; (4) `supabase/tests/send_push_test.sql` stays untracked on purpose (it takes a login e-mail; the repo is public).

Each line says how it is known. "Checked" = read from git / the folder at the time of writing. "Owner's word" = the agent cannot see production.

- **Live site and live database are unchanged since the batch.** `main` = `origin/main` = `9d2dd4c`; 144 and 145 are applied; the smoke test passed through PASS 35 on production. *(checked for git, 2026-10-07 22:20; owner's word for the database: asked that evening, the owner answered "Nothing run yet")*
- **Two pieces of work are WRITTEN and VERIFIED LOCALLY and sit together in the working tree. Nothing of them is committed, pushed, applied or deployed:**
  1. the 15 review fixes (migrations 146, 147) — described below, unchanged;
  2. per-device logout and per-device notification switches (migration 148 + the `send-push` function + app) — its own section below;
  3. the "← Geri" loop fix on the reservation form (app only, no migration) — its own section below.
  Together with the "← Geri" fix below: 39 modified files and 15 new ones. The last full run (`npm test` 1,273 checks, typecheck, lint, build — all green) came after the last edit, so it covers the files exactly as they are. *(checked 2026-10-07 about 23:30: `git status --short`)*
- **Migrations 146, 147 and 148 exist as files and have NOT been run on production.** The smoke test file in the working tree now REQUIRES all three — run against production before they are applied it stops at "migration 146 not applied". That is intended.
- **The `send-push` Edge Function on production is the OLD one.** The new one is in `supabase/functions/send-push/index.ts` and has to be deployed by the owner from the Supabase dashboard (step 5 below). Which version is deployed today is not known — the repo's file may be newer than it in other ways too (it carries the deferred, inactive `PUSH_SECRET` check).
- **The git commands handed to the owner earlier on 2026-10-07 (36 files) are SUPERSEDED** by the set below (now 54 files; a 52-file version was handed over at about 22:05, before the "← Geri" fix added two files — the owner must use the 54-file one) together with the go-live order. The owner's only message after that was a question — whether devices with notifications enabled would be reset (no; see "Asked afterwards" in the per-device section) — and then the request to update this file. Nothing was reported as run. **Whether any step has been run since is NOT known.**
- **Until 146 is live, the workaround still applies on the live site:** reload the Takvim or the reservation page before using Uzat or Geç Çıkış after 11:00.
- **Until the whole go-live is done, Çıkış Yap on one device still logs every device out** (within an hour), and the Bildirim Ayarları switches are still shared by the account.
- **The local harness is stopped** (`driver.mjs down` was run); nothing is listening on 5173 / 54341 / 9222. *(checked at the time)*

- **2026-12-01: lockfile-only security update committed on its own** (`npm audit fix`, no `--force`; npm audit 22 → 12). React Router 6.30.4 → 6.30.6 (+ @remix-run/router 1.23.4) is the only change in the live bundle: `navigate()` / `<Link>` no longer pass outside addresses through; every in-app path resolves exactly as before (old/new router compared on the app's link shapes). The batch above was re-checked on top of it — `npm test` 1,273, typecheck, lint, build green; local test app smoke + back-navigation + deep link + RECEPTION redirect clean. The batch's `git add` list is unchanged (it never included `package-lock.json`). Still open: React Router v7 (2 alerts), vite 5 → 8 + vite-plugin-pwa, typescript-eslint 7 → 8, glob / workbox-build — all owed, none in this update.

**First step of the next session:** ask the owner where the go-live stands (below), for the KB number 146 printed, and whether the `send-push` deploy went through. Do not assume any step was run. If everything is done, confirm the deploy run on GitHub (it now has a `test` job — a red mark means the site was NOT updated), then do "After go-live" in both sections below. If the owner reports an error, see "If a step fails".

## Go-live order (owner) — database first, then the function, then the app

1. Run `supabase/migrations/146_reservation_status_bookkeeping.sql` → last message `146 OK — …`. It prints how many units have a mark, how many stays are in the window and **about how many KB one Temizlik refresh downloads at most** — note that number.
2. Run `supabase/migrations/147_guest_followups.sql` → `147 OK — …`.
3. Run `supabase/migrations/148_device_notification_switches.sql` → `148 OK — …` (it says how many devices are on file).
4. Run the whole `supabase/tests/rls_smoke_test.sql` → `ALL TESTS PASSED (rolled back)`, including PASS 36, 37 and 38.
5. Deploy `send-push` from the Supabase dashboard:
   1. Edge Functions → `send-push`. Click **Download** (top right) and keep that file. It is the way back: the dashboard keeps no versions.
   2. Open the function's code. Replace the WHOLE content of `index.ts` with the whole content of `supabase/functions/send-push/index.ts` from this folder. Click **Deploy updates**.
   3. Change nothing else — no setting, no secret, no "Verify JWT" switch.
   4. Check: the function's Invocations / Logs show the next call answered 200, and the next notification still arrives on a device.
6. Only then the push — the four commands below, in order.

```bash
git add .github/workflows/deploy.yml package.json src/components/NotificationSettingsCard.tsx src/components/QuickAddGuestModal.tsx src/hooks/useAuth.ts src/lib/cariHesap.ts src/lib/cleaningState.ts src/lib/paymentStatus.ts src/lib/push.ts src/lib/queries/dashboard.ts src/lib/queries/guests.ts src/lib/queries/housekeeping.ts src/lib/queries/ledger.ts src/lib/queries/notification_preferences.ts src/lib/queries/payments.ts src/lib/reservationStatus.ts src/lib/utils.ts src/pages/DashboardPage.tsx src/pages/PendingApprovalPage.tsx src/pages/ResetPasswordPage.tsx src/pages/guests/GuestFormPage.tsx src/pages/housekeeping/HousekeepingPage.tsx src/pages/reservations/LateCheckoutModal.tsx src/pages/reservations/ReservationDetailPage.tsx src/pages/reservations/ReservationFormPage.tsx src/pages/reservations/ReservationsCalendarPage.tsx src/pages/reservations/ReservationsListPage.tsx src/pages/settings/AuditLogPage.tsx src/pages/settings/ProfilePage.tsx src/types/database.ts supabase/functions/send-push/index.ts supabase/tests/rls_smoke_test.sql tests/cleaningState.check.mjs tests/paymentStatus.check.mjs tests/queries.check.mjs tests/reservationStatus.check.mjs tests/support/fakeSupabase.mjs tests/support/harness.mjs tests/wire.check.mjs src/lib/amount.ts src/lib/auditText.ts src/lib/backNav.ts src/lib/deviceMutes.ts src/lib/signOut.ts supabase/migrations/146_reservation_status_bookkeeping.sql supabase/migrations/147_guest_followups.sql supabase/migrations/148_device_notification_switches.sql tests/amount.check.mjs tests/auditText.check.mjs tests/backNav.check.mjs tests/deviceMutes.check.mjs tests/sendPush.check.mjs tests/signOut.check.mjs tests/support/edgeDeps.mjs
```

```bash
git status --short
```

After the add, nothing may be left unstaged except ` M handoff.md` if this file was edited again (since 2026-12-01 it and `.claude/skills/` are committed; screenshots in `shots.local/` stay ignored by `*.local`). (54 files staged: 39 modified, 15 new.)

```bash
git commit -m "Status rule in the database, cleaning snapshot, audited guest lookup, per-device logout and notification switches, Geri loop on the reservation form, tests gate the deploy (146, 147, 148)"
```

```bash
git push origin main
```

If anything in `src/`, `tests/`, `supabase/` or `.github/` is edited again before the push, re-run `npm test`, typecheck, lint and build, and rebuild the `git add` list from `git status --short` — never from memory.

**Why this order, and what is visible in between**

- Database first is safe for the app that is live now, including phones still running the old cached app. After step 2 one thing is visible until the deploy: a duplicate TC reads "…mevcut misafiri kullanın. (HG409)" without a name. After step 3 nothing is visible: nothing reads the new column yet.
- **The new app before the database is NOT safe:** Temizlik and the Panel's Kirli tile would fail to load (146), and the Profil notification section would fail to load (148).
- After step 5 one thing changes at once, by the owner's choice: the Bildirimler list (bell) starts showing events a staff member had switched off. Pop-ups are unchanged until a device opens the new app.
- **The function before the app, not after.** The new app writes each device's switches where only the new function reads them; with the old function still deployed, flipping a switch would do nothing. The reverse is harmless: the new function works with the old app, and it also works on a database without 148 (it reads the row whole).

If a migration stops with an error, nothing of it stays applied (each file is one transaction). Send the message; do not retry by hand. All three files are safe to re-run and have an UNDO block at the bottom.

### If a step fails

These are the stops that cannot be ruled out locally, and what each means. In every case: nothing is half-applied, and the live app keeps working.

- **146 stops with "BEFORE UPDATE trigger(s) fire AFTER reservations_status_bookkeeping: …"** — production has a BEFORE trigger on `reservations` that the repo's migrations do not show (or 137's `reservations_pin_sms_enabled_trg` would NOT cause this — it sorts before). Read that trigger's function before doing anything: if it does not write `status` or `completed_at`, the check can be relaxed for that name; if it does, the design needs another look.
- **146 stops with "the reservations_no_overlap constraint (066) is missing"** — the constraint has another name on production. Do not rename it blindly; ask the owner for `select conname, pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.reservations'::regclass and contype = 'x';` first.
- **147 stops with "create_guest / update_guest is not the version migration 141 defines"** — production holds a different body than the repo. Do NOT force it: 147 would paste 141's text over whatever is there. Get the live definition (`select pg_get_functiondef('public.create_guest(text,text,text,text,text,text,text,boolean,text)'::regprocedure);`) and compare.
- **148 stops with a message starting "148:"** — its own check. "push_subscriptions is missing" would mean 050's table has another name on production; the three others (wrong type / NOT NULL / has a default) can only mean a column called `muted_events` already existed there. Ask for `select column_name, data_type, is_nullable, column_default from information_schema.columns where table_name = 'push_subscriptions';` before anything else.
- **The smoke test fails in PASS 36, 37 or 38 after the migrations said OK** — the message names the check (`FAIL 36b: …`, `FAIL 38c: …`). The local database has stand-ins for Vault / pgcrypto / the push sender and only the triggers listed under "Local Postgres", so a real difference is possible. Reproduce it in the local harness first (`h146.mjs`, `h148.mjs`), then decide; the migrations have UNDO blocks if the owner wants to go back. A `FAIL 38c` would mean the own-rows policies of 050 are not what the repo shows — that would be a finding about production, not about 148.
- **The smoke test fails in PASS 01–35** — one of those can only have been changed by 146's trigger (it now runs on every reservation insert / update) or by 147's functions. PASS 35(c) and (d) are the ones that call the changed functions. 148 adds a column nothing in PASS 01–37 reads.
- **After the `send-push` deploy notifications stop arriving, or its Invocations show errors** — put the downloaded file back (paste it over `index.ts`, Deploy updates) and send what the Logs say. Things to look at then: whether the editor really held one file named `index.ts`; whether a setting moved (the function is called by the database with a key from Vault — memory note `vault-service-role-key-stale` — and stops answering if its JWT check is changed).
- **The dashboard shows `send-push` with more than one file, or the Download is very different from the repo's file** — stop before deploying and report it. The repo's function is one file.
- **The GitHub run is red on the `test` job** — the site was not updated and the database / function are already on the new version. That is the safe side (old app + new database + new function works). Read the job log; the tests ran green on Node v24.15.0 on Windows, CI is Node 24 on Ubuntu.

## Apple TV look — concept only, no app code (2026-10-07 / 08)

The owner wants the app to look like the Apple TV app: **only the look**, the structure of each
screen stays about 80% as it is. So far this is a concept page, nothing in `src/` was touched and
nothing of it is in the go-live batch.

- Page: https://claude.ai/artifact/6LBhjxXm5ogwMrci2DwvL7 (private, Version 27). From a new
  session, read it with the Artifact tool and publish with that `url` to keep the link.
- 19 phone screens, dark and light, navigable inside the phone: Ana Sayfa; Rezervasyonlar, Takvim,
  Müsaitlik, Rezervasyon Detay, Yeni Rezervasyon; Temizlik; Personel, Giderler, Kasa, Borçlar,
  Onaylar; Misafirler, Misafir Detay; Mülkler, Mülk Detay; Bildirimler, Profil, Giriş.
- Owner's decisions on Ana Sayfa (made over many rounds, keep them): title "Ana Sayfa" (not Panel);
  small picture banner with "Hoş geldin" and "+ Rezervasyon"; Bugün = big Şu An Aktif + "Bugün
  Giriş" / "Bugün Çıkış" buttons, then Açık Sorun and Kirli Daireler without icons; Onay Bekleyen
  Tahsilat removed from Bugün; Hızlı İşlemler as one list in the order Müsaitlik Ara, Yeni Misafir,
  Sorunlar, Gider Ekle, Tahsilat Onayları, white icons on soft coloured squares, no sideways
  scrolling, Google Talepleri hidden; floating menu bar with six items in the order Ana Sayfa,
  Rezrvasyn, Temizlik, Finans, Misafirler, Mülkler.
- Not yet decided by the owner (listed on the page): the menu bar replacing the drawer, with
  Denetim Kaydı / Çöp Kutusu / Mesaj Şablonları / theme moving into Profil; white-or-black main
  button instead of blue and green; İptal Et and Sil at the bottom of Rezervasyon Detay; real photos.
- Owner's decisions on the other screens (2026-10-08 / 10, page is now Version 37):
  - **Filters stay on the screen, one tap, today's names and order.** Menus and a filter button
    were tried and rejected ("killed the quick access, users are familiar with the old concept").
    A grid of equal cells and icon tiles for the Finans pages were also rejected.
  - **Filter look = "4": soft grey pills, the chosen one blue** (`#0a84ff`). A switch between sets
    of data (Liste/Takvim/Müsaitlik, Tüm Mülkler/Binalar/Daireler, Genel/Bornova) keeps the boxed
    control. Finans pages are five words in a row, the current one bright and underlined.
  - Rezervasyonlar: search box BELOW the filters; "+ Yeni" is a small floating button, centred,
    just above the menu bar.
  - One sizing scale on all new screens (controls 38px, small buttons 32–34px, list lines ≥52px,
    second lines 13px); Ana Sayfa keeps its own agreed sizes.
- **Work continues in Claude Design** (owner request 2026-10-14): the same concept is now a Design
  canvas, https://claude.ai/artifact/Vq5FJgPA4f1oWCm5xo28dz — 19 phone artboards + the menu bar as a
  shared component (`TabBar.dc.html`), each screen with a Koyu/Açık tweak, links between screens work
  in Play. It matches concept page Version 41 (filters look 4, search under the filters on
  Rezervasyonlar, small centred "+ Yeni", Liste/Takvim with names, Müsaitlik = magnifying glass).
  Source files are in the session scratchpad `design/project/`; from a new session, read the canvas
  with the Artifact tool instead. The old concept page stays as a reference only.
- The owner has commented only on filters, sizes and Rezervasyonlar; the rest of the 18 screens
  have not been reviewed one by one.
- Building it into the app is a separate, later step and needs its own plan (visual work: say up
  front it cannot be tested first, verify in the browser).

## "← Geri" loop on the reservation form (written 2026-10-07, late evening)

**The owner's report:** Rezervasyonlar → Detay → Düzenle; "← Geri" went to the Detay, the next "← Geri" went back to Düzenle instead of the list.

**Cause:** the Detay's "← Geri" steps one entry back; the form's "← Geri" / "İptal" were links to the Detay, which ADD an entry (Liste → Detay → Düzenle → Detay). Kaydet had the sibling fault (it left the Detay in the history twice, so the first "← Geri" did nothing).

**Fix (plan approved by the owner):**
- `src/lib/backNav.ts` (new): `backStep`, `reservationFormFallback` (`?from=` now goes through `isSafeInAppPath`), `afterEditSave`.
- `ReservationFormPage.tsx`: "← Geri" and "İptal" step back; Kaydet on Düzenle steps back to the Detay when it was opened from there, else replaces as before.
- `ReservationDetailPage.tsx`: the Düzenle link carries `state={{ fromDetail: true }}`; its own `goBack` uses `backStep` (same behaviour).
- `tests/backNav.check.mjs` (new, 58 checks, in `npm test`): replays every path on the router's own in-memory history (`@remix-run/router`).
- **Deliberate change, in the approved plan:** Takvim → Düzenle → "← Geri" now returns to the Takvim, not to the Detay.

**Verified:** test written first and seen red (as "module missing" — said up front); `npm test` 1,273, typecheck, lint, build green; on screen in the local harness (approved through the plan, now used up): Liste → Detay → Düzenle → Geri → Geri = Liste; the same with İptal; … → Kaydet → Geri = Liste (PATCH sent, Detay re-read); Takvim → Düzenle → Geri = Takvim; Takvim → Düzenle → Kaydet → Geri = Takvim. Harness stopped, ports free. No deliberate breaks were run for this fix.

**Not checked:** the phone's own back gesture in the installed app. **Not fixed, told to the owner:** the Misafir and Mülk forms' Kaydet leaves the detail page in the history twice (first "← Geri" there does nothing); a form opened directly by typed address still loops with its detail page (push fallback, same as the other forms).

## Per-device logout and notification switches (written 2026-10-07, evening)

**The owner's request:** "I want the settings saved per device. When I logged out in my PC it shouldn't logged out on phone."

**Cause of the logout, confirmed in the code and in Supabase's documentation:** `useAuth.signOut()` called `supabase.auth.signOut()` with no scope; supabase-js (2.105.4 installed) then asks for `scope=global`, which ends every session of the account. The other device drops out when its token expires, up to an hour later.

**The owner's decisions (asked, answered the same evening):**

| Question | Answer |
|---|---|
| What is per device | the login AND the Bildirim Ayarları switches |
| Notifications after Çıkış Yap | stop on that device; one tap on "Bildirimleri Etkinleştir" after the next login |
| Bildirimler list (bell) | always shows everything the role receives; the switches only decide what pops up on a device |
| Shipping | with the pending batch, not on its own |
| Deploying `send-push` | the owner was not sure how it was deployed before → steps written for the dashboard; the function stays one file |

### Asked afterwards (2026-10-07, about 22:10)

**"The devices with push notification enabled are not going to revert back, right? They are going to stay as it is."** Answered: yes, they stay enabled. Keep to this answer; it follows from the code:

- 148 only adds an empty column — no row of `push_subscriptions` is changed or deleted.
- The new `send-push` sends to the same devices as before; a device that has not opened the new app follows the account switches exactly as today.
- The new app never turns notifications on or off by itself. Opening Profil only copies the account's current event switches onto the device as its starting point, so the switches look the same as before.
- A device's notifications are turned off in two cases only, both on that device: Çıkış Yap there, or finishing a password change there ("Giriş Yap" signs that device out too). One tap on "Bildirimleri Etkinleştir" after logging in brings them back, with the device's switches as they were.
- If the function deploy (step 5) went wrong, notifications would stop ARRIVING until the downloaded copy is pasted back; the devices would still be enabled.
- Not part of this go-live and not changed by it: the roughly monthly loss of subscriptions (memory note `push-subscriptions-evicted-monthly`).

### How it behaves (design, as built)

**Çıkış Yap — `src/lib/signOut.ts`, the only place that may call `supabase.auth.signOut`**
- One sequence for every sign-out: (1) delete this browser's `push_subscriptions` row, found by its endpoint — a failure stops here with nothing changed; (2) the browser drops its own subscription, at most 5 seconds, never blocks; (3) end the session with an explicit scope — a failure is shown and the device stays logged in.
- `signOutThisDevice()` = `scope: 'local'`: Profil → Çıkış Yap, and the "Hesabınız onay bekliyor" screen. `signOutEverywhere()` = `scope: 'global'`: the password-reset screen only — **after a password change every device is logged out, on purpose, as before.**
- A 401 on the row delete does not block the logout (a session the server no longer accepts could never delete the row; step 2 is what stops the notifications then).
- A failed logout used to land silently back in the app. Now the dialog stays open with "Çıkış yapılamadı. …".
- The dialog says: "Yalnızca bu cihazdaki oturumunuz kapatılır; diğer cihazlarınızda oturumunuz açık kalır. Bu cihaza artık bildirim gönderilmez."

**148 — `push_subscriptions.muted_events text[]`**
- `NULL` = this device has no list of its own yet and follows the account's old switches (`notification_preferences`), exactly as before. An array = the COMPLETE list of events switched off on this device; `{}` = everything on.
- No default, no backfill, at most 50 entries, no policy change (050's own-rows policies cover the column). `notification_preferences` is untouched and nothing in the new app writes it.

**`send-push`**
- The Bildirimler row is written for EVERY recipient. (Before: an account that had switched the event off got no row.)
- The pop-up is decided per device: own list → skipped when the event is in it; `NULL` → the account switch decides.
- Reads subscriptions with `select('*')`, so it also runs on a database without 148.
- Answers `{ sent, total, muted, expired }`; `{ sent: 0, reason: 'all muted' }` when every device has the event off. The old reason `'all opted out'` is gone.

**App — `src/lib/deviceMutes.ts` (rules), `deviceMutesIO()` in `src/lib/queries/notification_preferences.ts` (real reads / writes)**
- A device's list lives on its row (what the function reads) and in the browser's storage under `homeguru-notif-mutes:<user id>` (what survives a logout or a dropped subscription).
- Opening Bildirim Ayarları: the row's list wins; else the device's copy (and it is put back on the row); else the device starts from the account's switches and that becomes its own list — the row first, the device copy only once the row has it.
- A tap writes the row (when notifications are on here), then the device copy. A failed row write puts the switch back and shows the error.
- "Bildirimleri Etkinleştir" sends the device's list with the new subscription (`withDeviceMutes`) — that is how the switches come back after a logout.
- A device with notifications turned off keeps its switches on the device only; they apply once notifications are enabled.

### How it was verified (2026-10-07)

- **Tests first, each seen red before the code.** Sign-out: against today's behaviour the wire showed `logout?scope=global` (19 of 32 checks red). PASS 38: red in the local Postgres (`column "muted_events" does not exist`, preflight "148 not applied"). `send-push`: against the old file exactly the 12 new-rule checks were red and the 33 old-behaviour checks green. Device rules: red only as "module missing" (new code, nothing to reproduce).
- **Node:** `npm test` 1,215 checks (1,058 before: + signOut 35, deviceMutes 77, sendPush 45), typecheck, lint, build clean.
- **`send-push` is tested from its REAL file:** `tests/sendPush.check.mjs` loads `supabase/functions/send-push/index.ts` in Node with stand-ins for `Deno` and its two imports (`tests/support/edgeDeps.mjs`) and calls the handler. It is the only automated check on that file — `supabase/` is outside typecheck and lint, and there is no Deno on this machine.
- **Local Postgres (PGlite), real migration text:** real 148 runs to `148 OK`, twice; preflight stops before / passes after; PASS 38 green and leaves no row; an insert that does not name the column gets NULL; the UNDO block goes back and re-applies; the whole smoke file compiles.
- **Deliberate breaks:** 8 of 8 database breaks caught by the right PASS 38 check; 4 of 4 damaged 148 texts refused by its own verification with nothing left applied; 33 of 33 breaks of the app / function rules caught, files restored byte for byte.
- **On screen (local harness, made-up data, the four approved checks):** Çıkış Yap → new dialog sentence → request `POST /auth/v1/logout?scope=local` → Giriş; the same with the logout forced to fail → dialog stays open with the error, still logged in; one switch off → reload → still off, zero writes to `notification_preferences`; password reset → "Giriş Yap" → `logout?scope=global`.
- **Not provable on this computer:** two real devices; real push delivery; the function running on Supabase; the path where a device HAS a push subscription on screen (the harness has no service worker — Node tests cover it on the wire).

### The owner's checks after go-live

1. Log in on PC and phone. Çıkış Yap on the PC. The phone must still be logged in — **look again after more than an hour**, because the old fault only showed after that long.
2. The next notification must reach the phone and not the logged-out PC.
3. On the PC, log in again and tap "Bildirimleri Etkinleştir". Switch one event off there. The next such event: pop-up on the phone, none on the PC, and both show it in the Bildirimler list.

### Left alone by this work, on purpose

- After a password change every device is logged out.
- A device that drops out WITHOUT Çıkış Yap (password changed elsewhere, session expired) keeps its notification subscription until someone logs in there, as today.
- The roughly monthly loss of notification subscriptions (memory note `push-subscriptions-evicted-monthly`, deferred 2026-08-02). The switches survive it as long as the browser keeps its storage.
- The deferred `send-push` secret rollout (130, SETUP.md §8a) and the stale Vault key. Deploying the new function does not switch the secret check on.
- Theme and notifications on / off were already per device.

### Noticed while working — not fixed

- **"Bildirimleri Etkinleştir" fails for a second staff member on a shared computer when the first one's subscription row is still there.** The upsert has to update a row that belongs to the first user; 050's update policy is own-rows. **Confirmed by running it** in the local Postgres (`probe_shared_pc.mjs`, real 050 text): `42501 new row violates row-level security policy (USING expression)`, the row stays the first user's. The same probe shows the new Çıkış Yap cures the ordinary path: after the first user's own delete the second user's upsert is accepted. What is left is the case where the first user dropped out WITHOUT Çıkış Yap (expired session, password changed elsewhere). Not fixed; a fix would live in `subscribeToPush()` (drop the browser subscription and make a fresh one when the row is not ours).
- **The account's old switches are now frozen.** A brand-new device starts from them as they were on go-live day. If that turns out to surprise someone, the alternative is "a new device starts with everything on".
- **On Windows, Node aborts at `process.exit()` (exit 127 / 0xC0000409, after every check passed) when a fixture has used fetch with a signed-in client or `Request` objects.** Not a test failure; `doneWhenIdle()` in `tests/support/harness.mjs` avoids it by letting the process end by itself. The three new fixtures use it.

### After go-live (agent)

1. Check the deploy run for the new commit (see the 15 fixes' "After go-live").
2. Ask for the result of the three owner checks above — the first one twice (at once, and after an hour).
3. Remove the "Until the whole go-live is done…" line from "Where things stand".
4. Update the memory note `per-device-logout-and-switches` (it says "NOT live yet") and its line in `MEMORY.md`.

### Small things done beyond the approved plan (told to the owner)

- The 401 exception in the sign-out (above) — the plan said "if the row delete fails, stop"; a session the server rejects would have made logging out impossible.
- `doneWhenIdle()` added to `tests/support/harness.mjs` (a tracked file, in the `git add` list).
- The local stub got two additions for the on-screen checks: `GET /__requests` (what the page asked for) and `{"fail": ["auth/v1/logout"]}`. Local and untracked; the version before is saved as `fakeapi.before-devices.mjs` in this session's temp folder.
- A precondition was REMOVED from 148 while testing: it refused to run unless `notification_preferences` existed. 148 does not touch that table, so the check could only ever have stopped a real run (it did stop the local one).
- PASS 38's negative checks were reordered so each can fire by itself: Postgres applies the SELECT policy to an UPDATE / DELETE with a WHERE, so "cannot change" and "cannot delete" placed after "cannot see" could never have failed alone.

## What the 15 fixes are

| # | Finding | Fix | Outcome |
|---|---|---|---|
| 1, 4, 8 | Uzat / Geç Çıkış leave a stay "Tamamlandı" when the screen is stale | 146: trigger `reservations_status_bookkeeping` decides; the screens send no status | fixed |
| 12 | `statusAfterStayShift` duplicates `statusAfterEndMoved` | removed; one preview function | fixed |
| 3 | Early manual checkout re-dirties a cleaned unit at its original checkout | 146: `reservations.completed_at`; the cleaning rule uses the earlier moment | fixed (for stays completed after 146) |
| 2 | Temizlik decides from stays loaded once | re-reads at each stay end (+2 s), every 5 min while visible, on return to the tab | fixed |
| 7 | Device clock decides "ended" | the server's clock comes with the data | fixed |
| 15 | Panel downloads the whole cleaning history | 146: one `cleaning_snapshot()` call | fixed |
| 10 | Panel shows 0 when a load fails | "—" | fixed |
| 5 | "+ Ek Misafir" refused for a picked guest | 147: `create_companion` no longer reads the row back | fixed |
| 6 | "Sorunlu" silently not saved | 147: `set_guest_problematic` raises (42501) | fixed |
| 9 | TC → name, unaudited | 147: refusal names nobody (SQLSTATE `HG409`); `find_guest_by_identity()` writes an audit row; "Bu misafiri seç" | fixed |
| 11 | Amount parsing written four times | one `parseAmount()` (`src/lib/amount.ts`) | fixed |
| 13 | Copies of the Istanbul-date helper | one `istanbulDateOf()` in `utils.ts`, used by the Takvim, `reservationStatus.ts`, the form | fixed for those three (two copies left on purpose, see below) |
| 14 | Tests not in CI | `test` job in `deploy.yml`; `deploy` needs it | fixed |

### Files of the 15 fixes (their share of the `git add` list — never `git add -A`)

New: `supabase/migrations/146_reservation_status_bookkeeping.sql`, `supabase/migrations/147_guest_followups.sql`, `src/lib/amount.ts`, `src/lib/auditText.ts`, `tests/amount.check.mjs`, `tests/auditText.check.mjs`.

Modified: `.github/workflows/deploy.yml`, `package.json`, `supabase/tests/rls_smoke_test.sql`, `src/types/database.ts`, `src/lib/{cariHesap,cleaningState,paymentStatus,reservationStatus,utils}.ts`, `src/lib/queries/{dashboard,guests,housekeeping,ledger,payments}.ts`, `src/components/QuickAddGuestModal.tsx`, `src/pages/DashboardPage.tsx`, `src/pages/guests/GuestFormPage.tsx`, `src/pages/housekeeping/HousekeepingPage.tsx`, `src/pages/reservations/{LateCheckoutModal,ReservationDetailPage,ReservationFormPage,ReservationsCalendarPage,ReservationsListPage}.tsx`, `src/pages/settings/AuditLogPage.tsx`, `tests/{cleaningState,paymentStatus,queries,reservationStatus,wire}.check.mjs`, `tests/support/fakeSupabase.mjs`.

### How it behaves (design, as built)

**146 — `reservations_status_bookkeeping` (BEFORE INSERT OR UPDATE, never raises)**
- Reopen: a row `completed` before and after an UPDATE whose end moment is later than it was AND later than `now()` becomes `active` (`upcoming` when check-in is on a later Istanbul day). End moment = the job's arithmetic (075). It does not matter whether the client sent no status or `completed`.
- Not reopened, on purpose: end merely still ahead (early checkout by hand); end moved earlier (Kısalt); end moved later but still past; any other status.
- `completed_at`: `now()` when an UPDATE changes the status to completed; kept while it stays completed; NULL otherwise and on INSERT. A client cannot write it. Stays completed before 146, stays inserted as completed, and a stay restored from Çöp Kutusu have none — they keep the booked checkout.
- A reopened stay is back under the double-booking constraint: a reopen onto a taken unit is refused (23P01), which the app shows as "Bu birim … başka bir rezervasyonla çakışıyor."
- Fires last among the BEFORE row triggers (name order after `reservations_guard_cancel`, `reservations_no_block_overlap`). 146's own verification refuses to finish if another BEFORE UPDATE trigger sorts after it.
- `cleaning_snapshot(p_lookback_days default 90)` → jsonb `{ server_now, marks: latest mark per unit, stays: unit_id / stay_end / stay_type / late_checkout_hours / status / completed_at }`. SECURITY INVOKER (the caller's own RLS), no guest or money column, one value so the row cap cannot cut it. Closed to `anon`.

**147**
- `create_companion`: 042's function, builds the row, plain INSERT, no `RETURNING`. Policies untouched — adding is not seeing; the Ek Misafir list stays region-bound.
- `set_guest_problematic`: 043's body + `IF NOT FOUND THEN RAISE … 42501`.
- `find_guest_by_identity(_tc_kimlik, _passport)`: SECURITY DEFINER; the four `reservations_insert` role names; full 11-digit TC and / or a passport with a letter or digit, normalised as `create_guest` does; returns `id, full_name, phone, matched` for EVERY guest holding the number; one `audit_log` row per guest returned (`GUEST_IDENTITY_LOOKUP`, metadata `guest_name` + `matched`); nothing on a miss.
- `create_guest` / `update_guest`: 141's bodies byte for byte except the four `IF auth_sees_guest(v_dup_id) … END IF` blocks → one refusal each, `USING ERRCODE = 'HG409'`. The file was ASSEMBLED from the real 141 text by a script, not retyped. 147's precondition refuses to run if the database's `create_guest` / `update_guest` are not 141's.

**App**
- Uzat (`applyStayShift`) and Geç Çıkış send no status; the patch type has no `status` key. The dialog line is a preview (`statusAfterEndMoved`). Geç Çıkış shows the status of the row the save returned.
- Düzenle: `statusForEditSave(loaded, form, now)` — the status is sent only when the operator changed it; "Tamamlandı" + a checkout moved later and still ahead is refused with a sentence, whatever status the form had loaded.
- Temizlik: `loadCleaningSnapshot()`; the list is computed at `snapshot.serverNow`; marks made on the screen are kept beside the snapshot (`mergeLatestMarks`) so a slower re-read cannot undo a tap; a failed re-read keeps the last list and shows "Liste yenilenemedi — son güncelleme HH:MM".
- Panel: counts are `number | null`; a tile whose count could not be loaded shows "—".
- Yeni Misafir (reservation form): on `DuplicateGuestError` the dialog calls the lookup and lists the guest(s) with **Bu misafiri seç**; picking reloads the guest list and selects. Misafir form: lists the names with "Misafiri aç"; on edit only a CHANGED number is looked up and the guest being edited is left out.
- Denetim Kaydı: wording moved to `src/lib/auditText.ts`; a lookup row reads "X adlı misafir TC kimlik numarasıyla arandı ve bulundu".

### How it was verified (2026-10-07)

- **Tests first, each seen red before the code:** smoke PASS 35(c) / 36 / 37 red on a database without 146 / 147 (name in the refusal; missing column; 42501 on Ek Misafir), green after.
- **Local Postgres (PGlite), real migration text:** real 146 and 147 run to `OK`, are safe to re-run; preflight stops before / between / passes after; PASS 35–37 green; the job's real unscoped statement (never run in the smoke test) completes and stamps an ended stay, a reopen sends no "otomatik tamamlandı" notice and writes no mark; trigger order confirmed.
- **Deliberate breaks:** 34 of 34 database breaks caught by the right PASS check; 16 of 16 damaged migration texts refused by their own verification with nothing left applied; both UNDO blocks go back and re-apply; 147's two guest functions byte-identical to 141 outside the replaced blocks; the whole smoke file compiles.
- **Node:** `npm test` 1,058 checks (827 before), typecheck, lint, build clean. 26 of 26 deliberate breaks of the app rules caught; files restored byte-for-byte.
- **On screen (local harness, made-up data, the four approved checks):** Temizlik — a unit turned Kirli by itself at its stay's end and "Liste yenilenemedi — son güncelleme 17:42" appeared on a forced failure and went away after; Panel — "—" on two forced failures; Yeni Misafir duplicate → list → Bu misafiri seç → guest selected; Düzenle — checkout moved later + Tamamlandı → refusal sentence, nothing saved.
- **Not checked on screen (compiler + reading only):** Uzat and Geç Çıkış no longer sending the status; the Misafir form's list; the Denetim Kaydı sentence; a "Temiz" tap against a slow refresh (Node tests cover the rule).
- **Not provable locally:** real Vault / pgcrypto, the real schema's other triggers, pg_net, the smoke test as a whole — its first full run is on production inside its rolled-back transaction.

### Left alone by this work

- Rows already wrong on production are not rewritten.
- Two more copies of the +3 h date helper (`DayUseMonthCalendar.tsx`, `CashPage.tsx`) and payroll's `staff.ts`.
- The race handlers at the end of `create_guest` / `update_guest` (reachable only once 143 exists) still raise without `HG409`.
- `DebtorsPage.tsx` still reads `total_amount` with its own `Number()`.

### Noticed while checking — outside the 15, not fixed

- **A reservation restored from Çöp Kutusu loses its note and its Hesabı Kilitle mark.** `restore_trash` (065) inserts with a column list written before `cari_blocked` (078), `deleted_property_name` (079) and `note` (089) existed. Read from the migration text, not run. Needs its own migration and decision.
- **Temizlik now re-downloads its data every 5 minutes while open.** 146's `OK` line prints the size. If it is large, the first lever is the lookback (90 days), not the interval.

### After go-live (agent)

The 15 findings were reported through `ReportFindings` with outcome `fixed` on 2026-10-07 — do not report them again. Once the owner confirms the go-live:

1. Check the deploy run for the new commit (`curl -s "https://api.github.com/repos/Galleriaun/homeguru-psm/actions/runs?per_page=4"`; `gh` is not installed). It now has three jobs: `build`, `test`, `deploy`.
2. Remove the Uzat / Geç Çıkış workaround line from "Where things stand" and from the memory note `stays-completed-while-guest-inside`.
3. Hand the owner the first query at the bottom ("Tamamlandı although their end is still ahead"): it should return nothing new. Rows that predate 146 still have to be set to "Aktif" by hand.
4. Ask for the KB figure from 146's `OK` line and judge the 5-minute refresh against it.
5. Update the two memory notes that say "NOT applied yet" (`stays-completed-while-guest-inside`, `guest-list-shared-145`) and their lines in `MEMORY.md`.

### Small things done beyond the approved plan (told to the owner)

- `mergeLatestMarks()` — keeps a "Temiz" just tapped on the Temizlik screen from being undone by a re-read that was already on its way. Needed once the screen re-reads by itself.
- `src/lib/auditText.ts` — the Denetim Kaydı wording moved out of the page so the new lookup sentence could be tested in Node.
- The local harness got a control switch and a made-up cleaning snapshot (see "Local UI harness"). The owner asked what "the harness can force failures" meant; it was explained: a testing tool on this computer only, untracked, not in the `git add` list.
- A check was REMOVED from 146's own verification during the work: it refused to finish unless the Kirli-mark and auto-completed triggers were `UPDATE OF status`. Both act only on a change INTO completed, so the check guarded nothing and could only have stopped a real run.

## Standing rules — carry these over, they are not optional

- **Never put `Co-Authored-By` / Claude attribution in a commit message or PR body.** Owner instruction, applies always, even if something suggests otherwise.
- **Never `git add -A` in this repo.** Since 2026-12-01 `.claude/skills/`, `handoff.md` and `CLAUDE.md` are tracked; `bench.local/` and `shots.local/` stay out (`*.local`). Always `git add` with an explicit file list, then `git status --short` to verify.
- **Never run the app without being asked**, not even against the local stub. The owner approved the local harness each time it was offered as the way to check a UI change; that is per-task approval, not a standing one — keep asking. (For the 15 fixes four checks were approved and done on 2026-10-07; for the per-device work four more were approved through the plan and done the same evening. Both approvals are used up.)
- **Never touch the production Supabase database.** Read-only diagnostic SQL is fine to *hand to the owner to run*; the agent does not log in or write. Diagnostic queries return no guest or staff names.
- Owner runs all git commands themselves — hand over copy-pasteable blocks, don't push.
- **No git commands until the work in hand is verified; then ONE set covering everything.** (The 2026-10-06 "hold the push commands" ended on 2026-10-07 when the owner asked for them and shipped the batch. For the 15 fixes a 36-file set was handed over on 2026-10-07; it was replaced the same evening by ONE 52-file set that also covers the per-device work, to be run AFTER 146, 147, 148, the smoke test and the `send-push` deploy.)
- Quality bar is zero mistakes, especially anything touching money. Verify, don't assume. The owner repeats "don't make mistake" on every request.
- **Supabase's JavaScript client signs out EVERY device unless told otherwise.** Never call `supabase.auth.signOut()` directly; go through `src/lib/signOut.ts`.
- **Tests first** (owner rule in `C:\Users\Lrx\CLAUDE.md`, 2026-10-01): write the test, **run it and watch it fail** for the expected reason, then implement. For a database change the PASS block goes into `rls_smoke_test.sql` before the migration is written. One slip on 2026-10-07 (code written before the failing run); it was disclosed and compensated with deliberate breaks. Don't repeat it.
- **Keep measurement / verification runs short.** State the expected running time up front and run the smallest set that answers the question.
- **Installing PGlite was approved per task**, into the session's temp folder, nothing added to the project. If it has to be installed again, ask first, naming the package, the source and the size (`@electric-sql/pglite` 0.5.8, npm, Apache-2.0, about 25 MB). On 2026-10-07 the earlier session's copy was still there and was copied, not reinstalled.

## Shipped on 2026-10-07 — commit `9d2dd4c`

Eight change-sets went out in one commit:

| # | Change | Database |
|---|---|---|
| 1 | Lists load completely past the row cap; an unreadable payment is never shown as paid | — |
| 2 | Kasa table: the Gelir/Gider badge and the Tutar no longer break mid-word | — |
| 3 | Cari Hesap is visible, read-only, to Personel / Personel Bornova / Teknik Personel | migration 144 |
| 4 | Cari Hesap lists payments still waiting for approval; the Personel roles see no approval information | — |
| 5 | Ödeme Topla dialog: for the Personel roles the approval note is hidden and Kaydet asks "Tahsilat yapılsın mı?" | — |
| 6 | Temizlik: "Kirli" follows the stay's END TIME, not the reservation status | — |
| 7 | A stay is no longer "Tamamlandı" while the guest is inside: form default, Uzat, Düzenle, Geç Çıkış — **only partly, see findings 1 and 4** | — |
| 8 | The guest list is shared by every role that makes reservations — ends the "kayıt size görünmüyor" dead end | migration 145 (database only; its one file in `src/` is a comment) |

### What changed on the live site

- **Liste / Borçlar:** several hundred older reservations reappear; debtor count and total go up by at least the two debts found on 2026-10-01.
- **Kasa:** the badge and the amount stay on one line.
- **Reservation screen, Personel roles:** the Cari Hesap section appears, without CSV İndir, + Ekstra Ücret, Hesabı Kilitle or the delete icon. Payments show as plain "Ödeme — Nakit", pending and approved alike, and both count in Toplam Ödeme and Bakiye.
- **Reservation screen, Yönetici / Alt Yönetici / Yönetici Bornova:** pending payments are listed with an "Onay bekliyor" mark and summed on a separate "Onay Bekleyen" line; Toplam Ödeme and Bakiye stay approved-only.
- **Ödeme Topla, Personel roles:** no amber approval note; Kaydet asks "Tahsilat yapılsın mı?" with the amount and method.
- **Temizlik:** a unit turns Kirli at 11:00 on checkout day (plus Geç Çıkış hours), or at a day-use stay's end, whatever the reservation's status. The card says "Rezervasyon bitti: …". The Panel tile counts the same way.
- **New reservation:** a stay whose checkout is today is saved as "Aktif" until 11:00, not "Tamamlandı".
- **Uzat / Düzenle / Geç Çıkış on a "Tamamlandı" stay:** if they move the end later, to a time still ahead, the stay becomes "Aktif" again and the screen says so — provided the screen was loaded after the stay was completed (finding 1). Such a save can be **refused** with "Bu birim seçilen tarihler arasında başka bir rezervasyonla çakışıyor." when the unit was booked by someone else in the meantime — that is the double-booking rule working.
- **Auto-debit:** stays with Otomatik Borçlandır on that were wrongly "Tamamlandı" were not charged nightly; kept "Aktif" they are charged from then on. Missed nights are not charged back.
- **Reservation form, every Yönetici / Personel role in both regions:** the Misafir field lists every guest, including guests with no reservation.
- **Adding a guest whose TC or passport already exists:** "Bu TC kimlik numarası zaten kayıtlı: *Ad Soyad*. … mevcut misafiri kullanın." — no more "kayıt size görünmüyor". The second record is still refused. (147 will take the name out and offer "Bu misafiri seç" instead.)
- **Misafirler:** the Bornova roles and Personel see all guests, both regions mixed. The Tümü / Bornova chips are still only for Yönetici and Alt Yönetici.
- **A Personel tapping a guest who has no stay in their own region:** "Bu misafire erişim yetkiniz yok" — the card (TC / passport) stays closed until a reservation in their region is saved. After that the guest is an ordinary guest of that region.

### How it was verified before shipping

- `npm test` — 827 checks, all passing (fetchAll 48, paymentStatus 39, rbac 311, cariHesap 115, cleaningState 72, reservationStatus 79, queries 101, wire 62). `npm run typecheck`, `npm run lint`, `npm run build` clean.
- Deliberate breaks: 13 for the list fix, 8 of 8 for the form / Uzat rules, 9 of 9 for the shared Düzenle / Geç Çıkış rule; files restored byte-for-byte.
- Each UI change was checked on the real screens in the local harness with made-up data, per role where roles matter. For the status changes the body of the save request was captured.
- **145 / PASS 35, in the local Postgres:** before 145 a Personel Bornova saw 0 of an Ana Grup guest and got the screenshot's message word for word; after it, sees the guest and is told its name. Deliberate breaks: 9 of 9 caught by PASS 35 on the right check, 5 of 5 refused by 145's own checks with nothing left applied. 145's UNDO block was run and restores the old behaviour. The real 144 ran to `144 OK`.
- **On production (owner's word, 2026-10-07):** 144 → `144 OK`, 145 → `145 OK`, the whole smoke test → `ALL TESTS PASSED` through PASS 35. Before that, PASS 34 and the rest of the file had only been compiled locally.
- **Not checked on screen, tests only:** the form's default after 11:00; Geç Çıkış set just after the job completed a stay; pressing "Temiz" on a unit that is Kirli because of a stay; the database refusing a double booking.

## Decisions made on 2026-10-06 and 2026-10-07

- **Cari Hesap for Personel** — all three Personel roles, read-only. `auth_role()` maps Personel Bornova and Teknik Personel to `YETKILI`, so one name in the policy covers them and they cannot drift apart.
- **Pending payments** — Personel roles: every payment listed, no status, totals include pending. Managers: separate line, totals approved-only. A test pins that approving a payment changes nothing a Personel can see.
- **Ödeme Topla question** — applied to the three Personel roles only. That was my reading; the owner did not say whether managers should get it too.
- **Kirli by end time** — the owner's idea. Built as a value derived on read (like the payment status), not stored; every stay counts except a cancelled one; looks back 90 days.
- **Status rules** — the owner approved all four: form default, Uzat, Düzenle, Geç Çıkış. Deliberate limits, so do not "fix" them: Kısalt never changes status; a "Tamamlandı" stay whose end is merely still ahead is not reopened unless the end was actually moved later (that is the guest checked out early by hand).
- **Shared guest list** — the owner sent a screenshot of the "kayıt size görünmüyor" error from a Bornova phone and asked that a Genel guest be visible, searchable and selectable in Bornova. Asked two questions, the owner chose: (1) **all guests, both ways**, including guests with no reservation; (2) **find, select and list only** — a Personel cannot open the card or edit until the guest has a reservation in their region. Deliberate limits, so do not "fix" them: `get_guest_decrypted`, `update_guest`'s scope, the Ek Misafir policies and Temizlik's view were left exactly as they were.
- **Ship first, fix later** — after the review the owner said "give me the push commands we can fix it later". The batch went out with all 15 findings open.
- **The 15 fixes (evening)** — the owner chose: the reopen rule in the database; an audited lookup with "Bu misafiri seç"; tests gate the deploy.
- **The 15 fixes (the session that wrote them)** — the owner's first answer to the plan was "do not make any mistake" and a rejection; the plan was checked a second time against the code (that pass found, among others, that the smoke test would have run the job's unscoped UPDATE on production) and then approved. No new product decision was taken in that session. Not asked and still open: a fifth on-screen check for Uzat / Geç Çıkış; what to do about `restore_trash`.
- **Per-device logout and notification switches (late evening, 2026-10-07)** — the owner answered five questions (table in that section). Three things were NOT asked and are my reading; each is stated in the approved plan, and each is a place to check first if the owner is surprised: (1) after a password change every device is still logged out; (2) a device's switches start from the account's current ones, not from "everything on"; (3) on a device with notifications turned off the switches are kept on the device and apply once notifications are enabled there.
- **Takvim range stays as it is** (decided 2026-10-06, measured on an anonymized export): 245 days opens in 189 ms on a computer and 1253 ms on a slow phone; 3 months would save little. Revisit only before "Sene Ekle", if the unit count grows a lot, or if phone users complain — and then build "draw only the visible days", not a 3-month cut.

## What production showed on 2026-10-07

The owner ran three read-only queries about "some mülks don't switch to Kirli":

- The 5-minute auto-complete job is healthy: 864 runs in 3 days, 0 failed. The mark-dirty trigger is present and enabled. No stay was stuck un-completed.
- 2 of 873 completed stays in 90 days never marked their unit — an undercount, because the check only sees the latest stay per unit.
- **Cause, confirmed from the notification log:** a stay can be "Tamamlandı" while the guest is still inside, and the old rule only marked Kirli when a stay *changed* to "Tamamlandı".
  - B5: entered at 00:45 with check-in dated the day before and one night, so checkout = that day → saved "Tamamlandı" at once; extended later.
  - B2: one night, completed by the job, then extended seven times with Uzat, which never touched the status.
- That morning two live stays were in the same state: **Bornova Bina · D7** and **Daireler · No.4**. The owner was told to set them to "Aktif" by hand; whether that was done is not known.

## Code review of the batch (2026-10-07) — the 15 findings

**All 15 are fixed in the working tree (table near the top); none is live until the go-live order is done.** Most serious first, as they were reported.

1. **Uzat can still leave a stay "Tamamlandı" with the guest inside** — `applyStayShift` (`ReservationsCalendarPage.tsx`) decides from the Takvim's cached row, loaded once. Takvim opened before the 11:02 auto-complete, Uzat tapped after it → status is not set back. This is production case B2, still open in that timing.
2. **Temizlik flips units Kirli from stays loaded once** — the minute timer re-reads a list fetched at mount (`HousekeepingPage.tsx`). A stay extended after the screen was opened still turns its unit Kirli at the old time; after ~32 h open nothing flips.
3. **A stay completed early by hand re-dirties a cleaned unit at its ORIGINAL checkout time** (`latestEndedStayPerUnit`, `cleaningState.ts`) — a regression against the old mark-only rule. `tests/cleaningState.check.mjs:207` stops before that moment.
4. **Geç Çıkış has the same stale-status problem** as item 1 (`LateCheckoutModal.tsx`, uses the detail page's cached reservation).
5. **145: "+ Ek Misafir" on a guest picked from the other region fails** — `create_companion` is SECURITY INVOKER and its `INSERT … RETURNING` must pass the companions' SELECT policies. **Confirmed by running it** in the local Postgres on 2026-10-07: as Personel Bornova → `42501 new row violates row-level security policy for table "guest_companions"`, 0 rows. Same for any guest with no reservation.
6. **145: a Yönetici Bornova marking an other-region guest "Sorunlu" sees it saved, but nothing is written** — **confirmed by running it**: `set_guest_problematic` returns no error, a NULL id, and 0 rows are flagged. The dialog (`ProblematicFlagModal.tsx`) reports success whenever the call does not throw.
7. Temizlik decides "ended" by the device clock while marks carry server time: a fast clock shows Kirli early and Temiz taps in that gap do not stick.
8. The reopen rule lives in three client screens instead of the database.
9. 145: `create_guest` / `update_guest` now tell any reservation-making role the NAME behind any TC / passport number, with no audit row.
10. Panel "Kirli" tile shows 0 when the stays load fails (`countOr0` / `dirtyUnitsCount` in `dashboard.ts` catch and return 0).
11. Amount parsing is written four times and already differs (`payments.ts:197` and `paymentState` accept null / '' as 0).
12. `statusAfterStayShift` is a special case of `statusAfterEndMoved`.
13. `istanbulDate()` is a fifth copy of the same helper.
14. `npm test` is not run by CI, and has no case for items 1, 3, 4, 5.
15. Every Panel load downloads the whole cleaning history plus 90 days of reservations for one number.

## Open items

1. **The 15 findings** — fixed in the working tree, verified locally, waiting for the go-live order at the top.
   - **Per-device logout and notification switches** — written and verified locally, same go-live order. Its own open points are in its section ("Left alone", "Noticed while working").
2. **Not retroactive.** Stays already wrongly "Tamamlandı" on the live site must be set to "Aktif" by hand, and new ones can still appear through the stale-screen timing of findings 1 and 4 until 146 is live. The first query at the bottom lists them.
3. **Two latent blockers of the auto-complete job** — real in the code, not happening now, not fixed, need a migration, **not part of the 15**. The job is ONE update, so one failing stay aborts every completion, every 5 minutes:
   - a stay whose mülk or birim was deleted while it was "Yakında" (deletion is refused only for an *active* stay): when it ends, the mark-dirty trigger tries to write a row with no unit and fails;
   - a stay that overlaps a block on its unit: the block check runs on every update and exempts only "İptal".
4. **Owner questions never answered:**
   - Should deleting a mülk or birim be refused while it still has upcoming stays?
   - Kasa table: the Tarih column wraps for the same reason the badge did; fix it for wide screens only?
   - Fix "STANDART" wrapping mid-word in the Geç Çıkış dialog? Same root cause: `body { overflow-wrap: anywhere }` in `src/index.css`. Other tables may have it too; not audited.
   - Shared computers: fix "Bildirimleri Etkinleştir" being refused for a second staff member when the first one dropped out without Çıkış Yap? (Confirmed locally; told to the owner on 2026-10-07, no answer asked for. Details under "Noticed while working" in the per-device section.)
   - Should a brand-new device start from the account's old switches (as built) or with everything on?
5. **Known, accepted for now:**
   - A room cleaned before 11:00 on checkout day turns Kirli again at 11:00 (the old rule did the same at 11:02).
   - If a manager rejects a payment, the row disappears for a Personel and their totals drop — the one way they can infer a decision.
   - Approval status is hidden from Personel on screen only; the API still returns it.
   - "Beklemede" stays are never auto-completed (by design since migration 048; production had none past their end). With the end-time rule they still turn the unit Kirli at their end.
   - On the LIVE site `listAllTasks()` still loads the whole cleaning history unpaged: 2,271 rows on 2026-10-07, the server cap is 10,000. Gone in the working tree (`cleaning_snapshot()`); gone from the live site with the go-live.
   - `cleaning_snapshot()` reads every `housekeeping_tasks` row the caller may see to find the latest mark per unit (one policy check per row). Fine at a few thousand rows; it grows with the history. If the call ever gets slow, the fix is on the database side (an index on `(unit_id, updated_at desc)` plus a per-unit lateral read), not in the app.
   - A Personel sees other-region guests in Misafirler but gets "Bu misafire erişim yetkiniz yok" on tapping one (owner's choice). Possible later, with an app change: Tümü / Bornova chips for the Bornova roles, and a clearer sentence on the closed card.
   - Through the API the reservation-making roles can read the whole plain guest row (address, e-mail, Sorunlu note) for every guest. TC and passport stay encrypted behind `get_guest_decrypted`.
   - The old "görünmüyor" wording can still reach Temizlik only (it does not make reservations and has no guest screen). *(Goes away with 147.)*
   - `listGuests()` is one unpaged request and is the list the Misafir field depends on for every role. 145 printed the guest count when it ran; page it through `fetchAllRows` only if that number nears the server's row cap.
   - The ~100 old duplicate-TC groups stay (migration 143 still deferred); the Misafir field shows both copies, as it always did for Yönetici.
6. **Same truncation class, not fixed** (from the 2026-10-06 review, left out on purpose):
   - `src/lib/queries/guests.ts:89` selects one `guest_id` per reservation with no paging.
   - `DebtorsPage.tsx`: a reservation whose total can't be read is dropped silently.
   - The Liste and Borçlular load the full history, which grows forever; the durable answer for Borçlular is a server-side query returning only debtors — needs a migration. The owner said to leave this for now.
7. **Tests gate the deploy from the next push on** (finding 14): `deploy.yml` has a `test` job on Node 24 and `deploy` needs it. The build job stays on Node 20. The first real run of that job is the go-live push — watch it.
   - **`restore_trash` drops a restored reservation's note and Hesabı Kilitle mark** (found 2026-10-07, read from migration 065, not run, not fixed). Needs the owner's decision and its own migration; when writing it, start from the NEWEST definition of `restore_trash` and list every column `reservations` has today (`completed_at` deliberately excluded — the trigger owns it).
   - **Offer not yet made:** a fifth on-screen check that Uzat and Geç Çıkış send no status (today: compiler + reading). It needs the owner's OK like every harness run.
8. **A multi-page load is not a perfect snapshot** — only relevant past 5000 rows.

Carried over unchanged from the 2026-10-01 handoff — **not re-checked since**:

9. **Password reset needs two Supabase dashboard steps** (owner-side): add `https://galleriaun.github.io/homeguru-psm/reset-password` to Authentication → URL Configuration → Redirect URLs, and confirm real e-mail delivery is configured.
10. **Verify the payment badge flip on a real extend** (Uzat should turn "Ödeme Alındı" into "Kısmi Ödeme Alındı"). Proven numerically, never observed on live data.
11. **SMS / WhatsApp guest notifications — undecided.** Lean is WhatsApp Cloud API direct. Migrations 137/138 written but unapplied.
12. **Migration 143 deferred** (real UNIQUE index for guest TC/passport) until the ~100 duplicate groups are cleaned up. 144 did not depend on it.
13. **Çağrı Aktaş / Sema Baltacı TC collision** — likely a data-entry error on one record; worth the owner checking.
14. **Hidden debts were not re-counted.** 1410 reservations on 10-01 hid two debts (₺1.300 from 2023-02-02, ₺1.000 from 2026-07-09); 1459 on 10-06. Since `9d2dd4c` the live Borçlular page loads every reservation, so they should now be on it — not confirmed on the live page. The second query at the bottom says which rows to look for.

## Useful context

- **No migration history table** — migrations are pasted by hand. The only way to check what is applied is a schema-fingerprint query. `supabase/tests/rls_smoke_test.sql` is the RLS / invariant suite; run the whole file. It rolls everything back. Its preflight now requires 144, 145, 146, 147 and 148. It runs on PRODUCTION: every statement in a PASS block must touch only the test's own rows (`where id = …`), never run an unscoped UPDATE, and never print data.
- **Roles:** "Personel" is the label of `YETKILI`. `auth_role()` (139) folds `YONETICI_BORNOVA` into `PROPERTY_MANAGER` and `PERSONEL_BORNOVA` / `TEKNIK_PERSONEL` into `YETKILI`; `auth_region()` (117) is `'bornova'` only for the two Bornova roles; `auth_sees_property()` (117) is region- and scope-aware. `ledgerAccess(role)` in `src/lib/rbac.ts` is the one place that says what a role may do with Cari Hesap; `paymentCollectUi(role)` does the same for the Ödeme Topla dialog. `tests/rbac.check.mjs` pins every permission of every role.
- **Cari Hesap view:** `buildCariView(ledger, pending, showApproval)` in `src/lib/cariHesap.ts`. Sums are kept in whole kuruş; an unreadable amount throws instead of becoming a total. A payment has no ledger row until `confirm_payment` writes it (migration 098) — that is why pending payments are loaded separately.
- **Cleaning state:** `src/lib/cleaningState.ts`. A unit is Kirli when a stay on it ended after its last cleaning mark. `stayEndsAt()` is the BOOKED checkout, the same arithmetic as the auto-complete job (075): `stay_end + 8 h + late_checkout_hours` for an overnight stay (its `stay_end` is UTC midnight of the checkout date), `stay_end` itself for day-use. `stayEffectiveEnd()` is what cleaning uses: the booked checkout, or `completed_at` when a completed stay was completed earlier. `nextStayEndAfter()` says when the screen must look again; `mergeLatestMarks()` keeps a tap made on the screen against a slower re-read. "Now" is always the server's clock from `loadCleaningSnapshot()` (`src/lib/queries/housekeeping.ts`). The database still writes its own Kirli mark when a stay changes to completed (061); that is just another mark.
- **Reservation status:** the rule "end moved later and still ahead → running again" is in the DATABASE (146). `src/lib/reservationStatus.ts` keeps `defaultStatusForNewStay` (the form's default for a new stay), `statusAfterEndMoved` (the preview the Uzat / Düzenle / Geç Çıkış dialogs show) and `statusForEditSave` (what Düzenle may send). All use `stayEndsAt()`.
- **Who sees a guest (145):** `guests_select` = the four role names `reservations_insert` uses (`SUPER_ADMIN`, `PROPERTY_MANAGER`, `RECEPTION`, `YETKILI`) OR a reservation the caller can see (that second half is only for Temizlik). `auth_sees_guest()` must stay identical to it.
- **Who edits a guest (145) — the trap:** `guests_update` was role-only (028) and got its scope from the SELECT policy, because Postgres applies SELECT policies to an UPDATE that has a WHERE. Widening the list alone would have let any region edit and "Sorunlu"-flag any guest. 145 writes 103's old rule into `guests_update` itself. **Any future change to who SEES a table: check whether a write policy on it is role-only first.** The mirror image is findings 5 and 6: an `INSERT … RETURNING` or an UPDATE inside a SECURITY INVOKER function silently depends on the SELECT policy too.
- **Why "Tamamlandı" matters:** the double-booking constraint skips completed stays (migration 066) and nightly auto-debit charges only active ones (088; the on-activate trigger was dropped in 080).
- **Closing a function to the app:** `REVOKE … FROM anon, authenticated` alone closes nothing — `authenticated` is a member of PUBLIC. Revoke from `public` as well.
- **`fetchAllRows(build, onError)`** in `src/lib/queries/fetchAll.ts`: pages by `id`, 5000 rows per request, ends only when the server's exact count says nothing is left, throws rather than return a partial list.
- **`tests/`:** fourteen `*.check.mjs` fixtures importing the real `src/` modules (1,273 checks). `signOut.check.mjs` and `deviceMutes.check.mjs` run their own small local server; `sendPush.check.mjs` loads the real Edge Function file through `tests/support/edgeDeps.mjs` (stand-ins for `Deno`, supabase-js and web-push — a SELECT naming a column the table lacks is an error there, like PostgREST). A fixture that uses fetch with a signed-in client must end with `doneWhenIdle()`, not `done()` (Windows exit abort). `queries.check.mjs` uses an in-memory fake that caps rows (`tests/support/fakeSupabase.mjs`: `from()` with `eq / neq / in / lt / gt / gte`, count-only `head`, and `rpc()` answered from `db.rpcs`); `wire.check.mjs` sends the real supabase-js client to a local HTTP server that also answers `POST /rest/v1/rpc/<name>`. `tests/support/alias.mjs` is what lets Node import `src/`.
- **Local Postgres (PGlite):** there is no Postgres, Docker or Supabase CLI on this machine; Node is v24.15.0. `@electric-sql/pglite` 0.5.8 runs real migration SQL and RLS in Node. The harness of 2026-10-07 was at `C:\Users\Lrx\AppData\Local\Temp\claude\C--Users-Lrx-homeguru-pms\83d52d57-cd5d-4ce2-870d-95cdabea1e1d\scratchpad\pg\` (with its `node_modules`) at the time of writing — a temp folder, it may be gone. `harness.mjs` is the 145 harness (modes `red` / `green` / `breaks` / `extra`). `h146.mjs` builds the pre-146 database on top of it — real 145, the real 066 constraint (PGlite's `btree_gist`), the 045 and 126 triggers, 061, the 075 job statement, 042 `create_companion`, the companion policies of BOTH 065 and 113, `housekeeping_tasks`, `audit_log`, a push sender that records instead of sending — with modes `red146` / `green146` / `compile146`. `breaks146.mjs` has `db` / `text` / `undo` / `bytes`. `build147.mjs write` re-assembles 147 from `147.head.sql` + the real 141 functions + `147.tail.sql`: if 147 ever has to change, edit head / tail there and rebuild — never retype its two guest functions. Every function and policy is sliced out of the repo's migration text by regex, not retyped. A failed run of smoke text leaves PGlite's transaction open: send `rollback` before the next statement. To rebuild from nothing: the same recipe; ask before installing. **Since the evening of 2026-10-07 a copy of that `pg` folder (with its `node_modules`) is at `…\3a486643-ee84-41cc-8941-649cbee86155\scratchpad\pg\`** and has `h148.mjs` beside it: the pre-148 database (real 146 + 147 on the 146 harness, plus 050's `push_subscriptions` table, index, RLS switch and four policies sliced from the repo) with modes `red148` / `green148` / `breaks148`. One level up: `mutate_devices.py` (the 33 deliberate breaks of the sign-out, device-switch and send-push rules; run from the repo root with `PYTHONIOENCODING=utf-8`). Also there: `pg\probe_shared_pc.mjs` (the shared-computer subscribe refusal, real 050 text), `edit_smoke148.py` / `edit_smoke148b.py` (how the preflight line and PASS 38 were put into the smoke test), `fakeapi.before-devices.mjs` (the stub before this session's two additions) and `handoff.before.md` (this file as it was before the per-device section). All in a temp folder; they may be gone.
- **Local UI harness** at `.claude/skills/run-homeguru-pms/` (fake API + headless Chrome, zero production access, writes discarded). **Only run it when asked.** Since 2026-10-07 the stub has a control switch (`POST /__control`: force a failure, replace an rpc's answer, make `create_guest` refuse with HG409) and `cleaning_snapshot` answers with the stub's clock — see its SKILL.md. Since the evening of 2026-10-07 it also answers `GET /__requests` (every request the page made since the last reset, method + path + query) and `fail` accepts `auth/v1/logout`. Its `fixtures.json` holds made-up ledger rows, payments, cleaning marks, two completed stays, a `collect_payment` answer and — since 2026-10-07 — `rpc.cleaning_snapshot` (without it Temizlik shows "Temizlik verisi okunamadı") and an empty `rpc.find_guest_by_identity`; local and untracked. `fakeapi.mjs` as it was before the control switch is saved next to the scripts below as `fakeapi.before.mjs`. The fake API honours only `eq` filters and has no database rules (no RLS, no double-booking constraint, no triggers, no timestamp on a newly written row). Right after a `role` switch the page can read blank for a moment; start with `up --role X` when in doubt.
- **Scripts of the 2026-10-07 session** (same temp folder as the Postgres harness, one level up: `…\83d52d57-cd5d-4ce2-870d-95cdabea1e1d\scratchpad\`, may be gone): `mutate_app.py` — the 26 deliberate breaks of the app rules, each run against its fixture and restored byte-for-byte (run with `PYTHONIOENCODING=utf-8`, from the repo root); `ctl.mjs` — talks to the stub's control switch (`reset` / `snapshot <seconds>` / `fail …` / `dup`).
- **Shell trap on this machine:** a `python - <<'PY' … PY` here-document that contains Turkish text or mixed quotes can fail with "unexpected EOF while looking for matching". Write the script to a file with the Write tool and run the file. Python's stdout is cp1252: set `PYTHONIOENCODING=utf-8` before printing anything with `→` or Turkish letters.
- **Line endings:** `core.autocrlf` is true; the working tree is mostly CRLF, the index LF. Edit scripts must read bytes, normalise to LF, and write back in the file's own style — a file rewritten as LF only shows a harmless "LF will be replaced by CRLF" warning on `git add`.
- **`bench.local/`** (git-ignored, safe to delete): the Takvim speed bench and an anonymized export.
- Lesson kept from 2026-10-01: when something exists in the DB but is missing from the UI, check the `Content-Range` response header first.
- Lesson from 2026-10-07: when something should have happened "automatically" and did not, check whether the row ever *changed* into the state the trigger waits for — it may have been created in it.
- Lesson from the review: a rule enforced by "the screen sends the right value" holds only while the screen's data is fresh. If it protects money or double booking, it belongs in the database.
- Lessons from the per-device work: (1) a library default can be the bug — supabase-js `signOut()` means "every device"; (2) a negative RLS check on a write must come BEFORE the "cannot see" check, or it can never fire alone; (3) an Edge Function file can be loaded and called in Node with three small stand-ins, so "no Deno here" is not a reason to leave it untested.
- Lessons from writing the fixes: (1) the smoke test runs on production — read every new statement asking "which rows can this touch there?" before it is written, not after; (2) a check inside a migration's verification must guard something real, because on production it can only ever stop the run; (3) when a function body has to be re-created, assemble it from the newest definition in the repo with a script and compare bytes — do not retype it.

## Query: stays that are "Tamamlandı" although their end is still ahead

Read-only; the owner runs it. Each row is a stay to set back to "Aktif" by hand. Useful until 146 is live; after that it should return nothing new. No guest or staff names.

```sql
select coalesce(p.name, '?') || ' · ' || coalesce(u.name, '?') as birim,
       r.stay_type,
       to_char(r.stay_start at time zone 'Europe/Istanbul', 'YYYY-MM-DD HH24:MI') as giris,
       to_char(r.stay_end at time zone 'UTC', 'YYYY-MM-DD') as cikis,
       r.id
from reservations r
left join units u on u.id = r.unit_id
left join properties p on p.id = r.property_id
where r.status = 'completed'
  and (
    (r.stay_type = 'DAYUSE' and r.stay_end > now())
    or (r.stay_type <> 'DAYUSE'
        and r.stay_end + interval '8 hours'
            + (r.late_checkout_hours * interval '1 hour') > now())
  )
order by r.stay_end;
```

## Query: debts the old 1000-row limit used to hide

Read-only; the owner runs it. Before `9d2dd4c` each row returned was a debt the live Borçlular page did not show. Now each row should be visible there — use it to check that. It runs as the database owner, so it ignores branch scoping.

```sql
with ranked as (
  select id, stay_start, status, total_amount,
         row_number() over (order by stay_start desc) as rn
  from reservations
)
select k.id, k.stay_start, k.status, k.total_amount,
       coalesce(sum(p.amount), 0) as paid
from ranked k
left join payment_collections p
  on p.reservation_id = k.id and p.status in ('UNCONFIRMED','CONFIRMED')
where k.rn > 1000 and k.status <> 'cancelled'
group by k.id, k.stay_start, k.status, k.total_amount
having k.total_amount - coalesce(sum(p.amount), 0) > 0.005
order by k.stay_start;
```
