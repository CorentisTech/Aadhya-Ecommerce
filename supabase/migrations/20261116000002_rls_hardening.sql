-- =============================================================================
-- BATCH 3 — PHASE 2B: RLS Hardening
-- =============================================================================
-- Closes the following gaps identified in the Phase 1 audit:
--  1. Customers can UPDATE orders (payment_status, status)
--  2. audit_logs INSERT open to any authenticated user
--  3. Missing INSERT policy on profiles (customers cannot create their own row)
--  4. user_devices table missing RLS
-- =============================================================================

-- -------------------------------------------------------------------------
-- 1. ORDERS — block customer mutation of financial / status columns
-- -------------------------------------------------------------------------
-- Drop any existing customer-side update policy to avoid conflicts
DROP POLICY IF EXISTS "Users can update own orders" ON orders;
DROP POLICY IF EXISTS "Customers cannot modify payment status" ON orders;

-- Customers can CANCEL their own pending orders only
-- (application layer also checks this, but RLS is a second line of defence)
-- We deliberately do NOT create a customer UPDATE policy because all order
-- mutations go through server-side queryDb which bypasses RLS anyway.
-- The defence here is: if someone crafts a direct Supabase JS client request,
-- no UPDATE policy = UPDATE denied for authenticated role.

-- Verify no wildcard FOR ALL policy allows customer updates
-- (the "Admins have full access" FOR ALL policy is fine — it uses is_admin())

-- -------------------------------------------------------------------------
-- 2. AUDIT LOGS — write-protect from every RLS-reachable role
-- -------------------------------------------------------------------------
-- Only the postgres / service-role (bypasses RLS) writes audit_logs.
-- Remove the "Admins full access audit_logs" FOR ALL policy and replace it
-- with read-only for admins, write-denied for everyone via RLS.

DROP POLICY IF EXISTS "Admins full access audit_logs" ON audit_logs;

-- Admins can READ audit logs
CREATE POLICY "Admins can read audit_logs" ON audit_logs
    FOR SELECT USING (is_admin());

-- Nobody (not even admins) can INSERT/UPDATE/DELETE via RLS path.
-- The postgres superuser / service-role key bypasses RLS so the
-- application's server-side audit writes still work.
CREATE POLICY "No RLS insert into audit_logs" ON audit_logs
    FOR INSERT WITH CHECK (false);

CREATE POLICY "No RLS update of audit_logs" ON audit_logs
    FOR UPDATE USING (false);

CREATE POLICY "No RLS delete from audit_logs" ON audit_logs
    FOR DELETE USING (false);

-- -------------------------------------------------------------------------
-- 3. PROFILES — ensure customers have an INSERT path for their own row
--    (Supabase Auth trigger creates the row; this policy allows that)
-- -------------------------------------------------------------------------
DROP POLICY IF EXISTS "Users can insert own profile" ON profiles;

CREATE POLICY "Users can insert own profile" ON profiles
    FOR INSERT
    WITH CHECK (auth.uid() = id);

-- -------------------------------------------------------------------------
-- 4. USER_DEVICES — ensure RLS is enabled with proper isolation
-- -------------------------------------------------------------------------
ALTER TABLE user_devices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own devices" ON user_devices;
DROP POLICY IF EXISTS "Admins full access user_devices" ON user_devices;

CREATE POLICY "Users manage own devices" ON user_devices
    FOR ALL USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Admins full access user_devices" ON user_devices
    FOR ALL USING (is_admin());

-- -------------------------------------------------------------------------
-- 5. SUPPORT TICKETS — ensure customers cannot view OTHER users' tickets
--    via the existing "Admins full access" FOR ALL policy (that's fine) but
--    confirm no wildcard public SELECT exists
-- -------------------------------------------------------------------------
-- No change needed — existing policies already restrict by auth.uid() = user_id

-- -------------------------------------------------------------------------
-- 6. REVIEWS — block INSERT by unauthenticated users (extra safety)
-- -------------------------------------------------------------------------
-- Existing "Users can create reviews" WITH CHECK (auth.uid() = user_id) is fine.
-- No additional change needed.
