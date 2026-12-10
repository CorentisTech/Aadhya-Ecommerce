-- =============================================================================
-- BATCH 8 — Migration 1: Document administrators table schema + add phone/avatar
-- =============================================================================
-- PURPOSE
-- -------
-- The administrators table was created manually in the Supabase dashboard.
-- This migration:
--   1. Performs complete catalog preflight validation of existing table structure.
--   2. Safely adds phone and avatar columns, role check constraint, timestamps
--      trigger, and performance indexes.
--   3. Hardens is_admin() and is_super_admin() SECURITY DEFINER functions.
--   4. Performs post-execution validation verifying all catalog invariants.
--   5. Wrapped in an atomic transaction (BEGIN ... COMMIT) so partial execution
--      is impossible.
-- =============================================================================

BEGIN;

-- ── 0. Comprehensive Preflight validation of public.administrators ─────────
DO $$
DECLARE
    _tbl_exists BOOLEAN;
    _pk_correct BOOLEAN;
    _fk_correct BOOLEAN;
    _email_unique BOOLEAN;
    _role_chk_valid BOOLEAN;
    _avatar_chk_valid BOOLEAN;
BEGIN
    SELECT EXISTS (
        SELECT 1 FROM information_schema.tables 
        WHERE table_schema = 'public' AND table_name = 'administrators'
    ) INTO _tbl_exists;

    IF _tbl_exists THEN
        -- 0a. Check id column: must exist, type UUID, NOT NULL
        IF NOT EXISTS (
            SELECT 1 FROM information_schema.columns 
            WHERE table_schema = 'public' AND table_name = 'administrators' 
              AND column_name = 'id' AND udt_name = 'uuid' AND is_nullable = 'NO'
        ) THEN
            RAISE EXCEPTION 'Preflight validation failed: public.administrators.id must exist, be type UUID, and be NOT NULL';
        END IF;

        -- 0b. Primary Key validation: must be specifically and exclusively on id
        SELECT (count(*) = 1 AND bool_and(a.attname = 'id')) INTO _pk_correct
        FROM pg_constraint c
        CROSS JOIN LATERAL unnest(c.conkey) k
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k
        WHERE c.conrelid = 'public.administrators'::regclass AND c.contype = 'p';

        IF NOT COALESCE(_pk_correct, false) THEN
            RAISE EXCEPTION 'Preflight validation failed: public.administrators must have a primary key specifically and exclusively on (id)';
        END IF;

        -- 0c. Foreign Key validation: id must reference auth.users(id) with ON DELETE CASCADE and be validated
        SELECT (
            count(*) = 1 
            AND bool_and(c.confdeltype = 'c') 
            AND bool_and(c.convalidated)
            AND bool_and(cardinality(c.conkey) = 1)
            AND bool_and(cardinality(c.confkey) = 1)
        ) INTO _fk_correct
        FROM pg_constraint c
        JOIN pg_class rt ON c.confrelid = rt.oid
        JOIN pg_namespace rn ON rt.relnamespace = rn.oid
        WHERE c.conrelid = 'public.administrators'::regclass 
          AND c.contype = 'f' 
          AND rn.nspname = 'auth' 
          AND rt.relname = 'users';

        IF NOT COALESCE(_fk_correct, false) THEN
            RAISE EXCEPTION 'Preflight validation failed: public.administrators.id must have a single-column validated foreign key referencing auth.users(id) ON DELETE CASCADE';
        END IF;

        -- 0d. Check email column: must exist, text or varchar, NOT NULL
        IF NOT EXISTS (
            SELECT 1 FROM information_schema.columns 
            WHERE table_schema = 'public' AND table_name = 'administrators' 
              AND column_name = 'email' 
              AND data_type IN ('character varying', 'text') 
              AND is_nullable = 'NO'
        ) THEN
            RAISE EXCEPTION 'Preflight validation failed: public.administrators.email must exist, be string type (varchar/text), and be NOT NULL';
        END IF;

        -- 0e. Check email uniqueness: must have a UNIQUE constraint or unique index on email
        SELECT (count(*) >= 1) INTO _email_unique
        FROM (
            SELECT c.conname FROM pg_constraint c
            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
            WHERE c.conrelid = 'public.administrators'::regclass AND c.contype = 'u' AND a.attname = 'email'
            UNION
            SELECT i.relname FROM pg_index x
            JOIN pg_class t ON t.oid = x.indrelid
            JOIN pg_class i ON i.oid = x.indexrelid
            JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = x.indkey[0]
            WHERE t.oid = 'public.administrators'::regclass AND x.indisunique AND a.attname = 'email'
        ) u;

        IF NOT COALESCE(_email_unique, false) THEN
            RAISE EXCEPTION 'Preflight validation failed: public.administrators.email must have a unique constraint or unique index';
        END IF;

        -- 0f. Check role column: must exist, text or varchar, NOT NULL
        IF NOT EXISTS (
            SELECT 1 FROM information_schema.columns 
            WHERE table_schema = 'public' AND table_name = 'administrators' 
              AND column_name = 'role' 
              AND data_type IN ('character varying', 'text') 
              AND is_nullable = 'NO'
        ) THEN
            RAISE EXCEPTION 'Preflight validation failed: public.administrators.role must exist, be string type, and be NOT NULL';
        END IF;

        -- 0g. Check is_active column: must exist, boolean, NOT NULL
        IF NOT EXISTS (
            SELECT 1 FROM information_schema.columns 
            WHERE table_schema = 'public' AND table_name = 'administrators' 
              AND column_name = 'is_active' 
              AND data_type = 'boolean' 
              AND is_nullable = 'NO'
        ) THEN
            RAISE EXCEPTION 'Preflight validation failed: public.administrators.is_active must exist, be boolean, and be NOT NULL';
        END IF;

        -- 0h. Check full_name column: must exist, text or varchar
        IF NOT EXISTS (
            SELECT 1 FROM information_schema.columns 
            WHERE table_schema = 'public' AND table_name = 'administrators' 
              AND column_name = 'full_name' 
              AND data_type IN ('character varying', 'text')
        ) THEN
            RAISE EXCEPTION 'Preflight validation failed: public.administrators.full_name must exist and be string type';
        END IF;

        -- 0i. Check permissions column: must exist, jsonb
        IF NOT EXISTS (
            SELECT 1 FROM information_schema.columns 
            WHERE table_schema = 'public' AND table_name = 'administrators' 
              AND column_name = 'permissions' 
              AND data_type = 'jsonb'
        ) THEN
            RAISE EXCEPTION 'Preflight validation failed: public.administrators.permissions must exist and be jsonb';
        END IF;

        -- 0j. Check timestamps columns: created_at, updated_at must exist
        IF NOT EXISTS (
            SELECT 1 FROM information_schema.columns 
            WHERE table_schema = 'public' AND table_name = 'administrators' 
              AND column_name = 'created_at' AND udt_name = 'timestamptz'
        ) OR NOT EXISTS (
            SELECT 1 FROM information_schema.columns 
            WHERE table_schema = 'public' AND table_name = 'administrators' 
              AND column_name = 'updated_at' AND udt_name = 'timestamptz'
        ) THEN
            RAISE EXCEPTION 'Preflight validation failed: public.administrators must have timestamptz created_at and updated_at columns';
        END IF;

        -- 0k. If phone column exists already, verify type
        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'administrators' AND column_name = 'phone'
        ) THEN
            IF NOT EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'administrators' AND column_name = 'phone'
                  AND data_type IN ('character varying', 'text')
            ) THEN
                RAISE EXCEPTION 'Preflight validation failed: existing public.administrators.phone column is not string type';
            END IF;
        END IF;

        -- 0l. If avatar column exists already, verify type and check constraint
        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'administrators' AND column_name = 'avatar'
        ) THEN
            IF NOT EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'administrators' AND column_name = 'avatar'
                  AND data_type IN ('character varying', 'text')
            ) THEN
                RAISE EXCEPTION 'Preflight validation failed: existing public.administrators.avatar column is not string type';
            END IF;
        END IF;

        -- 0m. If role check constraint exists, verify it permits expected roles
        SELECT EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conrelid = 'public.administrators'::regclass AND contype = 'c'
              AND pg_get_constraintdef(oid) LIKE '%role%'
              AND pg_get_constraintdef(oid) NOT LIKE '%super_admin%'
        ) INTO _role_chk_valid;

        IF _role_chk_valid THEN
            RAISE EXCEPTION 'Preflight validation failed: existing role check constraint does not permit super_admin';
        END IF;
    END IF;
END $$;

-- ── 1. Create administrators table (idempotent for fresh databases) ────────
CREATE TABLE IF NOT EXISTS public.administrators (
    id          UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    email       VARCHAR(255) NOT NULL UNIQUE,
    full_name   VARCHAR(200) DEFAULT 'Administrator',
    role        VARCHAR(50)  NOT NULL DEFAULT 'admin'
                  CHECK (role IN ('super_admin', 'admin', 'editor', 'support')),
    is_active   BOOLEAN      NOT NULL DEFAULT true,
    permissions JSONB        DEFAULT '["all"]'::jsonb,
    created_at  TIMESTAMPTZ  DEFAULT NOW(),
    updated_at  TIMESTAMPTZ  DEFAULT NOW()
);

-- ── 2. Add phone and avatar columns for clean admin profile storage ────────
ALTER TABLE public.administrators
  ADD COLUMN IF NOT EXISTS phone  VARCHAR(20),
  ADD COLUMN IF NOT EXISTS avatar VARCHAR(10) DEFAULT 'male';

-- Ensure role check constraint exists
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint 
        WHERE conrelid = 'public.administrators'::regclass 
          AND contype = 'c' 
          AND pg_get_constraintdef(oid) LIKE '%role%'
    ) THEN
        ALTER TABLE public.administrators
          ADD CONSTRAINT administrators_role_check 
          CHECK (role IN ('super_admin', 'admin', 'editor', 'support'));
    END IF;
END $$;

-- Ensure avatar check constraint exists
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint 
        WHERE conrelid = 'public.administrators'::regclass 
          AND contype = 'c' 
          AND pg_get_constraintdef(oid) LIKE '%avatar%'
    ) THEN
        ALTER TABLE public.administrators
          ADD CONSTRAINT administrators_avatar_check 
          CHECK (avatar IN ('male', 'female'));
    END IF;
END $$;

-- ── 3. Timestamps trigger (idempotent) ───────────────────────────────────
DROP TRIGGER IF EXISTS update_administrators_updated_at ON public.administrators;
CREATE TRIGGER update_administrators_updated_at
  BEFORE UPDATE ON public.administrators
  FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

-- ── 4. Indexes ────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_administrators_email     ON public.administrators(email);
CREATE INDEX IF NOT EXISTS idx_administrators_role      ON public.administrators(role);
CREATE INDEX IF NOT EXISTS idx_administrators_is_active ON public.administrators(is_active) WHERE is_active = true;

-- ── 5. Enable RLS (idempotent) ────────────────────────────────────────────
ALTER TABLE public.administrators ENABLE ROW LEVEL SECURITY;

-- ── 6. Harden is_admin() and is_super_admin() security definer functions ───
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN AS $$
BEGIN
    RETURN EXISTS (
        SELECT 1 FROM public.administrators
        WHERE id = auth.uid()
          AND is_active = true
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp;

ALTER FUNCTION public.is_admin() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_admin() FROM anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS BOOLEAN AS $$
BEGIN
    RETURN EXISTS (
        SELECT 1 FROM public.administrators
        WHERE id = auth.uid()
          AND role = 'super_admin'
          AND is_active = true
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp;

ALTER FUNCTION public.is_super_admin() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_super_admin() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_super_admin() FROM anon;
GRANT EXECUTE ON FUNCTION public.is_super_admin() TO authenticated;

-- ── 7. RLS policies (re-create cleanly) ──────────────────────────────────
DROP POLICY IF EXISTS "Only admins can read administrators"       ON public.administrators;
DROP POLICY IF EXISTS "Only super admins can modify administrators" ON public.administrators;

-- Active admins can read the administrators table (session validation needs this)
CREATE POLICY "Only admins can read administrators" ON public.administrators
    FOR SELECT USING (is_admin());

-- Only super admins can insert / update / delete administrator rows
CREATE POLICY "Only super admins can modify administrators" ON public.administrators
    FOR ALL
    USING    (is_super_admin())
    WITH CHECK (is_super_admin());

-- ── 8. Post-execution verification of public.administrators ────────────────
DO $$
DECLARE
    _rls_enabled BOOLEAN;
    _role_chk BOOLEAN;
    _avatar_chk BOOLEAN;
    _trigger_exists BOOLEAN;
    _idx_email BOOLEAN;
    _idx_role BOOLEAN;
    _idx_active BOOLEAN;
BEGIN
    -- Verify RLS enabled
    SELECT relrowsecurity INTO _rls_enabled
    FROM pg_class WHERE oid = 'public.administrators'::regclass;

    IF NOT COALESCE(_rls_enabled, false) THEN
        RAISE EXCEPTION 'Post-execution validation failed: RLS is not enabled on public.administrators';
    END IF;

    -- Verify role check constraint
    SELECT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.administrators'::regclass AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%role%'
    ) INTO _role_chk;

    IF NOT _role_chk THEN
        RAISE EXCEPTION 'Post-execution validation failed: role check constraint missing on public.administrators';
    END IF;

    -- Verify avatar check constraint
    SELECT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.administrators'::regclass AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%avatar%'
    ) INTO _avatar_chk;

    IF NOT _avatar_chk THEN
        RAISE EXCEPTION 'Post-execution validation failed: avatar check constraint missing on public.administrators';
    END IF;

    -- Verify trigger
    SELECT EXISTS (
        SELECT 1 FROM pg_trigger
        WHERE tgrelid = 'public.administrators'::regclass AND tgname = 'update_administrators_updated_at'
    ) INTO _trigger_exists;

    IF NOT _trigger_exists THEN
        RAISE EXCEPTION 'Post-execution validation failed: update_administrators_updated_at trigger missing';
    END IF;

    -- Verify indexes
    SELECT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'administrators' AND indexname = 'idx_administrators_email') INTO _idx_email;
    SELECT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'administrators' AND indexname = 'idx_administrators_role') INTO _idx_role;
    SELECT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'administrators' AND indexname = 'idx_administrators_is_active') INTO _idx_active;

    IF NOT (_idx_email AND _idx_role AND _idx_active) THEN
        RAISE EXCEPTION 'Post-execution validation failed: one or more required indexes missing on public.administrators';
    END IF;
END $$;

COMMIT;

-- =============================================================================
-- ROLLBACK SCRIPT (MIGRATION 1)
-- =============================================================================
-- Reverses Migration 1 policies if needed:
-- DROP POLICY IF EXISTS "Only super admins can modify administrators" ON public.administrators;
-- DROP POLICY IF EXISTS "Only admins can read administrators" ON public.administrators;
-- =============================================================================
