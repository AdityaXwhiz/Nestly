import { db } from '../../infrastructure/postgres.js';

/**
 * Messages repository: parameterized SQL ONLY.
 * Owns strictly `conversations` and `messages` tables.
 */
export const messagesRepository = {
  async findConversationById(id, client = db) {
    const res = await client.query('SELECT * FROM conversations WHERE id = $1;', [id]);
    return res.rows[0] || null;
  },

  async findConversationByParticipantsAndContext(
    { customerId, counterpartyId, contextType, contextId },
    client = db,
  ) {
    const res = await client.query(
      `
        SELECT *
        FROM conversations
        WHERE customer_id = $1
          AND counterparty_id = $2
          AND context_type = $3
          AND context_id = $4
      `,
      [customerId, counterpartyId, contextType, contextId],
    );
    return res.rows[0] || null;
  },

  async upsertConversation(
    { customerId, counterpartyId, contextType, contextId, subject, preview, senderId },
    client = db,
  ) {
    const isSenderCustomer = senderId === customerId;
    const res = await client.query(
      `
        INSERT INTO conversations (
          customer_id,
          counterparty_id,
          context_type,
          context_id,
          subject,
          last_message_at,
          last_message_preview,
          customer_last_read_at,
          counterparty_last_read_at
        )
        VALUES (
          $1, $2, $3, $4, $5, now(), $6,
          CASE WHEN $7::boolean THEN now() ELSE NULL END,
          CASE WHEN $7::boolean THEN NULL ELSE now() END
        )
        ON CONFLICT (customer_id, counterparty_id, context_type, context_id)
        DO UPDATE SET
          subject = CASE WHEN length(conversations.subject) = 0 THEN EXCLUDED.subject ELSE conversations.subject END,
          last_message_at = now(),
          last_message_preview = EXCLUDED.last_message_preview,
          customer_last_read_at = CASE WHEN $7::boolean THEN now() ELSE conversations.customer_last_read_at END,
          counterparty_last_read_at = CASE WHEN $7::boolean THEN conversations.counterparty_last_read_at ELSE now() END,
          updated_at = now()
        RETURNING *;
      `,
      [customerId, counterpartyId, contextType, contextId, subject, preview, isSenderCustomer],
    );
    return res.rows[0];
  },

  async insertMessage({ conversationId, senderId, body }, client = db) {
    const res = await client.query(
      `
        INSERT INTO messages (conversation_id, sender_id, body)
        VALUES ($1, $2, $3)
        RETURNING *;
      `,
      [conversationId, senderId, body],
    );
    return res.rows[0];
  },

  async touchConversationOnNewMessage(
    { conversationId, senderId, isSenderCustomer, preview, messageCreatedAt },
    client = db,
  ) {
    const res = await client.query(
      `
        UPDATE conversations
        SET last_message_at = $2,
            last_message_preview = $3,
            customer_last_read_at = CASE WHEN $4::boolean THEN $2 ELSE customer_last_read_at END,
            counterparty_last_read_at = CASE WHEN $4::boolean THEN counterparty_last_read_at ELSE $2 END,
            updated_at = now()
        WHERE id = $1
          AND (customer_id = $5 OR counterparty_id = $5)
        RETURNING *;
      `,
      [conversationId, messageCreatedAt, preview, isSenderCustomer, senderId],
    );
    return res.rows[0] || null;
  },

  async markConversationRead({ conversationId, userId }, client = db) {
    const res = await client.query(
      `
        UPDATE conversations
        SET customer_last_read_at = CASE WHEN customer_id = $2 THEN now() ELSE customer_last_read_at END,
            counterparty_last_read_at = CASE WHEN counterparty_id = $2 THEN now() ELSE counterparty_last_read_at END,
            updated_at = now()
        WHERE id = $1
          AND (customer_id = $2 OR counterparty_id = $2)
        RETURNING *;
      `,
      [conversationId, userId],
    );
    return res.rows[0] || null;
  },

  async listConversationsForUser(
    { userId, contextType = null, limit = 20, offset = 0 },
    client = db,
  ) {
    const params = [userId];
    let contextSql = '';
    if (contextType) {
      params.push(contextType);
      contextSql = `AND c.context_type = $${params.length}`;
    }

    const countRes = await client.query(
      `
        SELECT count(*)::int AS total
        FROM conversations c
        WHERE (c.customer_id = $1 OR c.counterparty_id = $1)
          ${contextSql};
      `,
      params,
    );
    const total = countRes.rows[0]?.total || 0;

    params.push(limit, offset);
    const limitParam = `$${params.length - 1}`;
    const offsetParam = `$${params.length}`;

    const rowsRes = await client.query(
      `
        SELECT
          c.*,
          (
            SELECT count(*)::int
            FROM messages m
            WHERE m.conversation_id = c.id
              AND m.sender_id <> $1
              AND m.created_at > COALESCE(
                CASE WHEN c.customer_id = $1 THEN c.customer_last_read_at ELSE c.counterparty_last_read_at END,
                '1970-01-01T00:00:00Z'::timestamptz
              )
          ) AS unread_count
        FROM conversations c
        WHERE (c.customer_id = $1 OR c.counterparty_id = $1)
          ${contextSql}
        ORDER BY c.last_message_at DESC, c.id DESC
        LIMIT ${limitParam} OFFSET ${offsetParam};
      `,
      params,
    );

    return {
      conversations: rowsRes.rows,
      total,
    };
  },

  async countTotalUnreadForUser(userId, client = db) {
    const res = await client.query(
      `
        SELECT count(*)::int AS unread_count
        FROM messages m
        INNER JOIN conversations c ON c.id = m.conversation_id
        WHERE (c.customer_id = $1 OR c.counterparty_id = $1)
          AND m.sender_id <> $1
          AND m.created_at > COALESCE(
            CASE WHEN c.customer_id = $1 THEN c.customer_last_read_at ELSE c.counterparty_last_read_at END,
            '1970-01-01T00:00:00Z'::timestamptz
          );
      `,
      [userId],
    );
    return res.rows[0]?.unread_count || 0;
  },

  async listMessages({ conversationId, limit = 50, before = null }, client = db) {
    const params = [conversationId];
    let beforeSql = '';
    if (before) {
      params.push(before);
      beforeSql = `AND created_at < $${params.length}`;
    }
    params.push(limit + 1);
    const limitParam = `$${params.length}`;

    const res = await client.query(
      `
        SELECT id, conversation_id, sender_id, body, created_at
        FROM messages
        WHERE conversation_id = $1
          ${beforeSql}
        ORDER BY created_at DESC, id DESC
        LIMIT ${limitParam};
      `,
      params,
    );

    const hasMore = res.rows.length > limit;
    const slice = hasMore ? res.rows.slice(0, limit) : res.rows;
    // Return oldest -> newest for natural chat rendering
    slice.reverse();

    return {
      messages: slice,
      hasMore,
    };
  },
};
