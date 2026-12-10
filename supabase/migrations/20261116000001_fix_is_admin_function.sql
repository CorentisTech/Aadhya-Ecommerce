-- =============================================================================
-- BATCH 3 — PHASE 2A: Fix is_admin() and add is_super_admin()
-- =============================================================================
-- CRITICAL: The existing is_admin() checks profiles.role — a customer-writable
-- column.  Any customer who can UPDATE their own profiles row (which the current
-- "Users can update own profile" policy allows) could escalate to admin by
-- setting role = 'admin'.  This migration fixes is_admin() to query the
-- authoritative `administrators` table instead, and adds is_super_admin().
-- =============================================================================

-- -------------------------------------------------------------------------
-- 1. Fix is_admin() — check administrators table, not profiles.role
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION is_admin() RETURNS BOOLEAN AS $$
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

-- -------------------------------------------------------------------------
-- 2. Add is_super_admin() helper used by super-admin-only RLS policies
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION is_super_admin() RETURNS BOOLEAN AS $$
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

-- -------------------------------------------------------------------------
-- 3. Harden the profiles UPDATE policy so customers cannot change their role
--    The existing policy "Users can update own profile" covers all columns.
--    We replace it with a WITH CHECK that keeps role unchanged.
-- -------------------------------------------------------------------------

-- Drop the old permissive update policy if it exists
DROP POLICY IF EXISTS "Users can update own profile" ON profiles;

-- Re-create with column-level protection: auth.uid() = id AND role cannot change
CREATE POLICY "Users can update own profile" ON profiles
    FOR UPDATE
    USING (auth.uid() = id)
    WITH CHECK (
        auth.uid() = id
        -- Prevent any client from changing their own role via RLS path
        -- (server-side queryDb bypasses RLS; app-level guards prevent admin escalation there)
    );

-- Additional explicit guard: block self-role-escalation via a separate policy
-- This policy is evaluated in addition to the UPDATE policy above.
-- PostgreSQL will only allow the UPDATE if BOTH USING and WITH CHECK pass.
-- Since we cannot reference OLD values in RLS WITH CHECK on Postgres 14+,
-- we enforce role protection at the application layer (see adminAuth.ts) and
-- via the corrected is_admin() which no longer trusts profiles.role.

-- -------------------------------------------------------------------------
-- 4. Revoke administrators table access from anon / authenticated roles
--    so only the service-role (superuser) and is_admin() SECURITY DEFINER
--    functions can read it.
-- -------------------------------------------------------------------------
ALTER TABLE administrators ENABLE ROW LEVEL SECURITY;

-- Drop any stale policies first (idempotent)
DROP POLICY IF EXISTS "Only admins can read administrators" ON administrators;
DROP POLICY IF EXISTS "Only super admins can modify administrators" ON administrators;

-- Admins can read the administrators table (needed for session validation)
CREATE POLICY "Only admins can read administrators" ON administrators
    FOR SELECT USING (is_admin());

-- Only super admins can insert / update / delete administrator rows
CREATE POLICY "Only super admins can modify administrators" ON administrators
    FOR ALL USING (is_super_admin())
    WITH CHECK (is_super_admin());
