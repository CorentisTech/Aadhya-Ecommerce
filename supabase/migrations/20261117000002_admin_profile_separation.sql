-- =============================================================================
-- BATCH 8 — Migration 2: Strict Customer/Admin Separation & Hardening
-- =============================================================================
-- PURPOSE
-- -------
-- Enforces strict database-level separation between customers and administrators:
--   1. Migrates phone + avatar from profiles → administrators for all admin UUIDs.
--   2. Re-points administrative foreign keys from profiles(id) → auth.users(id)
--      using rigorous single-column catalog matching:
--        • user_devices.user_id            (ON DELETE CASCADE)
--        • order_status_history.changed_by (ON DELETE SET NULL)
--        • audit_logs.actor_id             (ON DELETE SET NULL)
--        • support_tickets.assigned_to     (ON DELETE SET NULL)
--        • ticket_messages.sender_id       (ON DELETE SET NULL)
--      STRICT SAFETY: Validates source column, referenced schema/table/column,
--      confirms strictly single-column constraint, counts matching constraints
--      (requires exactly 1 or already migrated), strictly validates confdeltype
--      and convalidated, aborts safely if ambiguous, and strictly preserves
--      support_tickets.user_id referencing public.profiles(id).
--   3. Removes admin UUID rows from public.profiles (administrators table is the
--      sole authoritative source of truth for admin data).
--   4. Creates hardened helper public.is_administrator_uuid(UUID) (SECURITY DEFINER)
--      with pg_catalog, public, pg_temp search_path, zero RLS recursion, and strict
--      RPC probing defenses for normal user sessions.
--   5. Adds RLS policies on public.profiles using the hardened helper exclusively
--      (no raw subqueries) and scopes admin access explicitly to SELECT, UPDATE, DELETE.
--   6. Adds AS RESTRICTIVE RLS policies on shopping tables (carts, cart_items,
--      wishlists, addresses, reviews, orders) to guarantee administrators can
--      NEVER hold carts, wishlists, customer addresses, submit reviews, or place orders.
--
-- SAFETY & ZERO-DATA-LOSS
-- -----------------------
-- - All customer records (profiles, addresses, carts, orders) remain untouched.
-- - Public catalog browsing is completely unaffected.
-- - Wrapped in a single atomic transaction (BEGIN ... COMMIT).
-- =============================================================================

BEGIN;

-- ── STEP 1: Copy phone + avatar from profiles → administrators ─────────────
UPDATE public.administrators a
SET
    phone  = COALESCE(p.phone, a.phone),
    avatar = COALESCE(p.avatar, a.avatar, 'male')
FROM public.profiles p
WHERE p.id = a.id;

-- ── STEP 2: Re-point FKs referencing profiles(id) to auth.users(id) ────────
-- For each constraint:
--   1. Validates source table and column existence.
--   2. Inspects ALL foreign key constraints involving the target column using
--      LATERAL unnest(c.conkey) WITH ORDINALITY.
--   3. Identifies source and referenced columns at every position (1st, 2nd, 3rd+).
--   4. Detects composite FKs regardless of column position and aborts.
--   5. Detects duplicate FKs or unexpected referenced schemas/tables/columns and aborts.
--   6. Detects simultaneous references to profiles(id) and auth.users(id) and aborts.
--   7. Validates single-column status, confdeltype (ON DELETE action), and convalidated.
--   8. Strictly preserves support_tickets.user_id referencing public.profiles(id).

-- 2a. user_devices.user_id: profiles(id) -> auth.users(id) ON DELETE CASCADE
DO $$
DECLARE
  _total_fks INT;
  _composite_fks TEXT[];
  _profiles_fks TEXT[];
  _auth_users_fks TEXT[];
  _other_fks TEXT[];
  _existing_name TEXT;
  _existing_deltype CHAR(1);
  _existing_validated BOOLEAN;
  _existing_src_cols INT;
  _existing_ref_cols INT;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'user_devices' AND column_name = 'user_id'
  ) THEN
    RAISE EXCEPTION 'Schema mismatch: column public.user_devices.user_id does not exist';
  END IF;

  WITH fk_cols AS (
    SELECT
      c.oid AS con_oid,
      c.conname,
      c.confdeltype,
      c.convalidated,
      cardinality(c.conkey) AS src_col_count,
      cardinality(c.confkey) AS ref_col_count,
      k.ord AS col_pos,
      sa.attname AS src_col,
      rf_ns.nspname AS ref_schema,
      rf_cl.relname AS ref_table,
      fa.attname AS ref_col
    FROM pg_constraint c
    CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
    JOIN pg_attribute sa ON sa.attrelid = c.conrelid AND sa.attnum = k.attnum
    JOIN pg_class rf_cl ON rf_cl.oid = c.confrelid
    JOIN pg_namespace rf_ns ON rf_ns.oid = rf_cl.relnamespace
    JOIN pg_attribute fa ON fa.attrelid = c.confrelid AND fa.attnum = c.confkey[k.ord]
    WHERE c.contype = 'f'
      AND c.conrelid = 'public.user_devices'::regclass
      AND sa.attname = 'user_id'
  )
  SELECT
    count(DISTINCT conname),
    array_agg(DISTINCT conname) FILTER (WHERE src_col_count > 1 OR ref_col_count > 1),
    array_agg(DISTINCT conname) FILTER (WHERE src_col_count = 1 AND ref_col_count = 1 AND ref_schema = 'public' AND ref_table = 'profiles' AND ref_col = 'id'),
    array_agg(DISTINCT conname) FILTER (WHERE src_col_count = 1 AND ref_col_count = 1 AND ref_schema = 'auth' AND ref_table = 'users' AND ref_col = 'id'),
    array_agg(DISTINCT conname) FILTER (WHERE NOT (
      (src_col_count = 1 AND ref_col_count = 1 AND ref_schema = 'public' AND ref_table = 'profiles' AND ref_col = 'id') OR
      (src_col_count = 1 AND ref_col_count = 1 AND ref_schema = 'auth' AND ref_table = 'users' AND ref_col = 'id')
    ))
  INTO
    _total_fks,
    _composite_fks,
    _profiles_fks,
    _auth_users_fks,
    _other_fks
  FROM fk_cols;

  IF cardinality(_composite_fks) > 0 THEN
    RAISE EXCEPTION 'Schema mismatch: found composite foreign key(s) % involving public.user_devices(user_id). Aborting without dropping any constraints.', _composite_fks;
  END IF;

  IF cardinality(_profiles_fks) > 0 AND cardinality(_auth_users_fks) > 0 THEN
    RAISE EXCEPTION 'Conflicting foreign keys detected on user_devices(user_id): found constraints referencing both public.profiles(id) (%) and auth.users(id) (%). Aborting to prevent inconsistent state.', _profiles_fks, _auth_users_fks;
  END IF;

  IF cardinality(_other_fks) > 0 THEN
    RAISE EXCEPTION 'Unexpected foreign key(s) detected on user_devices(user_id): (%). Aborting without dropping anything.', _other_fks;
  END IF;

  IF _total_fks > 1 THEN
    RAISE EXCEPTION 'Duplicate foreign keys detected on user_devices(user_id) (count: %). Aborting.', _total_fks;
  END IF;

  IF _total_fks = 0 OR _total_fks IS NULL THEN
    RAISE EXCEPTION 'Schema mismatch: expected foreign key on user_devices(user_id) referencing profiles(id) or auth.users(id) not found';
  END IF;

  IF cardinality(_profiles_fks) = 1 THEN
    SELECT cardinality(c.conkey), cardinality(c.confkey), c.conname
    INTO _existing_src_cols, _existing_ref_cols, _existing_name
    FROM pg_constraint c
    WHERE c.conname = _profiles_fks[1] AND c.conrelid = 'public.user_devices'::regclass;

    IF _existing_src_cols <> 1 OR _existing_ref_cols <> 1 THEN
      RAISE EXCEPTION 'Schema mismatch: existing FK % on user_devices(user_id) is composite', _existing_name;
    END IF;

    EXECUTE 'ALTER TABLE public.user_devices DROP CONSTRAINT ' || quote_ident(_profiles_fks[1]);
    EXECUTE 'ALTER TABLE public.user_devices ADD CONSTRAINT user_devices_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE';

  ELSIF cardinality(_auth_users_fks) = 1 THEN
    SELECT cardinality(c.conkey), cardinality(c.confkey), c.conname, c.confdeltype, c.convalidated
    INTO _existing_src_cols, _existing_ref_cols, _existing_name, _existing_deltype, _existing_validated
    FROM pg_constraint c
    WHERE c.conname = _auth_users_fks[1] AND c.conrelid = 'public.user_devices'::regclass;

    IF _existing_src_cols <> 1 OR _existing_ref_cols <> 1 THEN
      RAISE EXCEPTION 'Schema mismatch: existing FK % on user_devices(user_id) -> auth.users(id) is composite', _existing_name;
    END IF;
    IF _existing_deltype <> 'c' THEN
      RAISE EXCEPTION 'Schema mismatch: existing FK % on user_devices(user_id) -> auth.users(id) has invalid confdeltype "%" (expected "c" for CASCADE)', _existing_name, _existing_deltype;
    END IF;
    IF NOT _existing_validated THEN
      RAISE EXCEPTION 'Schema mismatch: existing FK % on user_devices(user_id) -> auth.users(id) is not validated (convalidated = false)', _existing_name;
    END IF;
    RETURN;
  ELSE
    RAISE EXCEPTION 'Schema mismatch: unexpected foreign key state on user_devices(user_id)';
  END IF;
END $$;

-- 2b. order_status_history.changed_by: profiles(id) -> auth.users(id) ON DELETE SET NULL
DO $$
DECLARE
  _total_fks INT;
  _composite_fks TEXT[];
  _profiles_fks TEXT[];
  _auth_users_fks TEXT[];
  _other_fks TEXT[];
  _existing_name TEXT;
  _existing_deltype CHAR(1);
  _existing_validated BOOLEAN;
  _existing_src_cols INT;
  _existing_ref_cols INT;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'order_status_history' AND column_name = 'changed_by'
  ) THEN
    RAISE EXCEPTION 'Schema mismatch: column public.order_status_history.changed_by does not exist';
  END IF;

  WITH fk_cols AS (
    SELECT
      c.oid AS con_oid,
      c.conname,
      c.confdeltype,
      c.convalidated,
      cardinality(c.conkey) AS src_col_count,
      cardinality(c.confkey) AS ref_col_count,
      k.ord AS col_pos,
      sa.attname AS src_col,
      rf_ns.nspname AS ref_schema,
      rf_cl.relname AS ref_table,
      fa.attname AS ref_col
    FROM pg_constraint c
    CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
    JOIN pg_attribute sa ON sa.attrelid = c.conrelid AND sa.attnum = k.attnum
    JOIN pg_class rf_cl ON rf_cl.oid = c.confrelid
    JOIN pg_namespace rf_ns ON rf_ns.oid = rf_cl.relnamespace
    JOIN pg_attribute fa ON fa.attrelid = c.confrelid AND fa.attnum = c.confkey[k.ord]
    WHERE c.contype = 'f'
      AND c.conrelid = 'public.order_status_history'::regclass
      AND sa.attname = 'changed_by'
  )
  SELECT
    count(DISTINCT conname),
    array_agg(DISTINCT conname) FILTER (WHERE src_col_count > 1 OR ref_col_count > 1),
    array_agg(DISTINCT conname) FILTER (WHERE src_col_count = 1 AND ref_col_count = 1 AND ref_schema = 'public' AND ref_table = 'profiles' AND ref_col = 'id'),
    array_agg(DISTINCT conname) FILTER (WHERE src_col_count = 1 AND ref_col_count = 1 AND ref_schema = 'auth' AND ref_table = 'users' AND ref_col = 'id'),
    array_agg(DISTINCT conname) FILTER (WHERE NOT (
      (src_col_count = 1 AND ref_col_count = 1 AND ref_schema = 'public' AND ref_table = 'profiles' AND ref_col = 'id') OR
      (src_col_count = 1 AND ref_col_count = 1 AND ref_schema = 'auth' AND ref_table = 'users' AND ref_col = 'id')
    ))
  INTO
    _total_fks,
    _composite_fks,
    _profiles_fks,
    _auth_users_fks,
    _other_fks
  FROM fk_cols;

  IF cardinality(_composite_fks) > 0 THEN
    RAISE EXCEPTION 'Schema mismatch: found composite foreign key(s) % involving public.order_status_history(changed_by). Aborting without dropping any constraints.', _composite_fks;
  END IF;

  IF cardinality(_profiles_fks) > 0 AND cardinality(_auth_users_fks) > 0 THEN
    RAISE EXCEPTION 'Conflicting foreign keys detected on order_status_history(changed_by): found constraints referencing both public.profiles(id) (%) and auth.users(id) (%). Aborting to prevent inconsistent state.', _profiles_fks, _auth_users_fks;
  END IF;

  IF cardinality(_other_fks) > 0 THEN
    RAISE EXCEPTION 'Unexpected foreign key(s) detected on order_status_history(changed_by): (%). Aborting without dropping anything.', _other_fks;
  END IF;

  IF _total_fks > 1 THEN
    RAISE EXCEPTION 'Duplicate foreign keys detected on order_status_history(changed_by) (count: %). Aborting.', _total_fks;
  END IF;

  IF _total_fks = 0 OR _total_fks IS NULL THEN
    RAISE EXCEPTION 'Schema mismatch: expected foreign key on order_status_history(changed_by) referencing profiles(id) or auth.users(id) not found';
  END IF;

  IF cardinality(_profiles_fks) = 1 THEN
    SELECT cardinality(c.conkey), cardinality(c.confkey), c.conname
    INTO _existing_src_cols, _existing_ref_cols, _existing_name
    FROM pg_constraint c
    WHERE c.conname = _profiles_fks[1] AND c.conrelid = 'public.order_status_history'::regclass;

    IF _existing_src_cols <> 1 OR _existing_ref_cols <> 1 THEN
      RAISE EXCEPTION 'Schema mismatch: existing FK % on order_status_history(changed_by) is composite', _existing_name;
    END IF;

    EXECUTE 'ALTER TABLE public.order_status_history DROP CONSTRAINT ' || quote_ident(_profiles_fks[1]);
    EXECUTE 'ALTER TABLE public.order_status_history ADD CONSTRAINT order_status_history_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES auth.users(id) ON DELETE SET NULL';

  ELSIF cardinality(_auth_users_fks) = 1 THEN
    SELECT cardinality(c.conkey), cardinality(c.confkey), c.conname, c.confdeltype, c.convalidated
    INTO _existing_src_cols, _existing_ref_cols, _existing_name, _existing_deltype, _existing_validated
    FROM pg_constraint c
    WHERE c.conname = _auth_users_fks[1] AND c.conrelid = 'public.order_status_history'::regclass;

    IF _existing_src_cols <> 1 OR _existing_ref_cols <> 1 THEN
      RAISE EXCEPTION 'Schema mismatch: existing FK % on order_status_history(changed_by) -> auth.users(id) is composite', _existing_name;
    END IF;
    IF _existing_deltype <> 'n' THEN
      RAISE EXCEPTION 'Schema mismatch: existing FK % on order_status_history(changed_by) -> auth.users(id) has invalid confdeltype "%" (expected "n" for SET NULL)', _existing_name, _existing_deltype;
    END IF;
    IF NOT _existing_validated THEN
      RAISE EXCEPTION 'Schema mismatch: existing FK % on order_status_history(changed_by) -> auth.users(id) is not validated (convalidated = false)', _existing_name;
    END IF;
    RETURN;
  ELSE
    RAISE EXCEPTION 'Schema mismatch: unexpected foreign key state on order_status_history(changed_by)';
  END IF;
END $$;

-- 2c. audit_logs.actor_id: profiles(id) -> auth.users(id) ON DELETE SET NULL
DO $$
DECLARE
  _total_fks INT;
  _composite_fks TEXT[];
  _profiles_fks TEXT[];
  _auth_users_fks TEXT[];
  _other_fks TEXT[];
  _existing_name TEXT;
  _existing_deltype CHAR(1);
  _existing_validated BOOLEAN;
  _existing_src_cols INT;
  _existing_ref_cols INT;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'audit_logs' AND column_name = 'actor_id'
  ) THEN
    RAISE EXCEPTION 'Schema mismatch: column public.audit_logs.actor_id does not exist';
  END IF;

  WITH fk_cols AS (
    SELECT
      c.oid AS con_oid,
      c.conname,
      c.confdeltype,
      c.convalidated,
      cardinality(c.conkey) AS src_col_count,
      cardinality(c.confkey) AS ref_col_count,
      k.ord AS col_pos,
      sa.attname AS src_col,
      rf_ns.nspname AS ref_schema,
      rf_cl.relname AS ref_table,
      fa.attname AS ref_col
    FROM pg_constraint c
    CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
    JOIN pg_attribute sa ON sa.attrelid = c.conrelid AND sa.attnum = k.attnum
    JOIN pg_class rf_cl ON rf_cl.oid = c.confrelid
    JOIN pg_namespace rf_ns ON rf_ns.oid = rf_cl.relnamespace
    JOIN pg_attribute fa ON fa.attrelid = c.confrelid AND fa.attnum = c.confkey[k.ord]
    WHERE c.contype = 'f'
      AND c.conrelid = 'public.audit_logs'::regclass
      AND sa.attname = 'actor_id'
  )
  SELECT
    count(DISTINCT conname),
    array_agg(DISTINCT conname) FILTER (WHERE src_col_count > 1 OR ref_col_count > 1),
    array_agg(DISTINCT conname) FILTER (WHERE src_col_count = 1 AND ref_col_count = 1 AND ref_schema = 'public' AND ref_table = 'profiles' AND ref_col = 'id'),
    array_agg(DISTINCT conname) FILTER (WHERE src_col_count = 1 AND ref_col_count = 1 AND ref_schema = 'auth' AND ref_table = 'users' AND ref_col = 'id'),
    array_agg(DISTINCT conname) FILTER (WHERE NOT (
      (src_col_count = 1 AND ref_col_count = 1 AND ref_schema = 'public' AND ref_table = 'profiles' AND ref_col = 'id') OR
      (src_col_count = 1 AND ref_col_count = 1 AND ref_schema = 'auth' AND ref_table = 'users' AND ref_col = 'id')
    ))
  INTO
    _total_fks,
    _composite_fks,
    _profiles_fks,
    _auth_users_fks,
    _other_fks
  FROM fk_cols;

  IF cardinality(_composite_fks) > 0 THEN
    RAISE EXCEPTION 'Schema mismatch: found composite foreign key(s) % involving public.audit_logs(actor_id). Aborting without dropping any constraints.', _composite_fks;
  END IF;

  IF cardinality(_profiles_fks) > 0 AND cardinality(_auth_users_fks) > 0 THEN
    RAISE EXCEPTION 'Conflicting foreign keys detected on audit_logs(actor_id): found constraints referencing both public.profiles(id) (%) and auth.users(id) (%). Aborting to prevent inconsistent state.', _profiles_fks, _auth_users_fks;
  END IF;

  IF cardinality(_other_fks) > 0 THEN
    RAISE EXCEPTION 'Unexpected foreign key(s) detected on audit_logs(actor_id): (%). Aborting without dropping anything.', _other_fks;
  END IF;

  IF _total_fks > 1 THEN
    RAISE EXCEPTION 'Duplicate foreign keys detected on audit_logs(actor_id) (count: %). Aborting.', _total_fks;
  END IF;

  IF _total_fks = 0 OR _total_fks IS NULL THEN
    RAISE EXCEPTION 'Schema mismatch: expected foreign key on audit_logs(actor_id) referencing profiles(id) or auth.users(id) not found';
  END IF;

  IF cardinality(_profiles_fks) = 1 THEN
    SELECT cardinality(c.conkey), cardinality(c.confkey), c.conname
    INTO _existing_src_cols, _existing_ref_cols, _existing_name
    FROM pg_constraint c
    WHERE c.conname = _profiles_fks[1] AND c.conrelid = 'public.audit_logs'::regclass;

    IF _existing_src_cols <> 1 OR _existing_ref_cols <> 1 THEN
      RAISE EXCEPTION 'Schema mismatch: existing FK % on audit_logs(actor_id) is composite', _existing_name;
    END IF;

    EXECUTE 'ALTER TABLE public.audit_logs DROP CONSTRAINT ' || quote_ident(_profiles_fks[1]);
    EXECUTE 'ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES auth.users(id) ON DELETE SET NULL';

  ELSIF cardinality(_auth_users_fks) = 1 THEN
    SELECT cardinality(c.conkey), cardinality(c.confkey), c.conname, c.confdeltype, c.convalidated
    INTO _existing_src_cols, _existing_ref_cols, _existing_name, _existing_deltype, _existing_validated
    FROM pg_constraint c
    WHERE c.conname = _auth_users_fks[1] AND c.conrelid = 'public.audit_logs'::regclass;

    IF _existing_src_cols <> 1 OR _existing_ref_cols <> 1 THEN
      RAISE EXCEPTION 'Schema mismatch: existing FK % on audit_logs(actor_id) -> auth.users(id) is composite', _existing_name;
    END IF;
    IF _existing_deltype <> 'n' THEN
      RAISE EXCEPTION 'Schema mismatch: existing FK % on audit_logs(actor_id) -> auth.users(id) has invalid confdeltype "%" (expected "n" for SET NULL)', _existing_name, _existing_deltype;
    END IF;
    IF NOT _existing_validated THEN
      RAISE EXCEPTION 'Schema mismatch: existing FK % on audit_logs(actor_id) -> auth.users(id) is not validated (convalidated = false)', _existing_name;
    END IF;
    RETURN;
  ELSE
    RAISE EXCEPTION 'Schema mismatch: unexpected foreign key state on audit_logs(actor_id)';
  END IF;
END $$;

-- 2d. support_tickets.assigned_to: profiles(id) -> auth.users(id) ON DELETE SET NULL
-- NOTE: support_tickets.user_id is strictly PRESERVED referencing public.profiles(id).
DO $$
DECLARE
  _total_fks INT;
  _composite_fks TEXT[];
  _profiles_fks TEXT[];
  _auth_users_fks TEXT[];
  _other_fks TEXT[];
  _existing_name TEXT;
  _existing_deltype CHAR(1);
  _existing_validated BOOLEAN;
  _existing_src_cols INT;
  _existing_ref_cols INT;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'support_tickets' AND column_name = 'assigned_to'
  ) THEN
    RAISE EXCEPTION 'Schema mismatch: column public.support_tickets.assigned_to does not exist';
  END IF;

  WITH fk_cols AS (
    SELECT
      c.oid AS con_oid,
      c.conname,
      c.confdeltype,
      c.convalidated,
      cardinality(c.conkey) AS src_col_count,
      cardinality(c.confkey) AS ref_col_count,
      k.ord AS col_pos,
      sa.attname AS src_col,
      rf_ns.nspname AS ref_schema,
      rf_cl.relname AS ref_table,
      fa.attname AS ref_col
    FROM pg_constraint c
    CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
    JOIN pg_attribute sa ON sa.attrelid = c.conrelid AND sa.attnum = k.attnum
    JOIN pg_class rf_cl ON rf_cl.oid = c.confrelid
    JOIN pg_namespace rf_ns ON rf_ns.oid = rf_cl.relnamespace
    JOIN pg_attribute fa ON fa.attrelid = c.confrelid AND fa.attnum = c.confkey[k.ord]
    WHERE c.contype = 'f'
      AND c.conrelid = 'public.support_tickets'::regclass
      AND sa.attname = 'assigned_to'
  )
  SELECT
    count(DISTINCT conname),
    array_agg(DISTINCT conname) FILTER (WHERE src_col_count > 1 OR ref_col_count > 1),
    array_agg(DISTINCT conname) FILTER (WHERE src_col_count = 1 AND ref_col_count = 1 AND ref_schema = 'public' AND ref_table = 'profiles' AND ref_col = 'id'),
    array_agg(DISTINCT conname) FILTER (WHERE src_col_count = 1 AND ref_col_count = 1 AND ref_schema = 'auth' AND ref_table = 'users' AND ref_col = 'id'),
    array_agg(DISTINCT conname) FILTER (WHERE NOT (
      (src_col_count = 1 AND ref_col_count = 1 AND ref_schema = 'public' AND ref_table = 'profiles' AND ref_col = 'id') OR
      (src_col_count = 1 AND ref_col_count = 1 AND ref_schema = 'auth' AND ref_table = 'users' AND ref_col = 'id')
    ))
  INTO
    _total_fks,
    _composite_fks,
    _profiles_fks,
    _auth_users_fks,
    _other_fks
  FROM fk_cols;

  IF cardinality(_composite_fks) > 0 THEN
    RAISE EXCEPTION 'Schema mismatch: found composite foreign key(s) % involving public.support_tickets(assigned_to). Aborting without dropping any constraints.', _composite_fks;
  END IF;

  IF cardinality(_profiles_fks) > 0 AND cardinality(_auth_users_fks) > 0 THEN
    RAISE EXCEPTION 'Conflicting foreign keys detected on support_tickets(assigned_to): found constraints referencing both public.profiles(id) (%) and auth.users(id) (%). Aborting to prevent inconsistent state.', _profiles_fks, _auth_users_fks;
  END IF;

  IF cardinality(_other_fks) > 0 THEN
    RAISE EXCEPTION 'Unexpected foreign key(s) detected on support_tickets(assigned_to): (%). Aborting without dropping anything.', _other_fks;
  END IF;

  IF _total_fks > 1 THEN
    RAISE EXCEPTION 'Duplicate foreign keys detected on support_tickets(assigned_to) (count: %). Aborting.', _total_fks;
  END IF;

  IF _total_fks = 0 OR _total_fks IS NULL THEN
    RAISE EXCEPTION 'Schema mismatch: expected foreign key on support_tickets(assigned_to) referencing profiles(id) or auth.users(id) not found';
  END IF;

  IF cardinality(_profiles_fks) = 1 THEN
    SELECT cardinality(c.conkey), cardinality(c.confkey), c.conname
    INTO _existing_src_cols, _existing_ref_cols, _existing_name
    FROM pg_constraint c
    WHERE c.conname = _profiles_fks[1] AND c.conrelid = 'public.support_tickets'::regclass;

    IF _existing_src_cols <> 1 OR _existing_ref_cols <> 1 THEN
      RAISE EXCEPTION 'Schema mismatch: existing FK % on support_tickets(assigned_to) is composite', _existing_name;
    END IF;

    EXECUTE 'ALTER TABLE public.support_tickets DROP CONSTRAINT ' || quote_ident(_profiles_fks[1]);
    EXECUTE 'ALTER TABLE public.support_tickets ADD CONSTRAINT support_tickets_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES auth.users(id) ON DELETE SET NULL';

  ELSIF cardinality(_auth_users_fks) = 1 THEN
    SELECT cardinality(c.conkey), cardinality(c.confkey), c.conname, c.confdeltype, c.convalidated
    INTO _existing_src_cols, _existing_ref_cols, _existing_name, _existing_deltype, _existing_validated
    FROM pg_constraint c
    WHERE c.conname = _auth_users_fks[1] AND c.conrelid = 'public.support_tickets'::regclass;

    IF _existing_src_cols <> 1 OR _existing_ref_cols <> 1 THEN
      RAISE EXCEPTION 'Schema mismatch: existing FK % on support_tickets(assigned_to) -> auth.users(id) is composite', _existing_name;
    END IF;
    IF _existing_deltype <> 'n' THEN
      RAISE EXCEPTION 'Schema mismatch: existing FK % on support_tickets(assigned_to) -> auth.users(id) has invalid confdeltype "%" (expected "n" for SET NULL)', _existing_name, _existing_deltype;
    END IF;
    IF NOT _existing_validated THEN
      RAISE EXCEPTION 'Schema mismatch: existing FK % on support_tickets(assigned_to) -> auth.users(id) is not validated (convalidated = false)', _existing_name;
    END IF;
    RETURN;
  ELSE
    RAISE EXCEPTION 'Schema mismatch: unexpected foreign key state on support_tickets(assigned_to)';
  END IF;
END $$;

-- 2e. ticket_messages.sender_id: profiles(id) -> auth.users(id) ON DELETE SET NULL
DO $$
DECLARE
  _total_fks INT;
  _composite_fks TEXT[];
  _profiles_fks TEXT[];
  _auth_users_fks TEXT[];
  _other_fks TEXT[];
  _existing_name TEXT;
  _existing_deltype CHAR(1);
  _existing_validated BOOLEAN;
  _existing_src_cols INT;
  _existing_ref_cols INT;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'ticket_messages' AND column_name = 'sender_id'
  ) THEN
    RAISE EXCEPTION 'Schema mismatch: column public.ticket_messages.sender_id does not exist';
  END IF;

  WITH fk_cols AS (
    SELECT
      c.oid AS con_oid,
      c.conname,
      c.confdeltype,
      c.convalidated,
      cardinality(c.conkey) AS src_col_count,
      cardinality(c.confkey) AS ref_col_count,
      k.ord AS col_pos,
      sa.attname AS src_col,
      rf_ns.nspname AS ref_schema,
      rf_cl.relname AS ref_table,
      fa.attname AS ref_col
    FROM pg_constraint c
    CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
    JOIN pg_attribute sa ON sa.attrelid = c.conrelid AND sa.attnum = k.attnum
    JOIN pg_class rf_cl ON rf_cl.oid = c.confrelid
    JOIN pg_namespace rf_ns ON rf_ns.oid = rf_cl.relnamespace
    JOIN pg_attribute fa ON fa.attrelid = c.confrelid AND fa.attnum = c.confkey[k.ord]
    WHERE c.contype = 'f'
      AND c.conrelid = 'public.ticket_messages'::regclass
      AND sa.attname = 'sender_id'
  )
  SELECT
    count(DISTINCT conname),
    array_agg(DISTINCT conname) FILTER (WHERE src_col_count > 1 OR ref_col_count > 1),
    array_agg(DISTINCT conname) FILTER (WHERE src_col_count = 1 AND ref_col_count = 1 AND ref_schema = 'public' AND ref_table = 'profiles' AND ref_col = 'id'),
    array_agg(DISTINCT conname) FILTER (WHERE src_col_count = 1 AND ref_col_count = 1 AND ref_schema = 'auth' AND ref_table = 'users' AND ref_col = 'id'),
    array_agg(DISTINCT conname) FILTER (WHERE NOT (
      (src_col_count = 1 AND ref_col_count = 1 AND ref_schema = 'public' AND ref_table = 'profiles' AND ref_col = 'id') OR
      (src_col_count = 1 AND ref_col_count = 1 AND ref_schema = 'auth' AND ref_table = 'users' AND ref_col = 'id')
    ))
  INTO
    _total_fks,
    _composite_fks,
    _profiles_fks,
    _auth_users_fks,
    _other_fks
  FROM fk_cols;

  IF cardinality(_composite_fks) > 0 THEN
    RAISE EXCEPTION 'Schema mismatch: found composite foreign key(s) % involving public.ticket_messages(sender_id). Aborting without dropping any constraints.', _composite_fks;
  END IF;

  IF cardinality(_profiles_fks) > 0 AND cardinality(_auth_users_fks) > 0 THEN
    RAISE EXCEPTION 'Conflicting foreign keys detected on ticket_messages(sender_id): found constraints referencing both public.profiles(id) (%) and auth.users(id) (%). Aborting to prevent inconsistent state.', _profiles_fks, _auth_users_fks;
  END IF;

  IF cardinality(_other_fks) > 0 THEN
    RAISE EXCEPTION 'Unexpected foreign key(s) detected on ticket_messages(sender_id): (%). Aborting without dropping anything.', _other_fks;
  END IF;

  IF _total_fks > 1 THEN
    RAISE EXCEPTION 'Duplicate foreign keys detected on ticket_messages(sender_id) (count: %). Aborting.', _total_fks;
  END IF;

  IF _total_fks = 0 OR _total_fks IS NULL THEN
    RAISE EXCEPTION 'Schema mismatch: expected foreign key on ticket_messages(sender_id) referencing profiles(id) or auth.users(id) not found';
  END IF;

  IF cardinality(_profiles_fks) = 1 THEN
    SELECT cardinality(c.conkey), cardinality(c.confkey), c.conname
    INTO _existing_src_cols, _existing_ref_cols, _existing_name
    FROM pg_constraint c
    WHERE c.conname = _profiles_fks[1] AND c.conrelid = 'public.ticket_messages'::regclass;

    IF _existing_src_cols <> 1 OR _existing_ref_cols <> 1 THEN
      RAISE EXCEPTION 'Schema mismatch: existing FK % on ticket_messages(sender_id) is composite', _existing_name;
    END IF;

    EXECUTE 'ALTER TABLE public.ticket_messages DROP CONSTRAINT ' || quote_ident(_profiles_fks[1]);
    EXECUTE 'ALTER TABLE public.ticket_messages ADD CONSTRAINT ticket_messages_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES auth.users(id) ON DELETE SET NULL';

  ELSIF cardinality(_auth_users_fks) = 1 THEN
    SELECT cardinality(c.conkey), cardinality(c.confkey), c.conname, c.confdeltype, c.convalidated
    INTO _existing_src_cols, _existing_ref_cols, _existing_name, _existing_deltype, _existing_validated
    FROM pg_constraint c
    WHERE c.conname = _auth_users_fks[1] AND c.conrelid = 'public.ticket_messages'::regclass;

    IF _existing_src_cols <> 1 OR _existing_ref_cols <> 1 THEN
      RAISE EXCEPTION 'Schema mismatch: existing FK % on ticket_messages(sender_id) -> auth.users(id) is composite', _existing_name;
    END IF;
    IF _existing_deltype <> 'n' THEN
      RAISE EXCEPTION 'Schema mismatch: existing FK % on ticket_messages(sender_id) -> auth.users(id) has invalid confdeltype "%" (expected "n" for SET NULL)', _existing_name, _existing_deltype;
    END IF;
    IF NOT _existing_validated THEN
      RAISE EXCEPTION 'Schema mismatch: existing FK % on ticket_messages(sender_id) -> auth.users(id) is not validated (convalidated = false)', _existing_name;
    END IF;
    RETURN;
  ELSE
    RAISE EXCEPTION 'Schema mismatch: unexpected foreign key state on ticket_messages(sender_id)';
  END IF;
END $$;

-- ── STEP 3: Remove admin UUID rows from profiles ──────────────────────────
-- Customer rows remain completely untouched.
-- Cascading carts (3 test admin carts) are safely dropped.
DELETE FROM public.profiles
WHERE id IN (SELECT id FROM public.administrators);

-- ── STEP 4: Hardened helper function for safe, zero-recursion RLS evaluation ─
CREATE OR REPLACE FUNCTION public.is_administrator_uuid(user_uuid UUID DEFAULT auth.uid())
RETURNS BOOLEAN AS $$
DECLARE
    _caller_role TEXT := COALESCE(
        current_setting('request.jwt.claim.role', true),
        (auth.jwt() ->> 'role'),
        ''
    );
    _target UUID;
BEGIN
    -- 1. Normal client sessions (anon or authenticated via PostgREST):
    -- Prevent probing arbitrary UUIDs through RPC.
    -- Normal user sessions are strictly restricted to evaluating their own identity (auth.uid()).
    IF _caller_role IN ('anon', 'authenticated') THEN
        IF user_uuid IS NOT NULL AND (auth.uid() IS NULL OR user_uuid IS DISTINCT FROM auth.uid()) THEN
            RETURN FALSE;
        END IF;
        _target := auth.uid();
    ELSE
        -- 2. Trusted backend execution (service_role, postgres superuser, aadhya_app application pool):
        _target := COALESCE(user_uuid, auth.uid());
    END IF;

    -- If target is NULL (e.g. unauthenticated guest session), target cannot be an administrator
    IF _target IS NULL THEN
        RETURN FALSE;
    END IF;

    RETURN EXISTS (
        SELECT 1 FROM public.administrators WHERE id = _target
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp;

ALTER FUNCTION public.is_administrator_uuid(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_administrator_uuid(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_administrator_uuid(UUID) TO authenticated, anon, aadhya_app, service_role;

-- ── STEP 5: RLS guards on profiles ───────────────────────────────────────
-- 5a. Update permissive INSERT policy for regular customers (no raw subqueries)
DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;

CREATE POLICY "Users can insert own profile" ON public.profiles
    FOR INSERT
    WITH CHECK (
        auth.uid() = id
        AND NOT public.is_administrator_uuid(auth.uid())
    );

-- 5b. Add AS RESTRICTIVE policy to guarantee NO permissive policy can override
DROP POLICY IF EXISTS "profiles_block_admin_uuid_insert" ON public.profiles;

CREATE POLICY "profiles_block_admin_uuid_insert" ON public.profiles
    AS RESTRICTIVE
    FOR INSERT
    WITH CHECK (
        NOT public.is_administrator_uuid(id)
    );

-- 5c. Scope admin profile access explicitly to SELECT, UPDATE, DELETE (no admin INSERT)
DROP POLICY IF EXISTS "Admins have full access" ON public.profiles;
DROP POLICY IF EXISTS "Admins can view all profiles" ON public.profiles;
DROP POLICY IF EXISTS "Admins can update customer profiles" ON public.profiles;
DROP POLICY IF EXISTS "Admins can delete customer profiles" ON public.profiles;

CREATE POLICY "Admins can view all profiles" ON public.profiles
    FOR SELECT
    USING (is_admin());

CREATE POLICY "Admins can update customer profiles" ON public.profiles
    FOR UPDATE
    USING    (is_admin())
    WITH CHECK (is_admin() AND NOT public.is_administrator_uuid(id));

CREATE POLICY "Admins can delete customer profiles" ON public.profiles
    FOR DELETE
    USING (is_admin());

-- ── STEP 6: RLS guards on customer shopping tables ───────────────────────
-- In PostgreSQL, AS RESTRICTIVE policies are combined with AND across all policies.
-- These guarantee that administrators can NEVER hold carts, wishlists, customer
-- addresses, submit reviews, or place customer orders.

-- 6a. carts: Block admin user_id
DROP POLICY IF EXISTS "carts_block_admin_uuid" ON public.carts;
CREATE POLICY "carts_block_admin_uuid" ON public.carts
    AS RESTRICTIVE
    FOR ALL
    USING      (NOT public.is_administrator_uuid(user_id))
    WITH CHECK (NOT public.is_administrator_uuid(user_id));

-- 6b. cart_items: Block admin user session
DROP POLICY IF EXISTS "cart_items_block_admin" ON public.cart_items;
CREATE POLICY "cart_items_block_admin" ON public.cart_items
    AS RESTRICTIVE
    FOR ALL
    USING      (NOT public.is_administrator_uuid(auth.uid()))
    WITH CHECK (NOT public.is_administrator_uuid(auth.uid()));

-- 6c. wishlists: Block admin user_id
DROP POLICY IF EXISTS "wishlists_block_admin_uuid" ON public.wishlists;
CREATE POLICY "wishlists_block_admin_uuid" ON public.wishlists
    AS RESTRICTIVE
    FOR ALL
    USING      (NOT public.is_administrator_uuid(user_id))
    WITH CHECK (NOT public.is_administrator_uuid(user_id));

-- 6d. addresses: Block admin user_id
DROP POLICY IF EXISTS "addresses_block_admin_uuid" ON public.addresses;
CREATE POLICY "addresses_block_admin_uuid" ON public.addresses
    AS RESTRICTIVE
    FOR ALL
    USING      (NOT public.is_administrator_uuid(user_id))
    WITH CHECK (NOT public.is_administrator_uuid(user_id));

-- 6e. reviews: Block admin review submission
DROP POLICY IF EXISTS "reviews_block_admin_submit" ON public.reviews;
CREATE POLICY "reviews_block_admin_submit" ON public.reviews
    AS RESTRICTIVE
    FOR INSERT
    WITH CHECK (NOT public.is_administrator_uuid(user_id));

-- 6f. orders: Block admin user_id on customer order creation
DROP POLICY IF EXISTS "orders_block_admin_customer_insert" ON public.orders;
CREATE POLICY "orders_block_admin_customer_insert" ON public.orders
    AS RESTRICTIVE
    FOR INSERT
    WITH CHECK (NOT public.is_administrator_uuid(user_id));

COMMIT;

-- =============================================================================
-- ROLLBACK SCRIPT & RECOVERY PROCEDURE
-- =============================================================================
-- Run in Supabase SQL Editor if reversal of Migration 2 is required.
-- Validates snapshot metadata, verifies row counts, compares every restorable
-- column using IS DISTINCT FROM (NULL-safe), detects conflicting carts/items,
-- aborts if snapshot is missing/incomplete (NO silent hardcoded fallbacks),
-- blocks overwriting of newer legitimate data, checks for orphaned references,
-- restores FKs with verified ON DELETE behavior, and reconciles tracking.
-- Atomically wrapped in BEGIN ... COMMIT.
-- =============================================================================
-- BEGIN;
--
-- -- 1. Drop restrictive policies on customer shopping tables
-- DROP POLICY IF EXISTS "orders_block_admin_customer_insert" ON public.orders;
-- DROP POLICY IF EXISTS "reviews_block_admin_submit" ON public.reviews;
-- DROP POLICY IF EXISTS "addresses_block_admin_uuid" ON public.addresses;
-- DROP POLICY IF EXISTS "wishlists_block_admin_uuid" ON public.wishlists;
-- DROP POLICY IF EXISTS "cart_items_block_admin" ON public.cart_items;
-- DROP POLICY IF EXISTS "carts_block_admin_uuid" ON public.carts;
-- DROP POLICY IF EXISTS "profiles_block_admin_uuid_insert" ON public.profiles;
--
-- -- 2. Drop scoped admin policies on profiles
-- DROP POLICY IF EXISTS "Admins can view all profiles" ON public.profiles;
-- DROP POLICY IF EXISTS "Admins can update customer profiles" ON public.profiles;
-- DROP POLICY IF EXISTS "Admins can delete customer profiles" ON public.profiles;
--
-- -- 3. Drop helper function
-- DROP FUNCTION IF EXISTS public.is_administrator_uuid(UUID);
--
-- -- 4. Restore original permissive profile insert policy
-- DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
-- CREATE POLICY "Users can insert own profile" ON public.profiles
--     FOR INSERT WITH CHECK (auth.uid() = id);
--
-- -- 5. Restore original "Admins have full access" policy on profiles
-- DROP POLICY IF EXISTS "Admins have full access" ON public.profiles;
-- CREATE POLICY "Admins have full access" ON public.profiles
--     FOR ALL USING (is_admin()) WITH CHECK (is_admin());
--
-- -- 6. Strict dynamic restoration from protected snapshot
-- DO $$
-- DECLARE
--   _orphaned INT;
--   _meta_status TEXT;
--   _expected_admin_profiles INT := 0;
--   _expected_admin_carts INT := 0;
--   _expected_admin_cart_items INT := 0;
--   _snapshot_profiles_count INT := 0;
--   _restored_count INT := 0;
--   _profile_conflicts INT := 0;
--   _cart_conflicts INT := 0;
--   _cart_item_conflicts INT := 0;
--   _con_deltype CHAR(1);
--   _con_validated BOOLEAN;
-- BEGIN
--   -- 6a. Validate snapshot existence and metadata integrity (NO SILENT HARDCODED FALLBACKS)
--   IF NOT EXISTS (
--     SELECT 1 FROM information_schema.tables
--     WHERE table_schema = '_migration_backup' AND table_name = 'snapshot_metadata'
--   ) THEN
--     RAISE EXCEPTION 'Rollback aborted: snapshot metadata table "_migration_backup.snapshot_metadata" does not exist. Manual recovery required.';
--   END IF;
--
--   IF NOT EXISTS (
--     SELECT 1 FROM information_schema.tables
--     WHERE table_schema = '_migration_backup' AND table_name = 'profiles_snapshot_20261117_000002'
--   ) THEN
--     RAISE EXCEPTION 'Rollback aborted: profile snapshot table "_migration_backup.profiles_snapshot_20261117_000002" does not exist. Manual recovery required.';
--   END IF;
--
--   IF NOT EXISTS (
--     SELECT 1 FROM information_schema.tables
--     WHERE table_schema = '_migration_backup' AND table_name = 'carts_snapshot_20261117_000002'
--   ) THEN
--     RAISE EXCEPTION 'Rollback aborted: cart snapshot table "_migration_backup.carts_snapshot_20261117_000002" does not exist. Manual recovery required.';
--   END IF;
--
--   IF NOT EXISTS (
--     SELECT 1 FROM information_schema.tables
--     WHERE table_schema = '_migration_backup' AND table_name = 'cart_items_snapshot_20261117_000002'
--   ) THEN
--     RAISE EXCEPTION 'Rollback aborted: cart_items snapshot table "_migration_backup.cart_items_snapshot_20261117_000002" does not exist. Manual recovery required.';
--   END IF;
--
--   -- Read metadata
--   SELECT integrity_status, admin_profiles, admin_carts, admin_cart_items
--   INTO _meta_status, _expected_admin_profiles, _expected_admin_carts, _expected_admin_cart_items
--   FROM _migration_backup.snapshot_metadata
--   WHERE snapshot_id = 'snapshot_20261117_000002';
--
--   IF _meta_status IS NULL OR _meta_status <> 'VERIFIED' THEN
--     RAISE EXCEPTION 'Rollback aborted: snapshot metadata indicates unverified or corrupted status "%"', _meta_status;
--   END IF;
--
--   -- Verify snapshot row counts match metadata
--   SELECT count(*) INTO _snapshot_profiles_count
--   FROM _migration_backup.profiles_snapshot_20261117_000002
--   WHERE id IN (SELECT id FROM public.administrators);
--
--   IF _snapshot_profiles_count <> _expected_admin_profiles THEN
--     RAISE EXCEPTION 'Rollback aborted: snapshot profile count (%) does not match metadata count (%)', _snapshot_profiles_count, _expected_admin_profiles;
--   END IF;
--
--   -- 6b. Compare EVERY restorable profile column using NULL-safe IS DISTINCT FROM
--   SELECT count(*) INTO _profile_conflicts
--   FROM public.profiles p
--   JOIN _migration_backup.profiles_snapshot_20261117_000002 s ON s.id = p.id
--   WHERE p.first_name    IS DISTINCT FROM s.first_name
--      OR p.last_name     IS DISTINCT FROM s.last_name
--      OR p.phone         IS DISTINCT FROM s.phone
--      OR p.avatar        IS DISTINCT FROM s.avatar
--      OR p.role::text    IS DISTINCT FROM s.role::text
--      OR p.status        IS DISTINCT FROM s.status
--      OR p.created_at    IS DISTINCT FROM s.created_at
--      OR p.updated_at    IS DISTINCT FROM s.updated_at
--      OR p.last_login_at IS DISTINCT FROM s.last_login_at;
--
--   IF _profile_conflicts > 0 THEN
--     RAISE EXCEPTION 'Rollback blocked: % conflicting profile record(s) detected with modified columns. Aborting to prevent overwriting newer data.', _profile_conflicts;
--   END IF;
--
--   -- 6c. Detect conflicting existing cart IDs
--   SELECT count(*) INTO _cart_conflicts
--   FROM public.carts c
--   JOIN _migration_backup.carts_snapshot_20261117_000002 s ON s.id = c.id
--   WHERE c.user_id    IS DISTINCT FROM s.user_id
--      OR c.device_id  IS DISTINCT FROM s.device_id
--      OR c.created_at IS DISTINCT FROM s.created_at
--      OR c.updated_at IS DISTINCT FROM s.updated_at;
--
--   IF _cart_conflicts > 0 THEN
--     RAISE EXCEPTION 'Rollback blocked: % conflicting cart record(s) with different data detected. Aborting.', _cart_conflicts;
--   END IF;
--
--   -- 6d. Detect conflicting existing cart-item IDs
--   SELECT count(*) INTO _cart_item_conflicts
--   FROM public.cart_items ci
--   JOIN _migration_backup.cart_items_snapshot_20261117_000002 s ON s.id = ci.id
--   WHERE ci.cart_id        IS DISTINCT FROM s.cart_id
--      OR ci.product_id     IS DISTINCT FROM s.product_id
--      OR ci.variant_id     IS DISTINCT FROM s.variant_id
--      OR ci.quantity       IS DISTINCT FROM s.quantity
--      OR ci.selected_size  IS DISTINCT FROM s.selected_size
--      OR ci.selected_color IS DISTINCT FROM s.selected_color
--      OR ci.created_at     IS DISTINCT FROM s.created_at
--      OR ci.updated_at     IS DISTINCT FROM s.updated_at;
--
--   IF _cart_item_conflicts > 0 THEN
--     RAISE EXCEPTION 'Rollback blocked: % conflicting cart-item record(s) with different data detected. Aborting.', _cart_item_conflicts;
--   END IF;
--
--   -- 6e. Safe non-overwriting restoration of missing admin profiles
--   INSERT INTO public.profiles (id, first_name, last_name, phone, avatar, role, created_at, updated_at, status, last_login_at)
--   SELECT s.id, s.first_name, s.last_name, s.phone, s.avatar, s.role, s.created_at, s.updated_at, s.status, s.last_login_at
--   FROM _migration_backup.profiles_snapshot_20261117_000002 s
--   WHERE s.id IN (SELECT id FROM public.administrators)
--     AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = s.id);
--
--   -- 6f. Restore administrator carts and cart_items (non-overwriting)
--   INSERT INTO public.carts (id, user_id, device_id, created_at, updated_at)
--   SELECT s.id, s.user_id, s.device_id, s.created_at, s.updated_at
--   FROM _migration_backup.carts_snapshot_20261117_000002 s
--   WHERE NOT EXISTS (SELECT 1 FROM public.carts c WHERE c.id = s.id);
--
--   INSERT INTO public.cart_items (id, cart_id, product_id, variant_id, quantity, selected_size, selected_color, created_at, updated_at)
--   SELECT s.id, s.cart_id, s.product_id, s.variant_id, s.quantity, s.selected_size, s.selected_color, s.created_at, s.updated_at
--   FROM _migration_backup.cart_items_snapshot_20261117_000002 s
--   WHERE NOT EXISTS (SELECT 1 FROM public.cart_items ci WHERE ci.id = s.id);
--
--   -- 6g. Check for orphaned references before recreating FKs to profiles(id)
--   SELECT count(*) INTO _orphaned FROM public.user_devices d LEFT JOIN public.profiles p ON p.id = d.user_id WHERE d.user_id IS NOT NULL AND p.id IS NULL;
--   IF _orphaned > 0 THEN RAISE EXCEPTION 'Rollback blocked: found % orphaned rows in user_devices', _orphaned; END IF;
--
--   SELECT count(*) INTO _orphaned FROM public.order_status_history h LEFT JOIN public.profiles p ON p.id = h.changed_by WHERE h.changed_by IS NOT NULL AND p.id IS NULL;
--   IF _orphaned > 0 THEN RAISE EXCEPTION 'Rollback blocked: found % orphaned rows in order_status_history', _orphaned; END IF;
--
--   SELECT count(*) INTO _orphaned FROM public.audit_logs a LEFT JOIN public.profiles p ON p.id = a.actor_id WHERE a.actor_id IS NOT NULL AND p.id IS NULL;
--   IF _orphaned > 0 THEN RAISE EXCEPTION 'Rollback blocked: found % orphaned rows in audit_logs', _orphaned; END IF;
--
--   SELECT count(*) INTO _orphaned FROM public.support_tickets s LEFT JOIN public.profiles p ON p.id = s.assigned_to WHERE s.assigned_to IS NOT NULL AND p.id IS NULL;
--   IF _orphaned > 0 THEN RAISE EXCEPTION 'Rollback blocked: found % orphaned rows in support_tickets', _orphaned; END IF;
--
--   SELECT count(*) INTO _orphaned FROM public.ticket_messages m LEFT JOIN public.profiles p ON p.id = m.sender_id WHERE m.sender_id IS NOT NULL AND p.id IS NULL;
--   IF _orphaned > 0 THEN RAISE EXCEPTION 'Rollback blocked: found % orphaned rows in ticket_messages', _orphaned; END IF;
--
--   -- 6h. Revert FK constraints back to profiles(id)
--   ALTER TABLE public.user_devices DROP CONSTRAINT IF EXISTS user_devices_user_id_fkey;
--   ALTER TABLE public.user_devices ADD CONSTRAINT user_devices_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
--
--   ALTER TABLE public.order_status_history DROP CONSTRAINT IF EXISTS order_status_history_changed_by_fkey;
--   ALTER TABLE public.order_status_history ADD CONSTRAINT order_status_history_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES public.profiles(id) ON DELETE SET NULL;
--
--   ALTER TABLE public.audit_logs DROP CONSTRAINT IF EXISTS audit_logs_actor_id_fkey;
--   ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.profiles(id) ON DELETE SET NULL;
--
--   ALTER TABLE public.support_tickets DROP CONSTRAINT IF EXISTS support_tickets_assigned_to_fkey;
--   ALTER TABLE public.support_tickets ADD CONSTRAINT support_tickets_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES public.profiles(id) ON DELETE SET NULL;
--
--   ALTER TABLE public.ticket_messages DROP CONSTRAINT IF EXISTS ticket_messages_sender_id_fkey;
--   ALTER TABLE public.ticket_messages ADD CONSTRAINT ticket_messages_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES public.profiles(id) ON DELETE SET NULL;
--
--   -- 6i. Verify all 5 restored FK constraints, their ON DELETE behavior and validation
--   SELECT confdeltype, convalidated INTO _con_deltype, _con_validated
--   FROM pg_constraint WHERE conname = 'user_devices_user_id_fkey' AND conrelid = 'public.user_devices'::regclass;
--   IF _con_deltype <> 'c' OR NOT _con_validated THEN
--     RAISE EXCEPTION 'Rollback verification error on user_devices_user_id_fkey: expected CASCADE and validated';
--   END IF;
--
--   SELECT confdeltype, convalidated INTO _con_deltype, _con_validated
--   FROM pg_constraint WHERE conname = 'order_status_history_changed_by_fkey' AND conrelid = 'public.order_status_history'::regclass;
--   IF _con_deltype <> 'n' OR NOT _con_validated THEN
--     RAISE EXCEPTION 'Rollback verification error on order_status_history_changed_by_fkey: expected SET NULL and validated';
--   END IF;
--
--   SELECT confdeltype, convalidated INTO _con_deltype, _con_validated
--   FROM pg_constraint WHERE conname = 'audit_logs_actor_id_fkey' AND conrelid = 'public.audit_logs'::regclass;
--   IF _con_deltype <> 'n' OR NOT _con_validated THEN
--     RAISE EXCEPTION 'Rollback verification error on audit_logs_actor_id_fkey: expected SET NULL and validated';
--   END IF;
--
--   SELECT confdeltype, convalidated INTO _con_deltype, _con_validated
--   FROM pg_constraint WHERE conname = 'support_tickets_assigned_to_fkey' AND conrelid = 'public.support_tickets'::regclass;
--   IF _con_deltype <> 'n' OR NOT _con_validated THEN
--     RAISE EXCEPTION 'Rollback verification error on support_tickets_assigned_to_fkey: expected SET NULL and validated';
--   END IF;
--
--   SELECT confdeltype, convalidated INTO _con_deltype, _con_validated
--   FROM pg_constraint WHERE conname = 'ticket_messages_sender_id_fkey' AND conrelid = 'public.ticket_messages'::regclass;
--   IF _con_deltype <> 'n' OR NOT _con_validated THEN
--     RAISE EXCEPTION 'Rollback verification error on ticket_messages_sender_id_fkey: expected SET NULL and validated';
--   END IF;
--
--   -- 6j. Verify restored profile row count
--   SELECT count(*) INTO _restored_count FROM public.profiles WHERE id IN (SELECT id FROM public.administrators);
--   IF _restored_count <> _expected_admin_profiles THEN
--     RAISE EXCEPTION 'Rollback verification error: expected % restored admin profiles, found %', _expected_admin_profiles, _restored_count;
--   END IF;
--
--   -- 6k. Verify that all 6 customer-owned foreign keys remain intact referencing public.profiles(id)
--   IF NOT EXISTS (
--     SELECT 1 FROM pg_constraint c
--     JOIN pg_class t ON c.conrelid = t.oid
--     JOIN pg_class rt ON c.confrelid = rt.oid
--     WHERE t.relname = 'support_tickets' AND rt.relname = 'profiles' AND c.contype = 'f'
--   ) THEN
--     RAISE EXCEPTION 'Rollback verification error: customer FK support_tickets -> profiles is missing';
--   END IF;
--
--   IF NOT EXISTS (
--     SELECT 1 FROM pg_constraint c
--     JOIN pg_class t ON c.conrelid = t.oid
--     JOIN pg_class rt ON c.confrelid = rt.oid
--     WHERE t.relname = 'orders' AND rt.relname = 'profiles' AND c.contype = 'f'
--   ) THEN
--     RAISE EXCEPTION 'Rollback verification error: customer FK orders -> profiles is missing';
--   END IF;
--
--   IF NOT EXISTS (
--     SELECT 1 FROM pg_constraint c
--     JOIN pg_class t ON c.conrelid = t.oid
--     JOIN pg_class rt ON c.confrelid = rt.oid
--     WHERE t.relname = 'addresses' AND rt.relname = 'profiles' AND c.contype = 'f'
--   ) THEN
--     RAISE EXCEPTION 'Rollback verification error: customer FK addresses -> profiles is missing';
--   END IF;
--
--   IF NOT EXISTS (
--     SELECT 1 FROM pg_constraint c
--     JOIN pg_class t ON c.conrelid = t.oid
--     JOIN pg_class rt ON c.confrelid = rt.oid
--     WHERE t.relname = 'reviews' AND rt.relname = 'profiles' AND c.contype = 'f'
--   ) THEN
--     RAISE EXCEPTION 'Rollback verification error: customer FK reviews -> profiles is missing';
--   END IF;
--
--   IF NOT EXISTS (
--     SELECT 1 FROM pg_constraint c
--     JOIN pg_class t ON c.conrelid = t.oid
--     JOIN pg_class rt ON c.confrelid = rt.oid
--     WHERE t.relname = 'wishlists' AND rt.relname = 'profiles' AND c.contype = 'f'
--   ) THEN
--     RAISE EXCEPTION 'Rollback verification error: customer FK wishlists -> profiles is missing';
--   END IF;
--
--   IF NOT EXISTS (
--     SELECT 1 FROM pg_constraint c
--     JOIN pg_class t ON c.conrelid = t.oid
--     JOIN pg_class rt ON c.confrelid = rt.oid
--     WHERE t.relname = 'carts' AND rt.relname = 'profiles' AND c.contype = 'f'
--   ) THEN
--     RAISE EXCEPTION 'Rollback verification error: customer FK carts -> profiles is missing';
--   END IF;
-- END $$;
--
-- COMMIT;
-- =============================================================================
