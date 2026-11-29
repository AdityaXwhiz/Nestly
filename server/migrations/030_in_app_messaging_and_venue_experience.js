/**
 * Migration 030: In-App Messaging (conversations, messages) & Venue Experience
 * (properties.venue_experience jsonb, property_recommended_services).
 *
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const up = (pgm) => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS conversations (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      customer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      counterparty_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      context_type text NOT NULL CHECK (context_type IN ('PROPERTY', 'SERVICE', 'ORDER')),
      context_id uuid NOT NULL,
      subject text NOT NULL DEFAULT '',
      last_message_at timestamptz NOT NULL DEFAULT now(),
      last_message_preview text NOT NULL DEFAULT '',
      customer_last_read_at timestamptz,
      counterparty_last_read_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT chk_conversations_distinct_participants CHECK (customer_id <> counterparty_id)
    );

    CREATE UNIQUE INDEX IF NOT EXISTS uq_conversations_participants_context
      ON conversations (customer_id, counterparty_id, context_type, context_id);

    CREATE INDEX IF NOT EXISTS idx_conversations_customer_recent
      ON conversations (customer_id, last_message_at DESC);

    CREATE INDEX IF NOT EXISTS idx_conversations_counterparty_recent
      ON conversations (counterparty_id, last_message_at DESC);

    CREATE TABLE IF NOT EXISTS messages (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      sender_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body text NOT NULL CHECK (char_length(trim(body)) >= 1 AND char_length(body) <= 2000),
      created_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE INDEX IF NOT EXISTS idx_messages_conversation_created
      ON messages (conversation_id, created_at ASC, id ASC);

    ALTER TABLE properties
      ADD COLUMN IF NOT EXISTS venue_experience jsonb NOT NULL DEFAULT '{}'::jsonb;

    CREATE TABLE IF NOT EXISTS property_recommended_services (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      property_id uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      service_id uuid NOT NULL REFERENCES services(id) ON DELETE CASCADE,
      event_type text NOT NULL,
      is_preselected boolean NOT NULL DEFAULT false,
      host_note text NOT NULL DEFAULT '',
      sort_order int NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_property_recommended_service_event UNIQUE (property_id, service_id, event_type)
    );

    CREATE INDEX IF NOT EXISTS idx_prop_rec_services_lookup
      ON property_recommended_services (property_id, event_type, sort_order ASC);
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const down = (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS property_recommended_services;

    ALTER TABLE properties
      DROP COLUMN IF EXISTS venue_experience;

    DROP TABLE IF EXISTS messages;
    DROP TABLE IF EXISTS conversations;
  `);
};
