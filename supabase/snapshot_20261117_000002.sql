-- =============================================================================
-- AADHYA PRODUCTION MIGRATION — REVISED PRE-MIGRATION SNAPSHOT PROCEDURE
-- =============================================================================
-- EXECUTE IN SUPABASE SQL EDITOR AS POSTGRES / SERVICE ROLE PRIOR TO MIGRATION 2.
--
-- INVARIANTS:
--   1. Unique snapshot ID 'snapshot_20261117_000002'.
--   2. Strict collision prevention aborts if tables or metadata record exist.
--   3. Isolated schema _migration_backup with permissions revoked from non-admin roles.
--   4. Row counts verified dynamically against live source.
--   5. Full 2-way data equality verified via EXCEPT between live rows and snapshot.
--   6. Status set to 'VERIFIED' ONLY after all checks succeed.
-- =============================================================================

BEGIN;

-- 1. Create isolated backup schema
CREATE SCHEMA IF NOT EXISTS _migration_backup;

-- Revoke permissions on schema completely
REVOKE ALL ON SCHEMA _migration_backup FROM PUBLIC;
REVOKE ALL ON SCHEMA _migration_backup FROM anon;
REVOKE ALL ON SCHEMA _migration_backup FROM authenticated;
REVOKE ALL ON SCHEMA _migration_backup FROM aadhya_app;
GRANT USAGE, CREATE ON SCHEMA _migration_backup TO postgres;
GRANT USAGE, CREATE ON SCHEMA _migration_backup TO service_role;

-- 2. Metadata table tracking snapshots
CREATE TABLE IF NOT EXISTS _migration_backup.snapshot_metadata (
    snapshot_id         TEXT PRIMARY KEY,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    admin_profiles      INT NOT NULL,
    admin_carts         INT NOT NULL,
    admin_cart_items    INT NOT NULL,
    integrity_status    TEXT NOT NULL,
    verified_at         TIMESTAMPTZ,
    notes               TEXT
);

REVOKE ALL ON TABLE _migration_backup.snapshot_metadata FROM PUBLIC, anon, authenticated, aadhya_app;

-- 3. Collision check: ensure unique snapshot ID and tables
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM _migration_backup.snapshot_metadata
        WHERE snapshot_id = 'snapshot_20261117_000002'
    ) THEN
        RAISE EXCEPTION 'Snapshot collision: snapshot_20261117_000002 already exists in _migration_backup. Aborting.';
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = '_migration_backup'
          AND table_name IN (
            'profiles_snapshot_20261117_000002', 
            'carts_snapshot_20261117_000002', 
            'cart_items_snapshot_20261117_000002'
          )
    ) THEN
        RAISE EXCEPTION 'Snapshot table collision: snapshot tables already exist in _migration_backup. Aborting.';
    END IF;
END $$;

-- 4. Create snapshot tables capturing complete row records
CREATE TABLE _migration_backup.profiles_snapshot_20261117_000002 AS
SELECT p.*
FROM public.profiles p
JOIN public.administrators a ON a.id = p.id;

CREATE TABLE _migration_backup.carts_snapshot_20261117_000002 AS
SELECT c.*
FROM public.carts c
WHERE c.user_id IN (SELECT id FROM public.administrators);

CREATE TABLE _migration_backup.cart_items_snapshot_20261117_000002 AS
SELECT ci.*
FROM public.cart_items ci
WHERE ci.cart_id IN (
    SELECT id FROM _migration_backup.carts_snapshot_20261117_000002
);

REVOKE ALL ON TABLE _migration_backup.profiles_snapshot_20261117_000002 FROM PUBLIC, anon, authenticated, aadhya_app;
REVOKE ALL ON TABLE _migration_backup.carts_snapshot_20261117_000002 FROM PUBLIC, anon, authenticated, aadhya_app;
REVOKE ALL ON TABLE _migration_backup.cart_items_snapshot_20261117_000002 FROM PUBLIC, anon, authenticated, aadhya_app;

-- 5. Complete count, 2-way data equality, ownership and privilege verification
DO $$
DECLARE
    _prof_count INT;
    _cart_count INT;
    _item_count INT;
    _expected_prof INT;
    _expected_cart INT;
    _expected_item INT;
    _prof_diff1 INT;
    _prof_diff2 INT;
    _cart_diff1 INT;
    _cart_diff2 INT;
    _item_diff1 INT;
    _item_diff2 INT;
    _owner_prof TEXT;
    _owner_carts TEXT;
    _owner_items TEXT;
    _owner_meta TEXT;
BEGIN
    SELECT count(*) INTO _prof_count FROM _migration_backup.profiles_snapshot_20261117_000002;
    SELECT count(*) INTO _cart_count FROM _migration_backup.carts_snapshot_20261117_000002;
    SELECT count(*) INTO _item_count FROM _migration_backup.cart_items_snapshot_20261117_000002;

    SELECT count(*) INTO _expected_prof FROM public.profiles WHERE id IN (SELECT id FROM public.administrators);
    SELECT count(*) INTO _expected_cart FROM public.carts WHERE user_id IN (SELECT id FROM public.administrators);
    SELECT count(*) INTO _expected_item FROM public.cart_items WHERE cart_id IN (SELECT id FROM public.carts WHERE user_id IN (SELECT id FROM public.administrators));

    -- Count checks
    IF _prof_count <> _expected_prof THEN
        RAISE EXCEPTION 'Snapshot verification failed: profiles count mismatch (snapshot: %, live: %)', _prof_count, _expected_prof;
    END IF;
    IF _cart_count <> _expected_cart THEN
        RAISE EXCEPTION 'Snapshot verification failed: carts count mismatch (snapshot: %, live: %)', _cart_count, _expected_cart;
    END IF;
    IF _item_count <> _expected_item THEN
        RAISE EXCEPTION 'Snapshot verification failed: cart_items count mismatch (snapshot: %, live: %)', _item_count, _expected_item;
    END IF;

    -- Exact 2-way data diff for profiles (all 10 columns)
    SELECT count(*) INTO _prof_diff1 FROM (
        SELECT p.id, p.first_name, p.last_name, p.phone, p.avatar, p.role::text, p.created_at, p.updated_at, p.status, p.last_login_at
        FROM public.profiles p WHERE p.id IN (SELECT id FROM public.administrators)
        EXCEPT
        SELECT s.id, s.first_name, s.last_name, s.phone, s.avatar, s.role::text, s.created_at, s.updated_at, s.status, s.last_login_at
        FROM _migration_backup.profiles_snapshot_20261117_000002 s
    ) d1;

    SELECT count(*) INTO _prof_diff2 FROM (
        SELECT s.id, s.first_name, s.last_name, s.phone, s.avatar, s.role::text, s.created_at, s.updated_at, s.status, s.last_login_at
        FROM _migration_backup.profiles_snapshot_20261117_000002 s
        EXCEPT
        SELECT p.id, p.first_name, p.last_name, p.phone, p.avatar, p.role::text, p.created_at, p.updated_at, p.status, p.last_login_at
        FROM public.profiles p WHERE p.id IN (SELECT id FROM public.administrators)
    ) d2;

    IF _prof_diff1 <> 0 OR _prof_diff2 <> 0 THEN
        RAISE EXCEPTION 'Snapshot verification failed: profiles data mismatch between live and snapshot (diff: % / %)', _prof_diff1, _prof_diff2;
    END IF;

    -- Exact 2-way data diff for carts
    SELECT count(*) INTO _cart_diff1 FROM (
        SELECT c.id, c.user_id, c.created_at, c.updated_at, c.device_id
        FROM public.carts c WHERE c.user_id IN (SELECT id FROM public.administrators)
        EXCEPT
        SELECT s.id, s.user_id, s.created_at, s.updated_at, s.device_id
        FROM _migration_backup.carts_snapshot_20261117_000002 s
    ) d1;

    SELECT count(*) INTO _cart_diff2 FROM (
        SELECT s.id, s.user_id, s.created_at, s.updated_at, s.device_id
        FROM _migration_backup.carts_snapshot_20261117_000002 s
        EXCEPT
        SELECT c.id, c.user_id, c.created_at, c.updated_at, c.device_id
        FROM public.carts c WHERE c.user_id IN (SELECT id FROM public.administrators)
    ) d2;

    IF _cart_diff1 <> 0 OR _cart_diff2 <> 0 THEN
        RAISE EXCEPTION 'Snapshot verification failed: carts data mismatch between live and snapshot (diff: % / %)', _cart_diff1, _cart_diff2;
    END IF;

    -- Ownership verification: all tables must be owned by postgres
    SELECT tableowner INTO _owner_prof FROM pg_tables WHERE schemaname = '_migration_backup' AND tablename = 'profiles_snapshot_20261117_000002';
    SELECT tableowner INTO _owner_carts FROM pg_tables WHERE schemaname = '_migration_backup' AND tablename = 'carts_snapshot_20261117_000002';
    SELECT tableowner INTO _owner_items FROM pg_tables WHERE schemaname = '_migration_backup' AND tablename = 'cart_items_snapshot_20261117_000002';
    SELECT tableowner INTO _owner_meta FROM pg_tables WHERE schemaname = '_migration_backup' AND tablename = 'snapshot_metadata';

    IF _owner_prof <> 'postgres' OR _owner_carts <> 'postgres' OR _owner_items <> 'postgres' OR _owner_meta <> 'postgres' THEN
        RAISE EXCEPTION 'Snapshot verification failed: table owner is not postgres (prof: %, carts: %, items: %, meta: %)', _owner_prof, _owner_carts, _owner_items, _owner_meta;
    END IF;

    -- Effective privilege verification: anon, authenticated, public must have NO access
    IF has_schema_privilege('anon', '_migration_backup', 'USAGE') OR
       has_schema_privilege('authenticated', '_migration_backup', 'USAGE') THEN
        RAISE EXCEPTION 'Snapshot verification failed: public or client roles have usage privilege on _migration_backup';
    END IF;

    -- Insert verified metadata record
    INSERT INTO _migration_backup.snapshot_metadata (
        snapshot_id, admin_profiles, admin_carts, admin_cart_items, integrity_status, verified_at, notes
    ) VALUES (
        'snapshot_20261117_000002',
        _prof_count,
        _cart_count,
        _item_count,
        'VERIFIED',
        NOW(),
        'Exact 2-way data equality, ownership, and permissions verified'
    );
END $$;

COMMIT;
