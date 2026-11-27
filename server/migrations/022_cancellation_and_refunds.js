/**
 * Step 14A: Order cancellation and refunds schema.
 * Verified existing constraints via psql \d before altering:
 *   - orders: orders_status_check
 *   - payments: payments_status_check
 *   - saga_instances: saga_instances_state_check, idx_saga_instances_unsettled
 *
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const up = (pgm) => {
  pgm.sql(`
    -- 1. Extend orders status check to include CANCELLING and store cancellation audit metadata
    ALTER TABLE orders
      DROP CONSTRAINT orders_status_check;

    ALTER TABLE orders
      ADD CONSTRAINT orders_status_check
      CHECK (status IN ('DRAFT', 'PENDING', 'HELD', 'CONFIRMED', 'CANCELLING', 'CANCELLED', 'FAILED'));

    ALTER TABLE orders
      ADD COLUMN cancelled_at timestamptz,
      ADD COLUMN cancellation_reason text,
      ADD COLUMN cancellation_tier text;

    -- 2. Extend saga_instances state check to include CANCELLING and CANCELLED
    ALTER TABLE saga_instances
      DROP CONSTRAINT saga_instances_state_check;

    ALTER TABLE saga_instances
      ADD CONSTRAINT saga_instances_state_check
      CHECK (state IN (
        'STARTED', 'HOLDING_PROPERTY', 'HOLDING_SERVICES', 'AWAITING_PAYMENT',
        'PAYING', 'CONFIRMING', 'REFUNDING', 'COMPENSATING',
        'CANCELLING', 'CANCELLED', 'COMPLETED', 'FAILED'
      ));

    DROP INDEX IF EXISTS idx_saga_instances_unsettled;
    CREATE INDEX idx_saga_instances_unsettled
      ON saga_instances (updated_at)
      WHERE state NOT IN ('COMPLETED', 'FAILED', 'CANCELLED');

    -- 3. Extend payments status check to include PARTIALLY_REFUNDED
    ALTER TABLE payments
      DROP CONSTRAINT payments_status_check;

    ALTER TABLE payments
      ADD CONSTRAINT payments_status_check
      CHECK (status IN ('CREATED', 'PENDING', 'PROCESSING', 'SUCCESS', 'PARTIALLY_REFUNDED', 'FAILED', 'REFUNDED'));

    -- 4. Create refunds table
    CREATE TABLE refunds (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      payment_id uuid NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
      amount_minor bigint NOT NULL CHECK (amount_minor > 0),
      reason text NOT NULL,
      status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SUCCEEDED', 'FAILED')),
      provider_reference text,
      idempotency_key text NOT NULL UNIQUE,
      origin_request_id text,
      attempts int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
      last_error text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      succeeded_at timestamptz
    );

    CREATE INDEX idx_refunds_payment_id ON refunds (payment_id);
    CREATE INDEX idx_refunds_pending_created ON refunds (created_at) WHERE status = 'PENDING';
    CREATE INDEX idx_refunds_failed_updated ON refunds (updated_at) WHERE status = 'FAILED';

    -- 5. DB trigger preventing over-refunding even under concurrent writes:
    --    Locks the parent payment row first, then checks PENDING + SUCCEEDED + NEW <= payment amount.
    CREATE OR REPLACE FUNCTION enforce_refund_limit_before_write()
    RETURNS trigger AS $$
    DECLARE
      v_payment_amount bigint;
      v_existing_refunds bigint;
    BEGIN
      SELECT amount_minor
      INTO v_payment_amount
      FROM payments
      WHERE id = NEW.payment_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Parent payment % does not exist', NEW.payment_id
          USING ERRCODE = '23503';
      END IF;

      IF NEW.status IN ('PENDING', 'SUCCEEDED') THEN
        SELECT COALESCE(SUM(amount_minor), 0)
        INTO v_existing_refunds
        FROM refunds
        WHERE payment_id = NEW.payment_id
          AND status IN ('PENDING', 'SUCCEEDED')
          AND id <> NEW.id;

        IF (v_existing_refunds + NEW.amount_minor) > v_payment_amount THEN
          RAISE EXCEPTION 'Refund sum (% + %) exceeds payment amount (%) for payment %',
            v_existing_refunds, NEW.amount_minor, v_payment_amount, NEW.payment_id
            USING ERRCODE = '23514';
        END IF;
      END IF;

      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;

    CREATE TRIGGER trg_refunds_enforce_limit
      BEFORE INSERT OR UPDATE OF payment_id, amount_minor, status
      ON refunds
      FOR EACH ROW
      EXECUTE FUNCTION enforce_refund_limit_before_write();
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const down = (pgm) => {
  pgm.sql(`
    DROP TRIGGER IF EXISTS trg_refunds_enforce_limit ON refunds;
    DROP FUNCTION IF EXISTS enforce_refund_limit_before_write();
    DROP TABLE IF EXISTS refunds CASCADE;

    ALTER TABLE payments
      DROP CONSTRAINT IF EXISTS payments_status_check;

    ALTER TABLE payments
      ADD CONSTRAINT payments_status_check
      CHECK (status IN ('CREATED', 'PENDING', 'PROCESSING', 'SUCCESS', 'FAILED', 'REFUNDED'));

    DROP INDEX IF EXISTS idx_saga_instances_unsettled;
    CREATE INDEX idx_saga_instances_unsettled
      ON saga_instances (updated_at)
      WHERE state NOT IN ('COMPLETED', 'FAILED');

    ALTER TABLE saga_instances
      DROP CONSTRAINT IF EXISTS saga_instances_state_check;

    ALTER TABLE saga_instances
      ADD CONSTRAINT saga_instances_state_check
      CHECK (state IN (
        'STARTED', 'HOLDING_PROPERTY', 'HOLDING_SERVICES', 'AWAITING_PAYMENT',
        'PAYING', 'CONFIRMING', 'REFUNDING', 'COMPENSATING', 'COMPLETED', 'FAILED'
      ));

    ALTER TABLE orders
      DROP COLUMN IF EXISTS cancellation_tier,
      DROP COLUMN IF EXISTS cancellation_reason,
      DROP COLUMN IF EXISTS cancelled_at;

    ALTER TABLE orders
      DROP CONSTRAINT IF EXISTS orders_status_check;

    ALTER TABLE orders
      ADD CONSTRAINT orders_status_check
      CHECK (status IN ('DRAFT', 'PENDING', 'HELD', 'CONFIRMED', 'CANCELLED', 'FAILED'));
  `);
};
