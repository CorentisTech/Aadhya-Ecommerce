-- =============================================================================
-- AADHYA PRODUCTION MIGRATION — REVISED COMPLETE ROLLBACK PROCEDURE
-- =============================================================================
-- REVERSES MIGRATION 2 IF RECOVERY IS REQUIRED.
--
-- INVARIANTS:
--   1. Validates snapshot metadata status = 'VERIFIED'.
--   2. Compares every column across all 10 columns of public.profiles.
--   3. Compares all fields of carts and cart_items.
--   4. Detects conflicts and aborts without overwriting newer data.
--   5. Checks for orphaned records across all dependent tables.
--   6. Restores all 5 administrative foreign keys to public.profiles(id).
--   7. Verifies that all 6 customer-owned foreign keys remain intact.
--   8. Verifies restored row counts and constraint statuses.
-- =============================================================================

BEGIN;

-- 1. Drop restrictive policies on customer shopping tables
DROP POLICY IF EXISTS "orders_block_admin_customer_insert" ON public.orders;
DROP POLICY IF EXISTS "reviews_block_admin_submit" ON public.reviews;
DROP POLICY IF EXISTS "addresses_block_admin_uuid" ON public.addresses;
DROP POLICY IF EXISTS "wishlists_block_admin_uuid" ON public.wishlists;
DROP POLICY IF EXISTS "cart_items_block_admin" ON public.cart_items;
DROP POLICY IF EXISTS "carts_block_admin_uuid" ON public.carts;
DROP POLICY IF EXISTS "profiles_block_admin_uuid_insert" ON public.profiles;

-- 2. Drop scoped admin policies on profiles
DROP POLICY IF EXISTS "Admins can view all profiles" ON public.profiles;
DROP POLICY IF EXISTS "Admins can update customer profiles" ON public.profiles;
DROP POLICY IF EXISTS "Admins can delete customer profiles" ON public.profiles;

-- 3. Drop helper function
DROP FUNCTION IF EXISTS public.is_administrator_uuid(UUID);

-- 4. Restore original permissive profile insert policy
DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
CREATE POLICY "Users can insert own profile" ON public.profiles
    FOR INSERT WITH CHECK (auth.uid() = id);

-- 5. Restore original "Admins have full access" policy on profiles
DROP POLICY IF EXISTS "Admins have full access" ON public.profiles;
CREATE POLICY "Admins have full access" ON public.profiles
    FOR ALL USING (is_admin()) WITH CHECK (is_admin());

-- 6. Strict dynamic restoration from protected snapshot
DO $$
DECLARE
  _orphaned INT;
  _meta_status TEXT;
  _expected_admin_profiles INT := 0;
  _expected_admin_carts INT := 0;
  _expected_admin_cart_items INT := 0;
  _snapshot_profiles_count INT := 0;
  _restored_count INT := 0;
  _profile_conflicts INT := 0;
  _cart_conflicts INT := 0;
  _cart_item_conflicts INT := 0;
  _con_deltype CHAR(1);
  _con_validated BOOLEAN;
BEGIN
  -- 6a. Validate snapshot existence and metadata integrity
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = '_migration_backup' AND table_name = 'snapshot_metadata'
  ) THEN
    RAISE EXCEPTION 'Rollback aborted: snapshot metadata table "_migration_backup.snapshot_metadata" does not exist. Manual recovery required.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = '_migration_backup' AND table_name = 'profiles_snapshot_20261117_000002'
  ) THEN
    RAISE EXCEPTION 'Rollback aborted: profile snapshot table "_migration_backup.profiles_snapshot_20261117_000002" does not exist. Manual recovery required.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = '_migration_backup' AND table_name = 'carts_snapshot_20261117_000002'
  ) THEN
    RAISE EXCEPTION 'Rollback aborted: cart snapshot table "_migration_backup.carts_snapshot_20261117_000002" does not exist. Manual recovery required.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = '_migration_backup' AND table_name = 'cart_items_snapshot_20261117_000002'
  ) THEN
    RAISE EXCEPTION 'Rollback aborted: cart_items snapshot table "_migration_backup.cart_items_snapshot_20261117_000002" does not exist. Manual recovery required.';
  END IF;

  -- Read metadata
  SELECT integrity_status, admin_profiles, admin_carts, admin_cart_items
  INTO _meta_status, _expected_admin_profiles, _expected_admin_carts, _expected_admin_cart_items
  FROM _migration_backup.snapshot_metadata
  WHERE snapshot_id = 'snapshot_20261117_000002';

  IF _meta_status IS NULL OR _meta_status <> 'VERIFIED' THEN
    RAISE EXCEPTION 'Rollback aborted: snapshot metadata indicates unverified or corrupted status "%"', _meta_status;
  END IF;

  -- Verify snapshot row counts match metadata
  SELECT count(*) INTO _snapshot_profiles_count
  FROM _migration_backup.profiles_snapshot_20261117_000002
  WHERE id IN (SELECT id FROM public.administrators);

  IF _snapshot_profiles_count <> _expected_admin_profiles THEN
    RAISE EXCEPTION 'Rollback aborted: snapshot profile count (%) does not match metadata count (%)', _snapshot_profiles_count, _expected_admin_profiles;
  END IF;

  -- 6b. Compare EVERY restorable profile column using NULL-safe IS DISTINCT FROM
  SELECT count(*) INTO _profile_conflicts
  FROM public.profiles p
  JOIN _migration_backup.profiles_snapshot_20261117_000002 s ON s.id = p.id
  WHERE p.first_name    IS DISTINCT FROM s.first_name
     OR p.last_name     IS DISTINCT FROM s.last_name
     OR p.phone         IS DISTINCT FROM s.phone
     OR p.avatar        IS DISTINCT FROM s.avatar
     OR p.role::text    IS DISTINCT FROM s.role::text
     OR p.status        IS DISTINCT FROM s.status
     OR p.created_at    IS DISTINCT FROM s.created_at
     OR p.updated_at    IS DISTINCT FROM s.updated_at
     OR p.last_login_at IS DISTINCT FROM s.last_login_at;

  IF _profile_conflicts > 0 THEN
    RAISE EXCEPTION 'Rollback blocked: % conflicting profile record(s) detected with modified columns. Aborting to prevent overwriting newer data.', _profile_conflicts;
  END IF;

  -- 6c. Detect conflicting existing cart IDs
  SELECT count(*) INTO _cart_conflicts
  FROM public.carts c
  JOIN _migration_backup.carts_snapshot_20261117_000002 s ON s.id = c.id
  WHERE c.user_id    IS DISTINCT FROM s.user_id
     OR c.device_id  IS DISTINCT FROM s.device_id
     OR c.created_at IS DISTINCT FROM s.created_at
     OR c.updated_at IS DISTINCT FROM s.updated_at;

  IF _cart_conflicts > 0 THEN
    RAISE EXCEPTION 'Rollback blocked: % conflicting cart record(s) with different data detected. Aborting.', _cart_conflicts;
  END IF;

  -- 6d. Detect conflicting existing cart-item IDs
  SELECT count(*) INTO _cart_item_conflicts
  FROM public.cart_items ci
  JOIN _migration_backup.cart_items_snapshot_20261117_000002 s ON s.id = ci.id
  WHERE ci.cart_id        IS DISTINCT FROM s.cart_id
     OR ci.product_id     IS DISTINCT FROM s.product_id
     OR ci.variant_id     IS DISTINCT FROM s.variant_id
     OR ci.quantity       IS DISTINCT FROM s.quantity
     OR ci.selected_size  IS DISTINCT FROM s.selected_size
     OR ci.selected_color IS DISTINCT FROM s.selected_color
     OR ci.created_at     IS DISTINCT FROM s.created_at
     OR ci.updated_at     IS DISTINCT FROM s.updated_at;

  IF _cart_item_conflicts > 0 THEN
    RAISE EXCEPTION 'Rollback blocked: % conflicting cart-item record(s) with different data detected. Aborting.', _cart_item_conflicts;
  END IF;

  -- 6e. Safe non-overwriting restoration of missing admin profiles
  INSERT INTO public.profiles (id, first_name, last_name, phone, avatar, role, created_at, updated_at, status, last_login_at)
  SELECT s.id, s.first_name, s.last_name, s.phone, s.avatar, s.role, s.created_at, s.updated_at, s.status, s.last_login_at
  FROM _migration_backup.profiles_snapshot_20261117_000002 s
  WHERE s.id IN (SELECT id FROM public.administrators)
    AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = s.id);

  -- 6f. Restore administrator carts and cart_items (non-overwriting)
  INSERT INTO public.carts (id, user_id, device_id, created_at, updated_at)
  SELECT s.id, s.user_id, s.device_id, s.created_at, s.updated_at
  FROM _migration_backup.carts_snapshot_20261117_000002 s
  WHERE NOT EXISTS (SELECT 1 FROM public.carts c WHERE c.id = s.id);

  INSERT INTO public.cart_items (id, cart_id, product_id, variant_id, quantity, selected_size, selected_color, created_at, updated_at)
  SELECT s.id, s.cart_id, s.product_id, s.variant_id, s.quantity, s.selected_size, s.selected_color, s.created_at, s.updated_at
  FROM _migration_backup.cart_items_snapshot_20261117_000002 s
  WHERE NOT EXISTS (SELECT 1 FROM public.cart_items ci WHERE ci.id = s.id);

  -- 6g. Check for orphaned references before recreating FKs to profiles(id)
  SELECT count(*) INTO _orphaned FROM public.user_devices d LEFT JOIN public.profiles p ON p.id = d.user_id WHERE d.user_id IS NOT NULL AND p.id IS NULL;
  IF _orphaned > 0 THEN RAISE EXCEPTION 'Rollback blocked: found % orphaned rows in user_devices', _orphaned; END IF;

  SELECT count(*) INTO _orphaned FROM public.order_status_history h LEFT JOIN public.profiles p ON p.id = h.changed_by WHERE h.changed_by IS NOT NULL AND p.id IS NULL;
  IF _orphaned > 0 THEN RAISE EXCEPTION 'Rollback blocked: found % orphaned rows in order_status_history', _orphaned; END IF;

  SELECT count(*) INTO _orphaned FROM public.audit_logs a LEFT JOIN public.profiles p ON p.id = a.actor_id WHERE a.actor_id IS NOT NULL AND p.id IS NULL;
  IF _orphaned > 0 THEN RAISE EXCEPTION 'Rollback blocked: found % orphaned rows in audit_logs', _orphaned; END IF;

  SELECT count(*) INTO _orphaned FROM public.support_tickets st LEFT JOIN public.profiles p ON p.id = st.assigned_to WHERE st.assigned_to IS NOT NULL AND p.id IS NULL;
  IF _orphaned > 0 THEN RAISE EXCEPTION 'Rollback blocked: found % orphaned rows in support_tickets', _orphaned; END IF;

  SELECT count(*) INTO _orphaned FROM public.ticket_messages tm LEFT JOIN public.profiles p ON p.id = tm.sender_id WHERE tm.sender_id IS NOT NULL AND p.id IS NULL;
  IF _orphaned > 0 THEN RAISE EXCEPTION 'Rollback blocked: found % orphaned rows in ticket_messages', _orphaned; END IF;

  -- 6h. Revert FK constraints back to profiles(id)
  ALTER TABLE public.user_devices DROP CONSTRAINT IF EXISTS user_devices_user_id_fkey;
  ALTER TABLE public.user_devices ADD CONSTRAINT user_devices_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

  ALTER TABLE public.order_status_history DROP CONSTRAINT IF EXISTS order_status_history_changed_by_fkey;
  ALTER TABLE public.order_status_history ADD CONSTRAINT order_status_history_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

  ALTER TABLE public.audit_logs DROP CONSTRAINT IF EXISTS audit_logs_actor_id_fkey;
  ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

  ALTER TABLE public.support_tickets DROP CONSTRAINT IF EXISTS support_tickets_assigned_to_fkey;
  ALTER TABLE public.support_tickets ADD CONSTRAINT support_tickets_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES public.profiles(id) ON DELETE SET NULL;

  ALTER TABLE public.ticket_messages DROP CONSTRAINT IF EXISTS ticket_messages_sender_id_fkey;
  ALTER TABLE public.ticket_messages ADD CONSTRAINT ticket_messages_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

  -- 6i. Verify all 5 restored FK constraints, their ON DELETE behavior and validation
  SELECT confdeltype, convalidated INTO _con_deltype, _con_validated
  FROM pg_constraint WHERE conname = 'user_devices_user_id_fkey' AND conrelid = 'public.user_devices'::regclass;
  IF _con_deltype <> 'c' OR NOT _con_validated THEN
    RAISE EXCEPTION 'Rollback verification error on user_devices_user_id_fkey: expected CASCADE and validated';
  END IF;

  SELECT confdeltype, convalidated INTO _con_deltype, _con_validated
  FROM pg_constraint WHERE conname = 'order_status_history_changed_by_fkey' AND conrelid = 'public.order_status_history'::regclass;
  IF _con_deltype <> 'n' OR NOT _con_validated THEN
    RAISE EXCEPTION 'Rollback verification error on order_status_history_changed_by_fkey: expected SET NULL and validated';
  END IF;

  SELECT confdeltype, convalidated INTO _con_deltype, _con_validated
  FROM pg_constraint WHERE conname = 'audit_logs_actor_id_fkey' AND conrelid = 'public.audit_logs'::regclass;
  IF _con_deltype <> 'n' OR NOT _con_validated THEN
    RAISE EXCEPTION 'Rollback verification error on audit_logs_actor_id_fkey: expected SET NULL and validated';
  END IF;

  SELECT confdeltype, convalidated INTO _con_deltype, _con_validated
  FROM pg_constraint WHERE conname = 'support_tickets_assigned_to_fkey' AND conrelid = 'public.support_tickets'::regclass;
  IF _con_deltype <> 'n' OR NOT _con_validated THEN
    RAISE EXCEPTION 'Rollback verification error on support_tickets_assigned_to_fkey: expected SET NULL and validated';
  END IF;

  SELECT confdeltype, convalidated INTO _con_deltype, _con_validated
  FROM pg_constraint WHERE conname = 'ticket_messages_sender_id_fkey' AND conrelid = 'public.ticket_messages'::regclass;
  IF _con_deltype <> 'n' OR NOT _con_validated THEN
    RAISE EXCEPTION 'Rollback verification error on ticket_messages_sender_id_fkey: expected SET NULL and validated';
  END IF;

  -- 6j. Verify restored profile row count
  SELECT count(*) INTO _restored_count FROM public.profiles WHERE id IN (SELECT id FROM public.administrators);
  IF _restored_count <> _expected_admin_profiles THEN
    RAISE EXCEPTION 'Rollback verification error: expected % restored admin profiles, found %', _expected_admin_profiles, _restored_count;
  END IF;

  -- 6k. Verify that all 6 customer-owned foreign keys remain intact referencing public.profiles(id)
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON c.conrelid = t.oid
    JOIN pg_class rt ON c.confrelid = rt.oid
    WHERE t.relname = 'support_tickets' AND rt.relname = 'profiles' AND c.contype = 'f'
  ) THEN
    RAISE EXCEPTION 'Rollback verification error: customer FK support_tickets -> profiles is missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON c.conrelid = t.oid
    JOIN pg_class rt ON c.confrelid = rt.oid
    WHERE t.relname = 'orders' AND rt.relname = 'profiles' AND c.contype = 'f'
  ) THEN
    RAISE EXCEPTION 'Rollback verification error: customer FK orders -> profiles is missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON c.conrelid = t.oid
    JOIN pg_class rt ON c.confrelid = rt.oid
    WHERE t.relname = 'addresses' AND rt.relname = 'profiles' AND c.contype = 'f'
  ) THEN
    RAISE EXCEPTION 'Rollback verification error: customer FK addresses -> profiles is missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON c.conrelid = t.oid
    JOIN pg_class rt ON c.confrelid = rt.oid
    WHERE t.relname = 'reviews' AND rt.relname = 'profiles' AND c.contype = 'f'
  ) THEN
    RAISE EXCEPTION 'Rollback verification error: customer FK reviews -> profiles is missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON c.conrelid = t.oid
    JOIN pg_class rt ON c.confrelid = rt.oid
    WHERE t.relname = 'wishlists' AND rt.relname = 'profiles' AND c.contype = 'f'
  ) THEN
    RAISE EXCEPTION 'Rollback verification error: customer FK wishlists -> profiles is missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON c.conrelid = t.oid
    JOIN pg_class rt ON c.confrelid = rt.oid
    WHERE t.relname = 'carts' AND rt.relname = 'profiles' AND c.contype = 'f'
  ) THEN
    RAISE EXCEPTION 'Rollback verification error: customer FK carts -> profiles is missing';
  END IF;
END $$;

COMMIT;
