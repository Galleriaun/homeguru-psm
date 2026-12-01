-- =============================================================================
-- HomeGuru PMS — migration 146
-- The database keeps a reservation's status honest, and tells Temizlik the time.
-- =============================================================================
-- Owner decision (2026-10-07), after the code review of commit 9d2dd4c.
--
-- WHAT WAS WRONG
--
-- A stay must not be "Tamamlandı" while the guest is still in the room: a
-- completed stay does not block another booking on its unit (066) and is not
-- charged by nightly auto-debit (088). The batch of 2026-10-07 added the rule
--
--     a "Tamamlandı" stay whose end is moved LATER, to a moment still ahead,
--     is running again
--
-- to three screens (Uzat, Düzenle, Geç Çıkış). A screen decides from the row
-- it loaded. Takvim opened at 10:55, the job completes the stay at 11:02, Uzat
-- is tapped at 11:10: the screen still believes the stay is "Aktif", sends the
-- new date and no status, and the stay stays "Tamamlandı" with the guest
-- inside. That is production case B2, still open in that timing. A rule that
-- protects money and double booking cannot depend on how fresh a screen is.
--
-- Three more findings of the same review are closed here because they need the
-- same two things, the time a stay was completed and the server's clock:
--   * A stay completed early BY HAND, whose unit was then cleaned, turned
--     "Kirli" again at its original checkout time.
--   * Temizlik decided "this stay has ended" by the device's clock.
--   * The Panel downloaded the whole cleaning history for one number.
--
-- -----------------------------------------------------------------------------
-- CHANGE 1 — reservations.completed_at
-- -----------------------------------------------------------------------------
-- When the stay was completed. Written only by the trigger below:
--   * now()            when an UPDATE changes the status to 'completed'
--                      (the 5-minute job, or a person)
--   * kept             while the stay stays completed — a client cannot write it
--   * NULL             for every other status, and on INSERT
-- A row that is BORN completed (an old stay entered after the fact) therefore
-- has no completed_at, and so does every stay completed before this file ran.
-- For those the cleaning rule keeps using the nominal checkout time, exactly
-- as it does today. Nothing is backfilled.
-- The same holds for any row that is INSERTED again later: a reservation
-- restored from Çöp Kutusu (restore_trash lists its columns and does not carry
-- this one), or rows re-loaded by a data-only restore into an existing schema.
--
-- -----------------------------------------------------------------------------
-- CHANGE 2 — trigger reservations_status_bookkeeping (BEFORE INSERT OR UPDATE)
-- -----------------------------------------------------------------------------
-- Reopen: when a row is 'completed' before AND after an UPDATE, and its end
-- moment is later than it was and later than now(), the status becomes 'active'
-- — or 'upcoming' when the check-in is on a later Istanbul day. "End moment" is
-- the 5-minute job's own arithmetic (075): stay_end for a day-use stay,
-- otherwise stay_end + 8 hours + late_checkout_hours. So the job and this rule
-- can never disagree about whether a stay is over.
--
-- It does not matter what the client sent: no status at all (Uzat, Geç Çıkış,
-- a stale screen), or 'completed' again (an old app version).
--
-- Deliberately unchanged, as the owner approved them:
--   * a completed stay whose end is merely still AHEAD is not reopened — that
--     is the guest checked out early by hand;
--   * moving the end EARLIER (Kısalt) never changes the status;
--   * an end moved later that is still in the past (correcting an old record)
--     stays completed;
--   * any other status is left alone — nothing here revives a cancelled or a
--     pending stay.
--
-- A reopened stay is back under the double-booking constraint (066), which is
-- checked on the final row. If the unit has been booked in the meantime the
-- whole UPDATE is refused with 23P01, and the app already shows that as "Bu
-- birim seçilen tarihler arasında başka bir rezervasyonla çakışıyor."
--
-- ⚠ THE FUNCTION MUST NEVER RAISE. The auto-complete job is ONE UPDATE over
--   every ended stay; a row that raised here would abort every completion,
--   every five minutes. It only compares and assigns.
--
-- Order and side effects (read from the migrations, and checked locally):
--   * The other BEFORE row triggers on reservations are reservations_guard_cancel
--     (126) and reservations_no_block_overlap (045). PostgreSQL fires same-kind
--     triggers in name order, so this one fires last. Neither of the other two
--     changes the row.
--   * reservations_mark_dirty_on_complete (061) and
--     reservations_notify_auto_completed (051) act only when a row changes
--     INTO 'completed'. A reopen changes it OUT of 'completed', so it writes no
--     cleaning mark and sends no "otomatik tamamlandı" notice. (Both are also
--     AFTER UPDATE OF status, which fires only when `status` is in the
--     statement's SET list — through Uzat they do not even fire.)
--   * The Google Calendar push (059) lists stay_end and late_checkout_hours,
--     so it fires and carries the new status.
--
-- -----------------------------------------------------------------------------
-- CHANGE 3 — cleaning_snapshot()
-- -----------------------------------------------------------------------------
-- One call for the Temizlik screen and the Panel tile:
--     server_now   the database's clock — the screen decides "ended" by it
--     marks        the LATEST cleaning mark of each unit
--     stays        the stays whose stay_end lies between now − 90 days and
--                  now + 1 day: unit, end, type, Geç Çıkış hours, status,
--                  completed_at
-- SECURITY INVOKER: the existing policies on housekeeping_tasks and
-- reservations decide what a caller gets, exactly as they did for the two
-- separate requests this replaces. No guest and no money column.
-- It returns one jsonb value, so the API's row cap does not apply to it.
--
-- NOT TOUCHED: the job (075), the constraint (066), the mark-dirty trigger
-- (061), every policy.
--
-- ⚠ ORDER: run this BEFORE the frontend that uses it is deployed. The app that
--   is live today keeps working with this file applied. The new app without
--   this file does NOT: Temizlik would fail to load.
--
-- Safe to re-run. An UNDO block is at the bottom of the file.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. Preconditions — checked before anything is changed
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.reservations') IS NULL
     OR to_regclass('public.housekeeping_tasks') IS NULL THEN
    RAISE EXCEPTION '146: reservations / housekeeping_tasks are missing.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'reservations'
       AND column_name = 'late_checkout_hours'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'reservations'
       AND column_name = 'stay_type'
  ) THEN
    RAISE EXCEPTION '146: reservations.stay_type / late_checkout_hours are missing — apply 044 and 058 first.';
  END IF;
  -- The reopen rule relies on a reopened stay being caught by the overlap
  -- constraint. If that constraint is not the one 066 defines, stop.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.reservations'::regclass
       AND contype = 'x' AND conname = 'reservations_no_overlap'
  ) THEN
    RAISE EXCEPTION '146: the reservations_no_overlap constraint (066) is missing — a reopened stay would not be checked for double booking.';
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 1. completed_at
-- -----------------------------------------------------------------------------
-- No default and nullable: a catalog-only change, no table rewrite.
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS completed_at timestamptz;

COMMENT ON COLUMN reservations.completed_at IS
  'When the stay was completed. Written only by the reservations_status_bookkeeping trigger (146); NULL unless status = completed, and NULL for stays that were inserted as completed.';

-- -----------------------------------------------------------------------------
-- 2. The trigger
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION _reservation_status_bookkeeping()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_old_end timestamptz;
  v_new_end timestamptz;
BEGIN
  -- ⚠ Never RAISE in here — see the file header.
  IF TG_OP = 'INSERT' THEN
    NEW.completed_at := NULL;
    RETURN NEW;
  END IF;

  -- Reopen: completed before and after, end moved later, to a moment still ahead.
  IF OLD.status = 'completed' AND NEW.status = 'completed' THEN
    -- Same arithmetic as the auto-complete job (075).
    v_old_end := CASE WHEN OLD.stay_type = 'DAYUSE' THEN OLD.stay_end
                      ELSE OLD.stay_end
                           + interval '8 hours'
                           + (COALESCE(OLD.late_checkout_hours, 0) * interval '1 hour')
                 END;
    v_new_end := CASE WHEN NEW.stay_type = 'DAYUSE' THEN NEW.stay_end
                      ELSE NEW.stay_end
                           + interval '8 hours'
                           + (COALESCE(NEW.late_checkout_hours, 0) * interval '1 hour')
                 END;

    IF v_new_end > v_old_end AND v_new_end > now() THEN
      NEW.status :=
        CASE WHEN (NEW.stay_start AT TIME ZONE 'Europe/Istanbul')::date
                  > (now() AT TIME ZONE 'Europe/Istanbul')::date
             THEN 'upcoming'
             ELSE 'active'
        END;
    END IF;
  END IF;

  -- completed_at follows the FINAL status. The value a client sent is never used.
  NEW.completed_at :=
    CASE WHEN NEW.status IS DISTINCT FROM 'completed' THEN NULL
         WHEN OLD.status = 'completed'                THEN OLD.completed_at
         ELSE now()
    END;

  RETURN NEW;
END;
$$;

-- The name decides the firing order (alphabetical among BEFORE row triggers):
-- it must sort after reservations_guard_cancel and reservations_no_block_overlap.
DROP TRIGGER IF EXISTS reservations_status_bookkeeping ON reservations;
CREATE TRIGGER reservations_status_bookkeeping
  BEFORE INSERT OR UPDATE ON reservations
  FOR EACH ROW EXECUTE FUNCTION _reservation_status_bookkeeping();

-- -----------------------------------------------------------------------------
-- 3. cleaning_snapshot
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cleaning_snapshot(p_lookback_days integer DEFAULT 90)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'server_now', now(),
    'marks', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'unit_id',    m.unit_id,
               'status',     m.status,
               'updated_at', m.updated_at,
               'updated_by', m.updated_by))
        FROM (
          SELECT DISTINCT ON (t.unit_id)
                 t.unit_id, t.status, t.updated_at, t.updated_by
            FROM housekeeping_tasks t
           ORDER BY t.unit_id, t.updated_at DESC, t.created_at DESC, t.id DESC
        ) m
    ), '[]'::jsonb),
    'stays', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'unit_id',             r.unit_id,
               'stay_end',            r.stay_end,
               'stay_type',           r.stay_type,
               'late_checkout_hours', r.late_checkout_hours,
               'status',              r.status,
               'completed_at',        r.completed_at))
        FROM reservations r
       WHERE r.stay_end >= now() - make_interval(
                             days => GREATEST(1, LEAST(COALESCE(p_lookback_days, 90), 366)))
         AND r.stay_end <  now() + interval '1 day'
    ), '[]'::jsonb)
  );
$$;

-- `FROM public` is the part that matters — authenticated and anon are members
-- of it. Then the one role that needs it gets it back.
REVOKE ALL ON FUNCTION cleaning_snapshot(integer) FROM public, anon;
GRANT EXECUTE ON FUNCTION cleaning_snapshot(integer) TO authenticated;

-- -----------------------------------------------------------------------------
-- VERIFICATION
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  _later text;
  _tg    record;
  _snap  jsonb;
BEGIN
  -- (a) The column, as intended.
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'reservations'
       AND column_name = 'completed_at'
       AND data_type = 'timestamp with time zone' AND is_nullable = 'YES'
  ) THEN
    RAISE EXCEPTION '146: reservations.completed_at is missing or is not a nullable timestamptz.';
  END IF;

  -- (b) The trigger: enabled, row-level, BEFORE, on INSERT and UPDATE.
  SELECT tgenabled, tgtype INTO _tg
    FROM pg_trigger
   WHERE tgrelid = 'public.reservations'::regclass
     AND tgname = 'reservations_status_bookkeeping' AND NOT tgisinternal;
  IF NOT FOUND THEN
    RAISE EXCEPTION '146: trigger reservations_status_bookkeeping is missing.';
  END IF;
  IF _tg.tgenabled = 'D' THEN
    RAISE EXCEPTION '146: trigger reservations_status_bookkeeping is disabled.';
  END IF;
  -- tgtype bits: 1 = row, 2 = before, 4 = insert, 16 = update.
  IF (_tg.tgtype & 1) = 0 OR (_tg.tgtype & 2) = 0
     OR (_tg.tgtype & 4) = 0 OR (_tg.tgtype & 16) = 0 THEN
    RAISE EXCEPTION '146: trigger reservations_status_bookkeeping is not BEFORE INSERT OR UPDATE FOR EACH ROW.';
  END IF;

  -- (c) It must be the LAST BEFORE row trigger: one firing after it could put
  --     back a status this one changed. Stop and report instead of guessing.
  SELECT string_agg(tgname, ', ' ORDER BY tgname) INTO _later
    FROM pg_trigger
   WHERE tgrelid = 'public.reservations'::regclass
     AND NOT tgisinternal
     AND (tgtype & 1) = 1 AND (tgtype & 2) = 2 AND (tgtype & 16) = 16
     AND tgname > 'reservations_status_bookkeeping';
  IF _later IS NOT NULL THEN
    RAISE EXCEPTION '146: BEFORE UPDATE trigger(s) fire AFTER reservations_status_bookkeeping: % — check that none of them changes status or completed_at.', _later;
  END IF;

  -- (d) cleaning_snapshot: open to logged-in users, closed to everyone else.
  IF NOT has_function_privilege('authenticated', 'public.cleaning_snapshot(integer)', 'EXECUTE') THEN
    RAISE EXCEPTION '146: cleaning_snapshot() is not callable by authenticated — Temizlik could not load.';
  END IF;
  IF has_function_privilege('anon', 'public.cleaning_snapshot(integer)', 'EXECUTE') THEN
    RAISE EXCEPTION '146: cleaning_snapshot() is callable by anon — REVOKE ... FROM public did not take.';
  END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid = to_regprocedure('public.cleaning_snapshot(integer)')) THEN
    RAISE EXCEPTION '146: cleaning_snapshot() is SECURITY DEFINER — it would hand every region''s data to every caller.';
  END IF;

  -- (e) It answers, in the shape the app reads. Run here as the migration role,
  --     so the sizes below are the whole database, i.e. the upper bound of what
  --     any one user's screen downloads per refresh.
  _snap := cleaning_snapshot();
  IF jsonb_typeof(_snap -> 'marks') IS DISTINCT FROM 'array'
     OR jsonb_typeof(_snap -> 'stays') IS DISTINCT FROM 'array'
     OR (_snap ->> 'server_now') IS NULL THEN
    RAISE EXCEPTION '146: cleaning_snapshot() did not return { server_now, marks[], stays[] }.';
  END IF;

  RAISE NOTICE
    '146 OK — the status rule is in the database, completed_at is recorded from now on, cleaning_snapshot() is ready (% units with a mark, % stays in the window, about % KB per refresh at most). The live app keeps working. Next: run 147, then supabase/tests/rls_smoke_test.sql (PASS 36), and only then deploy the frontend.',
    jsonb_array_length(_snap -> 'marks'),
    jsonb_array_length(_snap -> 'stays'),
    ceil(octet_length(_snap::text) / 1024.0);
END;
$$;

-- Supabase reloads the API's schema cache on DDL by itself; this only says it
-- again, so the new function is callable the moment this file has run.
NOTIFY pgrst, 'reload schema';

-- =============================================================================
-- UNDO — only if the owner asks to go back.
-- =============================================================================
-- ⚠ Only with the OLD frontend live: the new one needs cleaning_snapshot().
-- Remove the leading "-- " from the lines below and run them together.
-- (After an undo the smoke test stops at "migration 146 not applied".)
--
-- DROP TRIGGER IF EXISTS reservations_status_bookkeeping ON reservations;
-- DROP FUNCTION IF EXISTS _reservation_status_bookkeeping();
-- DROP FUNCTION IF EXISTS cleaning_snapshot(integer);
-- ALTER TABLE reservations DROP COLUMN IF EXISTS completed_at;
-- NOTIFY pgrst, 'reload schema';
