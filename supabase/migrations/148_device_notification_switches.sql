-- =============================================================================
-- HomeGuru PMS — migration 148
-- Bildirim Ayarları switches belong to the DEVICE, not to the account.
-- =============================================================================
-- Owner decision (2026-10-07): "I want the settings saved per device."
--
-- The switches on Profil → Bildirim Ayarları ("Yeni rezervasyon", "Onay bekleyen
-- tahsilat", …) were one row per ACCOUNT (notification_preferences, 052),
-- although the screen says "cihazınıza": switching one off on the computer
-- switched it off on the phone.
--
-- A device is a push subscription — one row of push_subscriptions per browser
-- (050). That row now carries the device's own list:
--
--   muted_events text[]
--     NULL   this device has no list of its own yet. It follows the account's
--            old switches, exactly as before. Every existing row starts here,
--            and so does a row written by a phone still running the old app.
--     array  the COMPLETE list of events switched off on this device. An empty
--            array means "everything on" — it is not the same as NULL.
--
-- Who reads it: the send-push Edge Function, per device, when it decides which
-- subscriptions get a pop-up. Who writes it: the app, on its own row — the
-- own-rows policies of 050 already cover the new column (table-level grants;
-- nothing column-scoped exists on this table).
--
-- NOT TOUCHED:
--   * notification_preferences and its policies. It stays what a device starts
--     from, and what a device without a list keeps following.
--   * every policy on push_subscriptions.
--   * the notifications table, every trigger, _send_push_async.
--
-- NO BACKFILL, on purpose. Copying the account switches into every device now
-- would freeze them at this moment — and a staff member still on the old app
-- would then flip a switch that nothing reads. With NULL the old app keeps
-- working until each device opens the new one.
--
-- ⚠ ORDER: safe to run before the send-push function and before the frontend.
--   Nothing reads or writes the column until they are deployed. The function
--   goes next, the frontend last: the new frontend writes the column, and the
--   old function would ignore what it wrote.
--
-- Safe to re-run. An UNDO block is at the bottom of the file.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. Preconditions — checked before anything is changed
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  -- The one table this file changes. (notification_preferences is not checked:
  -- nothing here touches it, so a check on it could only ever stop the run.)
  IF to_regclass('public.push_subscriptions') IS NULL THEN
    RAISE EXCEPTION '148: push_subscriptions is missing — 050 is not applied.';
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 1. The device's own list
-- -----------------------------------------------------------------------------
ALTER TABLE push_subscriptions
  ADD COLUMN IF NOT EXISTS muted_events text[];

COMMENT ON COLUMN push_subscriptions.muted_events IS
  'Events switched off on THIS device (migration 148). NULL = the device has no list of its own yet and follows notification_preferences; an array is the complete list, {} meaning everything on.';

-- A list can only ever hold event keys, and there are nine of them. The limit
-- is there so that a row a client may write cannot be grown without bound.
ALTER TABLE push_subscriptions
  DROP CONSTRAINT IF EXISTS push_subscriptions_muted_events_size;
ALTER TABLE push_subscriptions
  ADD CONSTRAINT push_subscriptions_muted_events_size
  CHECK (muted_events IS NULL OR cardinality(muted_events) <= 50);

-- -----------------------------------------------------------------------------
-- 2. Verification — raises, and so undoes this whole file, if anything is off
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  _type     text;
  _nullable text;
  _default  text;
  _total    bigint;
  _own      bigint;
BEGIN
  SELECT udt_name, is_nullable, column_default
    INTO _type, _nullable, _default
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'push_subscriptions'
     AND column_name = 'muted_events';

  IF _type IS NULL THEN
    RAISE EXCEPTION '148: push_subscriptions.muted_events was not created.';
  END IF;
  IF _type <> '_text' THEN
    RAISE EXCEPTION '148: push_subscriptions.muted_events is % — it must be text[].', _type;
  END IF;
  -- NULL is a meaning here ("no list of its own yet"), so the column must be
  -- able to hold it and must not be filled in behind the old app's back.
  IF _nullable <> 'YES' THEN
    RAISE EXCEPTION '148: push_subscriptions.muted_events is NOT NULL — a device without its own list could not exist.';
  END IF;
  IF _default IS NOT NULL THEN
    RAISE EXCEPTION '148: push_subscriptions.muted_events has a default (%) — a row written by the old app would stop following the account switches.', _default;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.push_subscriptions'::regclass
       AND conname = 'push_subscriptions_muted_events_size' AND contype = 'c'
  ) THEN
    RAISE EXCEPTION '148: the size limit push_subscriptions_muted_events_size is missing.';
  END IF;

  SELECT count(*), count(muted_events) INTO _total, _own FROM push_subscriptions;

  RAISE NOTICE
    '148 OK — each device can now carry its own notification switches. % device(s) on file; % already have their own list, the rest follow the account switches until they open the new app. Nothing changes for anyone yet. Next: run supabase/tests/rls_smoke_test.sql (PASS 38), then deploy the send-push function, and only then the frontend.',
    _total, _own;
END;
$$;

-- Supabase reloads the API's schema cache on DDL by itself; this only says it
-- again, so the new column is readable the moment this file has run.
NOTIFY pgrst, 'reload schema';

-- =============================================================================
-- UNDO — only if the owner asks to go back.
-- =============================================================================
-- ⚠ Only with the OLD frontend live: the new one reads and writes the column.
--   The new send-push function does not need it (it reads the row whole and
--   treats a missing list as "follow the account switches").
--   Every device's own switches are lost; the account switches were never
--   touched and take over again. (After an undo the smoke test stops at
--   "migration 148 not applied".)
--
-- Remove the leading "-- " from the lines below and run them together.
--
-- ALTER TABLE push_subscriptions
--   DROP CONSTRAINT IF EXISTS push_subscriptions_muted_events_size;
-- ALTER TABLE push_subscriptions
--   DROP COLUMN IF EXISTS muted_events;
-- NOTIFY pgrst, 'reload schema';
