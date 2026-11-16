-- =============================================================================
-- BATCH 6 — Order Idempotency & Distributed Race Condition Prevention
-- =============================================================================
-- Adds idempotency_key to orders table and creates a unique partial index
-- scoped per user. This guarantees that duplicate checkout requests (e.g. from
-- network retries, double-clicks, or serverless instances operating during
-- Redis latency) cannot create duplicate orders at the database layer.
-- =============================================================================

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name = 'orders' AND column_name = 'idempotency_key'
    ) THEN
        ALTER TABLE orders ADD COLUMN idempotency_key VARCHAR(100);
        
        CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_user_idempotency 
            ON orders (user_id, idempotency_key) 
            WHERE idempotency_key IS NOT NULL;
    END IF;
END $$;
