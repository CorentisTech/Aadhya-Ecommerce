-- =============================================================================
-- BATCH 3 — PHASE 3: Least-Privilege Database Role (aadhya_app)
-- =============================================================================
-- MANUAL EXECUTION REQUIRED — Do NOT apply this automatically.
-- Run each section in the Supabase SQL Editor and verify after each block.
--
-- PURPOSE
-- -------
-- Creates a dedicated PostgreSQL role `aadhya_app` with minimum permissions.
-- Customer-facing Next.js API routes will use DATABASE_URL_APP (the aadhya_app
-- connection string) instead of the postgres superuser connection.
-- Admin-only routes continue to use DATABASE_URL (postgres) where superuser
-- access is genuinely required (e.g., VACUUM, pg_stat_* monitoring).
--
-- WHAT aadhya_app CAN DO
-- -----------------------
--  • USAGE on schema public
--  • SELECT on catalog / content tables (products, categories, banners, etc.)
--  • SELECT, INSERT, UPDATE, DELETE on customer-owned tables
--    (profiles, addresses, carts, cart_items, wishlists, orders, order_items,
--     support_tickets, ticket_messages, user_devices, reviews)
--  • USAGE + SELECT on all sequences in public schema
--
-- WHAT aadhya_app CANNOT DO
-- --------------------------
--  • No access to administrators or audit_logs tables
--  • No SUPERUSER, CREATEROLE, CREATEDB, BYPASSRLS attributes
--  • No ability to CREATE, DROP, ALTER tables / functions
--  • Cannot read secrets or pg_* system tables beyond session-level defaults
--
-- INSTRUCTIONS
-- ------------
-- 1. Open Supabase Dashboard → SQL Editor
-- 2. Paste and run SECTION A (role + grants)
-- 3. Copy the generated connection string into Vercel env as DATABASE_URL_APP
-- 4. Set DATABASE_URL_APP in local .env.local for development
-- 5. Redeploy
-- =============================================================================

-- ===== SECTION A: Create role and grant permissions =====

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT FROM pg_catalog.pg_roles WHERE rolname = 'aadhya_app'
    ) THEN
        CREATE ROLE aadhya_app NOLOGIN;
    END IF;
END $$;

-- Schema access
GRANT USAGE ON SCHEMA public TO aadhya_app;

-- Read-only on public catalog / content tables
GRANT SELECT ON
    products,
    categories,
    product_variants,
    product_media,
    fashion_product_details,
    numismatic_product_details,
    banners,
    offers,
    website_settings,
    website_strips
TO aadhya_app;

-- Full DML on customer-owned tables
GRANT SELECT, INSERT, UPDATE, DELETE ON
    profiles,
    addresses,
    carts,
    cart_items,
    wishlists,
    orders,
    order_items,
    support_tickets,
    ticket_messages,
    user_devices,
    reviews
TO aadhya_app;

-- Sequences (needed for serial / identity columns)
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO aadhya_app;

-- Explicitly revoke dangerous tables from aadhya_app
REVOKE ALL ON administrators FROM aadhya_app;
REVOKE ALL ON audit_logs    FROM aadhya_app;

-- Default privileges: future tables get SELECT for aadhya_app automatically
-- (admin-only tables must be explicitly revoked after creation)
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT SELECT ON TABLES TO aadhya_app;

-- Set safe search path
ALTER ROLE aadhya_app SET search_path = public;

-- ===== SECTION B: Create login user for the application =====
-- Replace <STRONG_PASSWORD> with a securely generated password before running.
-- Store the password in a secrets manager and add to Vercel environment.

-- DO $$
-- BEGIN
--     IF NOT EXISTS (
--         SELECT FROM pg_catalog.pg_roles WHERE rolname = 'aadhya_app_user'
--     ) THEN
--         CREATE ROLE aadhya_app_user LOGIN PASSWORD '<STRONG_PASSWORD>';
--     END IF;
-- END $$;
-- GRANT aadhya_app TO aadhya_app_user;

-- After creating aadhya_app_user, set DATABASE_URL_APP:
-- postgresql://aadhya_app_user:<STRONG_PASSWORD>@<host>:<port>/<db>?sslmode=require
