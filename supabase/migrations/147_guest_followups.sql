-- =============================================================================
-- HomeGuru PMS — migration 147
-- Three follow-ups to the shared guest list (145).
-- =============================================================================
-- Owner decision (2026-10-07), after the code review of commit 9d2dd4c. 145
-- lets every role that makes reservations FIND every guest. Three things
-- around it were left wrong; the first two were confirmed by running them.
--
-- -----------------------------------------------------------------------------
-- CHANGE 1 — create_companion: "+ Ek Misafir" works for a guest picked from the list
-- -----------------------------------------------------------------------------
-- A Personel Bornova picks an Ana Grup guest in the reservation form, taps
-- "+ Ek Misafir", and is refused:
--     42501  new row violates row-level security policy for table "guest_companions"
-- The same happened for any guest with no reservation yet.
--
-- The INSERT itself was allowed: guest_companions_modify (113) checks only the
-- role on insert, on purpose ("a companion can still be added to a guest that
-- has no reservation yet"). What failed was the read-back. create_companion
-- (042) is SECURITY INVOKER and did INSERT … RETURNING, and RETURNING has to
-- pass the SELECT policy — which is region-bound, and stays so.
--
-- The function now builds the row first, inserts it as it is, and returns what
-- it built: no RETURNING, so nothing is read back. Signature, SECURITY INVOKER
-- and every policy are unchanged. Adding is not seeing: that Personel still
-- cannot LIST the guest's companions until the guest has a reservation in
-- their region (the owner's choice in 145).
--
-- -----------------------------------------------------------------------------
-- CHANGE 2 — set_guest_problematic: a mark that writes nothing is an error
-- -----------------------------------------------------------------------------
-- A Yönetici Bornova marks an Ana Grup guest "Sorunlu". guests_update (145)
-- rightly refuses the edit, so the UPDATE touches 0 rows — and the function
-- (043) returned an empty row without raising. The dialog reports success
-- whenever the call does not throw, so the screen said "kaydedildi" and the
-- guest stayed unmarked.
--
-- 043's body + IF NOT FOUND THEN RAISE (42501). Who may mark whom is unchanged.
--
-- -----------------------------------------------------------------------------
-- CHANGE 3 — the duplicate refusal names nobody; find_guest_by_identity() does
-- -----------------------------------------------------------------------------
-- Since 145, create_guest / update_guest answered a TC or passport number that
-- is already on file with the NAME of its holder — to any role that makes
-- reservations, with no audit row. A number in, a name out, untraced.
--
-- The refusal now says only that the number is on file and carries its own
-- SQLSTATE, HG409, so the app can tell it from every other error. The app then
-- asks find_guest_by_identity(), which
--   * is for the four role names reservations_insert uses (auth_role() maps
--     the Bornova and Teknik roles onto them — 139);
--   * takes a full 11-digit TC and / or a passport with at least one letter or
--     digit, normalised exactly as create_guest normalises them;
--   * returns id, name and phone of EVERY guest holding that number — the old
--     duplicate records included (143 is still deferred), so staff can see
--     that there are two;
--   * writes one audit_log row per guest returned (GUEST_IDENTITY_LOOKUP), and
--     nothing when nothing is found.
-- The reservation form then offers "Bu misafiri seç".
--
-- create_guest / update_guest are 141's bodies, byte for byte, except the four
-- "IF auth_sees_guest(v_dup_id) THEN … ELSE … END IF" blocks, each replaced by
-- one refusal. The unique_violation handlers at their ends (reachable only
-- once 143 exists) are untouched. auth_sees_guest() itself stays defined, so
-- 140 / 141 / 145 remain re-runnable.
--
-- NOT TOUCHED: every policy; get_guest_decrypted / get_companions_decrypted;
-- update_companion; update_guest's own scope check ("Bu misafire erişim
-- yetkiniz yok").
--
-- ⚠ ORDER: safe to run before the frontend is deployed. One thing is visible
--   until then: the live app shows the new refusal with its code,
--   "… mevcut misafiri kullanın. (HG409)", and without a name.
--
-- Safe to re-run. An UNDO block is at the bottom of the file.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. Preconditions — checked before anything is changed
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  _src text;
BEGIN
  IF to_regprocedure('public.create_companion(uuid, text, text, date, text, text, text)') IS NULL THEN
    RAISE EXCEPTION '147: create_companion(…) is missing — 042 is not applied.';
  END IF;
  IF to_regprocedure('public.set_guest_problematic(uuid, boolean, text)') IS NULL THEN
    RAISE EXCEPTION '147: set_guest_problematic(…) is missing — 043 is not applied.';
  END IF;
  IF to_regprocedure('public.tc_fingerprint(text)') IS NULL
     OR to_regprocedure('public.passport_fingerprint(text)') IS NULL
     OR to_regprocedure('public.auth_sees_guest(uuid)') IS NULL THEN
    RAISE EXCEPTION '147: tc_fingerprint / passport_fingerprint / auth_sees_guest are missing — apply 140 and 141 first.';
  END IF;
  IF to_regclass('public.audit_log') IS NULL THEN
    RAISE EXCEPTION '147: audit_log is missing.';
  END IF;

  -- find_guest_by_identity names four roles and relies on 139's mapping for
  -- the Bornova / Teknik ones.
  SELECT prosrc INTO _src FROM pg_proc WHERE oid = to_regprocedure('public.auth_role()');
  IF _src IS NULL
     OR _src NOT LIKE '%WHEN role = ''YONETICI_BORNOVA'' THEN ''PROPERTY_MANAGER''%'
     OR _src NOT LIKE '%WHEN role = ''PERSONEL_BORNOVA'' THEN ''YETKILI''%'
     OR _src NOT LIKE '%WHEN role = ''TEKNIK_PERSONEL'' THEN ''YETKILI''%' THEN
    RAISE EXCEPTION '147: auth_role() does not map the Bornova / Teknik roles the way migration 139 defines — apply 139 first.';
  END IF;

  -- create_guest / update_guest are re-created below from 141's text. If the
  -- database holds anything else, pasting 141 over it would silently undo a
  -- newer change — stop and report instead. (Either 141's body, or this
  -- file's own on a re-run.)
  SELECT prosrc INTO _src FROM pg_proc
   WHERE oid = to_regprocedure('public.create_guest(text, text, text, text, text, text, text, boolean, text)');
  IF _src IS NULL OR _src NOT LIKE '%v_pp_hash := passport_fingerprint(v_pp);%'
     OR NOT (_src LIKE '%IF auth_sees_guest(v_dup_id) THEN%' OR _src LIKE '%HG409%') THEN
    RAISE EXCEPTION '147: create_guest is not the version migration 141 defines — do not run this file; report it.';
  END IF;
  SELECT prosrc INTO _src FROM pg_proc
   WHERE oid = to_regprocedure('public.update_guest(uuid, text, text, text, text, text, text, text, boolean, text)');
  IF _src IS NULL OR _src NOT LIKE '%v_pp_hash IS DISTINCT FROM v_own_pp%'
     OR NOT (_src LIKE '%IF auth_sees_guest(v_dup_id) THEN%' OR _src LIKE '%HG409%') THEN
    RAISE EXCEPTION '147: update_guest is not the version migration 141 defines — do not run this file; report it.';
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 1. create_companion — 042's function without the read-back
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION create_companion(
  _guest_id     uuid,
  _full_name    text,
  _relationship text DEFAULT NULL,
  _birth_date   date DEFAULT NULL,
  _nationality  text DEFAULT NULL,
  _tc_kimlik    text DEFAULT NULL,
  _passport     text DEFAULT NULL
) RETURNS guest_companions
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  result guest_companions;
BEGIN
  -- Built first, inserted as it is: what is returned is what was written.
  -- ⚠ No RETURNING here. It would read the new row back through the SELECT
  --   policy, which is region-bound — that was the bug (see the file header).
  --   If guest_companions ever gets a new column, add it here too.
  result.id                  := gen_random_uuid();
  result.guest_id            := _guest_id;
  result.full_name           := _full_name;
  result.relationship        := NULLIF(btrim(COALESCE(_relationship, '')), '');
  result.birth_date          := _birth_date;
  result.nationality         := NULLIF(btrim(COALESCE(_nationality, '')), '');
  result.tc_kimlik_encrypted := encrypt_sensitive(_tc_kimlik);
  result.passport_encrypted  := encrypt_sensitive(_passport);
  result.created_at          := now();

  INSERT INTO guest_companions (
    id, guest_id, full_name, relationship, birth_date, nationality,
    tc_kimlik_encrypted, passport_encrypted, created_at
  ) VALUES (
    result.id, result.guest_id, result.full_name, result.relationship,
    result.birth_date, result.nationality,
    result.tc_kimlik_encrypted, result.passport_encrypted, result.created_at
  );

  RETURN result;
END;
$$;

GRANT EXECUTE ON FUNCTION
  create_companion(uuid, text, text, date, text, text, text) TO authenticated;

-- -----------------------------------------------------------------------------
-- 2. set_guest_problematic — 043's function; writing nothing is now an error
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION set_guest_problematic(
  _id              uuid,
  _is_problematic  boolean,
  _note            text DEFAULT NULL
) RETURNS guests
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  result guests;
BEGIN
  UPDATE guests SET
    is_problematic = COALESCE(_is_problematic, false),
    problematic_note = NULLIF(btrim(COALESCE(_note, '')), '')
  WHERE id = _id
  RETURNING * INTO result;

  -- 0 rows: guests_update (145) does not let this caller edit this guest, or
  -- the guest is gone. Before 147 this returned an empty row and the screen
  -- reported success.
  IF NOT FOUND THEN
    RAISE EXCEPTION
      'Sorunlu işareti kaydedilemedi: bu misafiri düzenleme yetkiniz yok. Misafirin sizin bölgenizde bir rezervasyonu olduğunda işaretleyebilirsiniz.'
      USING ERRCODE = '42501';
  END IF;

  RETURN result;
END;
$$;

GRANT EXECUTE ON FUNCTION
  set_guest_problematic(uuid, boolean, text) TO authenticated;

-- -----------------------------------------------------------------------------
-- 3. find_guest_by_identity — the audited way from a number to a guest
-- -----------------------------------------------------------------------------
-- DROP first: CREATE OR REPLACE cannot change a function's result columns, so
-- a re-run after an edit to them would fail.
DROP FUNCTION IF EXISTS find_guest_by_identity(text, text);

CREATE FUNCTION find_guest_by_identity(
  _tc_kimlik text DEFAULT NULL,
  _passport  text DEFAULT NULL
) RETURNS TABLE (
  id        uuid,
  full_name text,
  phone     text,
  matched   text   -- 'tc' | 'passport' | 'tc+passport'
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tc      text;
  v_hash    bytea;
  v_pp      text;
  v_pp_hash bytea;
  r         record;
BEGIN
  -- The four names reservations_insert (033) uses; auth_role() (139) maps the
  -- Bornova and Teknik roles onto them. PENDING, Temizlik and a missing or
  -- deleted profile are refused.
  IF auth.uid() IS NULL
     OR auth_role() IS NULL
     OR auth_role() NOT IN ('SUPER_ADMIN', 'PROPERTY_MANAGER', 'RECEPTION', 'YETKILI') THEN
    RAISE EXCEPTION 'Kimlik numarasıyla misafir arama yetkiniz yok.'
      USING ERRCODE = '42501';
  END IF;

  -- Normalised exactly as create_guest (141) does, so "found here" and
  -- "refused there" can never disagree. A TC that is not 11 digits is not
  -- looked up at all: no partial numbers.
  v_tc := NULLIF(regexp_replace(COALESCE(_tc_kimlik, ''), '\D', '', 'g'), '');
  IF v_tc IS NOT NULL AND length(v_tc) = 11 THEN
    v_hash := tc_fingerprint(v_tc);
  END IF;
  v_pp      := NULLIF(btrim(COALESCE(_passport, '')), '');
  v_pp_hash := passport_fingerprint(v_pp);   -- NULL when it has no letter or digit

  IF v_hash IS NULL AND v_pp_hash IS NULL THEN
    RETURN;
  END IF;

  -- ⚠ Every column below is table-qualified: the result columns (id, full_name,
  --   phone) are variables in here and would shadow unqualified names.
  FOR r IN
    SELECT g.id        AS g_id,
           g.full_name AS g_name,
           g.phone     AS g_phone,
           CASE
             WHEN v_hash IS NOT NULL AND g.tc_kimlik_hash = v_hash
              AND v_pp_hash IS NOT NULL AND g.passport_hash = v_pp_hash THEN 'tc+passport'
             WHEN v_hash IS NOT NULL AND g.tc_kimlik_hash = v_hash THEN 'tc'
             ELSE 'passport'
           END         AS g_matched
      FROM guests g
     WHERE (v_hash IS NOT NULL AND g.tc_kimlik_hash = v_hash)
        OR (v_pp_hash IS NOT NULL AND g.passport_hash = v_pp_hash)
     ORDER BY g.full_name, g.id
  LOOP
    -- One row per guest handed out — who asked, about whom, by which number.
    -- The number itself is not stored.
    INSERT INTO audit_log (user_id, action, entity_type, entity_id, metadata)
    VALUES (
      auth.uid(),
      'GUEST_IDENTITY_LOOKUP',
      'guest',
      r.g_id,
      jsonb_build_object('guest_name', r.g_name, 'matched', r.g_matched)
    );

    id        := r.g_id;
    full_name := r.g_name;
    phone     := r.g_phone;
    matched   := r.g_matched;
    RETURN NEXT;
  END LOOP;

  RETURN;
END;
$$;

-- `FROM public` is the part that matters — authenticated and anon are members
-- of it. The role check inside decides which logged-in users get an answer.
REVOKE ALL ON FUNCTION find_guest_by_identity(text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION find_guest_by_identity(text, text) TO authenticated;

-- -----------------------------------------------------------------------------
-- 4. create_guest — 141's body; the duplicate refusal names nobody (HG409)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION create_guest(
  _full_name        text,
  _tc_kimlik        text DEFAULT NULL,
  _passport         text DEFAULT NULL,
  _phone            text DEFAULT NULL,
  _email            text DEFAULT NULL,
  _address          text DEFAULT NULL,
  _nationality      text DEFAULT NULL,
  _is_problematic   boolean DEFAULT false,
  _problematic_note text DEFAULT NULL
) RETURNS guests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  result       guests;
  caller_role  text;
  v_tc         text;
  v_hash       bytea;   -- TC parmak izi (140)
  v_pp         text;    -- normalize pasaport (141)
  v_pp_hash    bytea;   -- pasaport parmak izi (141)
  v_dup_id     uuid;
  v_dup_name   text;
  v_constraint text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Oturum bulunamadı';
  END IF;
  SELECT role INTO caller_role FROM staff_profiles
    WHERE user_id = auth.uid() AND deleted_at IS NULL;
  IF caller_role IS NULL OR caller_role = 'PENDING' THEN
    RAISE EXCEPTION 'Misafir oluşturma yetkisi yok';
  END IF;

  -- Bir kez normalize et, AYNI değeri hem şifrele hem parmak izini al —
  -- ayrı ayrı türetilseler ciphertext ile hash farklı metni tarif edebilirdi.
  v_tc      := NULLIF(regexp_replace(COALESCE(_tc_kimlik, ''), '\D', '', 'g'), '');
  v_hash    := tc_fingerprint(v_tc);
  v_pp      := NULLIF(btrim(COALESCE(_passport, '')), '');
  v_pp_hash := passport_fingerprint(v_pp);

  IF v_hash IS NOT NULL THEN
    SELECT g.id, g.full_name INTO v_dup_id, v_dup_name
      FROM guests g
     WHERE g.tc_kimlik_hash = v_hash
     LIMIT 1;

    IF v_dup_id IS NOT NULL THEN
      -- 147: ret kimsenin adını vermez. Ad, denetim kaydı yazan
      -- find_guest_by_identity() ile alınır; uygulama HG409 koduna bakarak sorar.
      RAISE EXCEPTION
        'Bu TC kimlik numarası zaten kayıtlı. Aynı TC ile ikinci misafir oluşturulamaz — mevcut misafiri kullanın.'
        USING ERRCODE = 'HG409';
    END IF;
  END IF;

  IF v_pp_hash IS NOT NULL THEN
    SELECT g.id, g.full_name INTO v_dup_id, v_dup_name
      FROM guests g
     WHERE g.passport_hash = v_pp_hash
     LIMIT 1;

    IF v_dup_id IS NOT NULL THEN
      -- 147: ret kimsenin adını vermez. Ad, denetim kaydı yazan
      -- find_guest_by_identity() ile alınır; uygulama HG409 koduna bakarak sorar.
      RAISE EXCEPTION
        'Bu pasaport numarası zaten kayıtlı. Aynı pasaport ile ikinci misafir oluşturulamaz — mevcut misafiri kullanın.'
        USING ERRCODE = 'HG409';
    END IF;
  END IF;

  INSERT INTO guests (
    full_name, tc_kimlik_encrypted, tc_kimlik_hash,
    passport_encrypted, passport_hash,
    phone, email, address, nationality,
    is_problematic, problematic_note, created_by
  ) VALUES (
    _full_name,
    encrypt_sensitive(v_tc),
    v_hash,
    encrypt_sensitive(v_pp),
    v_pp_hash,
    _phone, _email, _address, _nationality,
    COALESCE(_is_problematic, false),
    NULLIF(btrim(COALESCE(_problematic_note, '')), ''),
    auth.uid()
  )
  RETURNING * INTO result;

  RETURN result;

EXCEPTION
  -- Yarış durumu: iki eşzamanlı istek ön kontrolü birlikte geçebilir, index
  -- birini keser. Ham Postgres hatası yerine aynı Türkçe mesajı ver.
  WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint = 'guests_tc_kimlik_unique' THEN
      RAISE EXCEPTION
        'Bu TC kimlik numarası sistemde zaten kayıtlı. Aynı TC ile ikinci misafir oluşturulamaz.';
    ELSIF v_constraint = 'guests_passport_unique' THEN
      RAISE EXCEPTION
        'Bu pasaport numarası sistemde zaten kayıtlı. Aynı pasaport ile ikinci misafir oluşturulamaz.';
    END IF;
    RAISE;
END;
$$;

GRANT EXECUTE ON FUNCTION
  create_guest(text, text, text, text, text, text, text, boolean, text) TO authenticated;

-- -----------------------------------------------------------------------------
-- 5. update_guest — 141's body; the same change
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION update_guest(
  _id               uuid,
  _full_name        text,
  _tc_kimlik        text DEFAULT NULL,
  _passport         text DEFAULT NULL,
  _phone            text DEFAULT NULL,
  _email            text DEFAULT NULL,
  _address          text DEFAULT NULL,
  _nationality      text DEFAULT NULL,
  _is_problematic   boolean DEFAULT false,
  _problematic_note text DEFAULT NULL
) RETURNS guests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  result       guests;
  caller_role  text;
  v_tc         text;
  v_hash       bytea;   -- TC parmak izi (140)
  v_pp         text;    -- normalize pasaport (141)
  v_pp_hash    bytea;   -- pasaport parmak izi (141)
  v_own_hash   bytea;   -- satırın ŞU ANKİ TC parmak izi
  v_own_pp     bytea;   -- satırın ŞU ANKİ pasaport parmak izi
  v_dup_id     uuid;
  v_dup_name   text;
  v_constraint text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Oturum bulunamadı';
  END IF;
  SELECT role INTO caller_role FROM staff_profiles
    WHERE user_id = auth.uid() AND deleted_at IS NULL;
  IF caller_role IS NULL OR caller_role = 'PENDING' THEN
    RAISE EXCEPTION 'Misafir güncelleme yetkisi yok';
  END IF;

  -- Scope check (5): YETKILI / HOUSEKEEPING must be able to see at least
  -- one reservation for this guest in their access scope. SUPER_ADMIN +
  -- PROPERTY_MANAGER + RECEPTION have blanket guest access per the
  -- guests_select policy (migration 032 line 58–68), so they skip.
  IF caller_role NOT IN ('SUPER_ADMIN', 'PROPERTY_MANAGER', 'RECEPTION') THEN
    IF NOT EXISTS (
      SELECT 1 FROM reservations r
      WHERE r.guest_id = _id AND auth_sees_property(r.property_id)
    ) THEN
      RAISE EXCEPTION 'Bu misafire erişim yetkiniz yok';
    END IF;
  END IF;

  v_tc      := NULLIF(regexp_replace(COALESCE(_tc_kimlik, ''), '\D', '', 'g'), '');
  v_hash    := tc_fingerprint(v_tc);
  v_pp      := NULLIF(btrim(COALESCE(_passport, '')), '');
  v_pp_hash := passport_fingerprint(v_pp);

  SELECT g.tc_kimlik_hash, g.passport_hash INTO v_own_hash, v_own_pp
    FROM guests g WHERE g.id = _id;

  -- _tc_kimlik NULL = "dokunma" (065 davranışı). Yalnızca gerçekten TC
  -- yazılıyorsa çakışma kontrolü yap; kendi satırını hariç tut.
  --
  -- ⚠ `IS DISTINCT FROM v_own_hash` ŞART: eski çift kayıtlar yerinde
  --   bırakıldığı için bu koşul olmasa o kayıtların hiçbiri düzenlenemezdi
  --   (form kendi TC'sini geri gönderir, kontrol eşini bulup hata verirdi).
  IF _tc_kimlik IS NOT NULL
     AND v_hash IS NOT NULL
     AND v_hash IS DISTINCT FROM v_own_hash THEN
    SELECT g.id, g.full_name INTO v_dup_id, v_dup_name
      FROM guests g
     WHERE g.tc_kimlik_hash = v_hash
       AND g.id <> _id
     LIMIT 1;

    IF v_dup_id IS NOT NULL THEN
      -- 147: ret kimsenin adını vermez. Ad, denetim kaydı yazan
      -- find_guest_by_identity() ile alınır; uygulama HG409 koduna bakarak sorar.
      RAISE EXCEPTION
        'Bu TC kimlik numarası başka bir misafire ait. Aynı TC iki misafirde birden olamaz.'
        USING ERRCODE = 'HG409';
    END IF;
  END IF;

  -- Pasaport için aynı kural: _passport NULL = dokunma, ve yalnızca pasaport
  -- gerçekten değişiyorsa çakışma aranır (yukarıdaki aynı gerekçe).
  IF _passport IS NOT NULL
     AND v_pp_hash IS NOT NULL
     AND v_pp_hash IS DISTINCT FROM v_own_pp THEN
    SELECT g.id, g.full_name INTO v_dup_id, v_dup_name
      FROM guests g
     WHERE g.passport_hash = v_pp_hash
       AND g.id <> _id
     LIMIT 1;

    IF v_dup_id IS NOT NULL THEN
      -- 147: ret kimsenin adını vermez. Ad, denetim kaydı yazan
      -- find_guest_by_identity() ile alınır; uygulama HG409 koduna bakarak sorar.
      RAISE EXCEPTION
        'Bu pasaport numarası başka bir misafire ait. Aynı pasaport iki misafirde birden olamaz.'
        USING ERRCODE = 'HG409';
    END IF;
  END IF;

  UPDATE guests SET
    full_name = _full_name,
    -- Preserve encrypted fields when caller passes NULL. Passing '' still
    -- clears (encrypt_sensitive('') = NULL) so the explicit clear path works.
    -- ⚠ Parmak izi ciphertext ile AYNI koşula bağlı olmalı — ikisi ayrışırsa
    --    hash yanlış değeri tarif eder ve tekillik sessizce bozulur.
    tc_kimlik_encrypted =
      CASE WHEN _tc_kimlik IS NULL THEN tc_kimlik_encrypted
           ELSE encrypt_sensitive(v_tc) END,
    tc_kimlik_hash =
      CASE WHEN _tc_kimlik IS NULL THEN tc_kimlik_hash
           ELSE v_hash END,
    passport_encrypted =
      CASE WHEN _passport IS NULL THEN passport_encrypted
           ELSE encrypt_sensitive(v_pp) END,
    passport_hash =
      CASE WHEN _passport IS NULL THEN passport_hash
           ELSE v_pp_hash END,
    phone = _phone,
    email = _email,
    address = _address,
    nationality = _nationality,
    is_problematic = COALESCE(_is_problematic, false),
    problematic_note = NULLIF(btrim(COALESCE(_problematic_note, '')), '')
  WHERE id = _id
  RETURNING * INTO result;

  IF result.id IS NULL THEN
    RAISE EXCEPTION 'Misafir bulunamadı';
  END IF;

  RETURN result;

EXCEPTION
  WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint = 'guests_tc_kimlik_unique' THEN
      RAISE EXCEPTION
        'Bu TC kimlik numarası sistemde başka bir misafire ait. Aynı TC iki misafirde birden olamaz.';
    ELSIF v_constraint = 'guests_passport_unique' THEN
      RAISE EXCEPTION
        'Bu pasaport numarası sistemde başka bir misafire ait. Aynı pasaport iki misafirde birden olamaz.';
    END IF;
    RAISE;
END;
$$;

GRANT EXECUTE ON FUNCTION
  update_guest(uuid, text, text, text, text, text, text, text, boolean, text) TO authenticated;

-- -----------------------------------------------------------------------------
-- VERIFICATION
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  _src text;
  _n   int;
BEGIN
  -- (a) create_companion: no read-back, still under the caller's RLS.
  SELECT prosrc INTO _src FROM pg_proc
   WHERE oid = to_regprocedure('public.create_companion(uuid, text, text, date, text, text, text)');
  -- The body's own comment says "No RETURNING"; the statement form is what
  -- must be gone.
  IF _src IS NULL OR _src LIKE '%RETURNING * INTO%' THEN
    RAISE EXCEPTION '147: create_companion still reads the new row back (RETURNING) — "+ Ek Misafir" would still be refused.';
  END IF;
  IF (SELECT prosecdef FROM pg_proc
       WHERE oid = to_regprocedure('public.create_companion(uuid, text, text, date, text, text, text)')) THEN
    RAISE EXCEPTION '147: create_companion became SECURITY DEFINER — it would let any role add a companion.';
  END IF;

  -- (b) set_guest_problematic: raises on 0 rows, still under the caller's RLS.
  SELECT prosrc INTO _src FROM pg_proc
   WHERE oid = to_regprocedure('public.set_guest_problematic(uuid, boolean, text)');
  IF _src IS NULL OR _src NOT LIKE '%IF NOT FOUND THEN%' OR _src NOT LIKE '%42501%' THEN
    RAISE EXCEPTION '147: set_guest_problematic does not raise when nothing was updated.';
  END IF;
  IF (SELECT prosecdef FROM pg_proc
       WHERE oid = to_regprocedure('public.set_guest_problematic(uuid, boolean, text)')) THEN
    RAISE EXCEPTION '147: set_guest_problematic became SECURITY DEFINER — it would let any role flag any guest.';
  END IF;

  -- (c) create_guest / update_guest: two refusals each, both HG409, no name,
  --     no dead-end wording, and still what 141 made them otherwise.
  SELECT prosrc INTO _src FROM pg_proc
   WHERE oid = to_regprocedure('public.create_guest(text, text, text, text, text, text, text, boolean, text)');
  _n := (length(_src) - length(replace(_src, 'USING ERRCODE = ''HG409''', ''))) / length('USING ERRCODE = ''HG409''');
  IF _n <> 2 THEN
    RAISE EXCEPTION '147: create_guest should carry 2 HG409 refusals (TC, passport), found %.', _n;
  END IF;
  IF _src LIKE '%auth_sees_guest%' OR _src LIKE '%görünmüyor%' OR _src LIKE '%zaten kayıtlı: \%%' THEN
    RAISE EXCEPTION '147: create_guest still names the guest or still says "görünmüyor".';
  END IF;
  IF _src NOT LIKE '%v_pp_hash := passport_fingerprint(v_pp);%'
     OR _src NOT LIKE '%WHEN unique_violation THEN%' THEN
    RAISE EXCEPTION '147: create_guest lost part of 141''s body.';
  END IF;

  SELECT prosrc INTO _src FROM pg_proc
   WHERE oid = to_regprocedure('public.update_guest(uuid, text, text, text, text, text, text, text, boolean, text)');
  _n := (length(_src) - length(replace(_src, 'USING ERRCODE = ''HG409''', ''))) / length('USING ERRCODE = ''HG409''');
  IF _n <> 2 THEN
    RAISE EXCEPTION '147: update_guest should carry 2 HG409 refusals (TC, passport), found %.', _n;
  END IF;
  IF _src LIKE '%auth_sees_guest%' OR _src LIKE '%görünmüyor%' OR _src LIKE '%misafire ait: \%%' THEN
    RAISE EXCEPTION '147: update_guest still names the guest or still says "görünmüyor".';
  END IF;
  IF _src NOT LIKE '%Bu misafire erişim yetkiniz yok%'
     OR _src NOT LIKE '%v_hash IS DISTINCT FROM v_own_hash%'
     OR _src NOT LIKE '%WHEN unique_violation THEN%' THEN
    RAISE EXCEPTION '147: update_guest lost part of 141''s body (scope check / own-number rule / race handler).';
  END IF;

  IF NOT (SELECT bool_and(prosecdef) FROM pg_proc
           WHERE oid IN (
             to_regprocedure('public.create_guest(text, text, text, text, text, text, text, boolean, text)'),
             to_regprocedure('public.update_guest(uuid, text, text, text, text, text, text, text, boolean, text)'))) THEN
    RAISE EXCEPTION '147: create_guest / update_guest are no longer SECURITY DEFINER — they could not read the fingerprints.';
  END IF;
  IF NOT has_function_privilege('authenticated',
        'public.create_guest(text, text, text, text, text, text, text, boolean, text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated',
        'public.update_guest(uuid, text, text, text, text, text, text, text, boolean, text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated',
        'public.create_companion(uuid, text, text, date, text, text, text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated',
        'public.set_guest_problematic(uuid, boolean, text)', 'EXECUTE') THEN
    RAISE EXCEPTION '147: one of the guest functions is no longer callable by authenticated.';
  END IF;

  -- (d) find_guest_by_identity: role-gated, audited, closed to anon.
  SELECT prosrc INTO _src FROM pg_proc
   WHERE oid = to_regprocedure('public.find_guest_by_identity(text, text)');
  IF _src IS NULL THEN
    RAISE EXCEPTION '147: find_guest_by_identity(text, text) is missing.';
  END IF;
  IF _src NOT LIKE '%GUEST_IDENTITY_LOOKUP%' OR _src NOT LIKE '%INSERT INTO audit_log%' THEN
    RAISE EXCEPTION '147: find_guest_by_identity does not write an audit row.';
  END IF;
  IF _src NOT LIKE '%NOT IN (''SUPER_ADMIN'', ''PROPERTY_MANAGER'', ''RECEPTION'', ''YETKILI'')%' THEN
    RAISE EXCEPTION '147: find_guest_by_identity is not limited to the four reservation-making roles.';
  END IF;
  IF _src NOT LIKE '%length(v_tc) = 11%' THEN
    RAISE EXCEPTION '147: find_guest_by_identity accepts a partial TC.';
  END IF;
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = to_regprocedure('public.find_guest_by_identity(text, text)')) THEN
    RAISE EXCEPTION '147: find_guest_by_identity is not SECURITY DEFINER — it could not read the fingerprints or write the audit row.';
  END IF;
  IF has_function_privilege('anon', 'public.find_guest_by_identity(text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION '147: find_guest_by_identity is callable by anon — REVOKE ... FROM public did not take.';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.find_guest_by_identity(text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION '147: find_guest_by_identity is not callable by authenticated.';
  END IF;

  -- (e) What must not have changed: the fingerprint functions stay closed, and
  --     auth_sees_guest stays defined (140 / 141 / 145 re-run against it).
  IF has_function_privilege('authenticated', 'public.tc_fingerprint(text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.passport_fingerprint(text)', 'EXECUTE') THEN
    RAISE EXCEPTION '147: a fingerprint function is callable by app users.';
  END IF;
  IF to_regprocedure('public.auth_sees_guest(uuid)') IS NULL THEN
    RAISE EXCEPTION '147: auth_sees_guest(uuid) is gone.';
  END IF;

  RAISE NOTICE
    '147 OK — Ek Misafir can be added for a guest picked from the list, a "Sorunlu" mark that cannot be saved now says so, the duplicate refusal names nobody (HG409) and find_guest_by_identity() answers with an audit row. Until the frontend is deployed the live app shows that refusal with "(HG409)" at its end. Next: run supabase/tests/rls_smoke_test.sql (PASS 35–37), and only then deploy the frontend.';
END;
$$;

-- Supabase reloads the API's schema cache on DDL by itself; this only says it
-- again, so the new function is callable the moment this file has run.
NOTIFY pgrst, 'reload schema';

-- =============================================================================
-- UNDO — only if the owner asks to go back.
-- =============================================================================
-- ⚠ Only with the OLD frontend live: the new one calls find_guest_by_identity().
-- (After an undo the smoke test stops at "migration 147 not applied".)
--
-- 1. create_guest / update_guest: run sections 6 and 7 of
--    141_guest_passport_unique.sql again (the two CREATE OR REPLACE FUNCTION
--    statements with their GRANTs). That brings back the refusal that names
--    the guest.
--
-- 2. Remove the leading "-- " from the lines below and run them together.
--
-- DROP FUNCTION IF EXISTS find_guest_by_identity(text, text);
--
-- CREATE OR REPLACE FUNCTION create_companion(
--   _guest_id     uuid,
--   _full_name    text,
--   _relationship text DEFAULT NULL,
--   _birth_date   date DEFAULT NULL,
--   _nationality  text DEFAULT NULL,
--   _tc_kimlik    text DEFAULT NULL,
--   _passport     text DEFAULT NULL
-- ) RETURNS guest_companions
-- LANGUAGE plpgsql
-- SECURITY INVOKER
-- SET search_path = public
-- AS $$
-- DECLARE
--   result guest_companions;
-- BEGIN
--   INSERT INTO guest_companions (
--     guest_id, full_name, relationship, birth_date, nationality,
--     tc_kimlik_encrypted, passport_encrypted
--   ) VALUES (
--     _guest_id, _full_name,
--     NULLIF(btrim(COALESCE(_relationship, '')), ''),
--     _birth_date,
--     NULLIF(btrim(COALESCE(_nationality, '')), ''),
--     encrypt_sensitive(_tc_kimlik),
--     encrypt_sensitive(_passport)
--   )
--   RETURNING * INTO result;
--   RETURN result;
-- END;
-- $$;
--
-- CREATE OR REPLACE FUNCTION set_guest_problematic(
--   _id              uuid,
--   _is_problematic  boolean,
--   _note            text DEFAULT NULL
-- ) RETURNS guests
-- LANGUAGE plpgsql
-- SECURITY INVOKER
-- SET search_path = public
-- AS $$
-- DECLARE
--   result guests;
-- BEGIN
--   UPDATE guests SET
--     is_problematic = COALESCE(_is_problematic, false),
--     problematic_note = NULLIF(btrim(COALESCE(_note, '')), '')
--   WHERE id = _id
--   RETURNING * INTO result;
--   RETURN result;
-- END;
-- $$;
--
-- NOTIFY pgrst, 'reload schema';
