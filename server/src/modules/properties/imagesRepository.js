import { db } from '../../infrastructure/postgres.js';

export const propertyImagesRepository = {
  async lockPropertyForUpdate(propertyId, client = db) {
    const query = `
      SELECT id, host_id, status
      FROM properties
      WHERE id = $1
      FOR UPDATE
    `;
    const result = await client.query(query, [propertyId]);
    return result.rows[0] || null;
  },

  async lockEntityForUpdate(propertyId, client = db) {
    return this.lockPropertyForUpdate(propertyId, client);
  },

  async findEntityById(propertyId, client = db) {
    const query = `
      SELECT id, host_id, status
      FROM properties
      WHERE id = $1
    `;
    const result = await client.query(query, [propertyId]);
    return result.rows[0] || null;
  },

  async countActiveImages(propertyId, client = db) {
    const query = `
      SELECT count(*)::int AS count
      FROM property_images
      WHERE property_id = $1
        AND (
          status = 'READY'
          OR (status = 'PENDING' AND created_at > now() - interval '5 minutes')
        )
    `;
    const result = await client.query(query, [propertyId]);
    return result.rows[0]?.count || 0;
  },

  async getNextSortOrder(propertyId, client = db) {
    const query = `
      SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_sort
      FROM property_images
      WHERE property_id = $1
    `;
    const result = await client.query(query, [propertyId]);
    return result.rows[0]?.next_sort || 0;
  },

  async createPendingImage(
    { propertyId, entityId, key, contentType, sizeBytes, sortOrder },
    client = db,
  ) {
    const targetPropertyId = entityId || propertyId;
    const query = `
      INSERT INTO property_images (
        property_id, key, status, content_type, size_bytes, sort_order
      )
      VALUES ($1, $2, 'PENDING', $3, $4, $5)
      RETURNING id, property_id, key, url, status, content_type, size_bytes, sort_order, is_cover, created_at, updated_at
    `;
    const result = await client.query(query, [
      targetPropertyId,
      key,
      contentType,
      sizeBytes,
      sortOrder,
    ]);
    return result.rows[0];
  },

  async findById(imageId, propertyId = null, client = db) {
    const conditions = ['id = $1'];
    const values = [imageId];

    if (propertyId) {
      conditions.push('property_id = $2');
      values.push(propertyId);
    }

    const query = `
      SELECT id, property_id, key, url, status, content_type, size_bytes, sort_order, is_cover, created_at, updated_at
      FROM property_images
      WHERE ${conditions.join(' AND ')}
    `;
    const result = await client.query(query, values);
    return result.rows[0] || null;
  },

  async markReady(imageId, { publicKey, publicUrl, width = null, height = null, variants = {} }, client = db) {
    const query = `
      UPDATE property_images
      SET status = 'READY',
          key = $1,
          url = $2,
          width = $3,
          height = $4,
          variants = $5::jsonb,
          updated_at = now()
      WHERE id = $6 AND status = 'PENDING'
      RETURNING id, property_id, key, url, width, height, variants, status, content_type, size_bytes, sort_order, is_cover, created_at, updated_at
    `;
    const result = await client.query(query, [
      publicKey,
      publicUrl,
      width,
      height,
      JSON.stringify(variants || {}),
      imageId,
    ]);
    return result.rows[0] || null;
  },

  async hasCoverImage(propertyId, client = db) {
    const res = await client.query(
      `SELECT 1 FROM property_images WHERE property_id = $1 AND status = 'READY' AND is_cover = true LIMIT 1`,
      [propertyId],
    );
    return res.rows.length > 0;
  },

  async setCoverImage(propertyId, imageId, client = db) {
    await client.query(
      `UPDATE property_images SET is_cover = false, updated_at = now() WHERE property_id = $1 AND is_cover = true AND id <> $2`,
      [propertyId, imageId],
    );
    const res = await client.query(
      `UPDATE property_images
       SET is_cover = true, updated_at = now()
       WHERE id = $1 AND property_id = $2 AND status = 'READY'
       RETURNING id, property_id, key, url, status, content_type, size_bytes, sort_order, is_cover, created_at, updated_at`,
      [imageId, propertyId],
    );
    return res.rows[0] || null;
  },

  async updateSortOrders(propertyId, orderedImageIds, client = db) {
    const query = `
      UPDATE property_images AS pi
      SET sort_order = ord.idx - 1,
          updated_at = now()
      FROM unnest($2::uuid[]) WITH ORDINALITY AS ord(image_id, idx)
      WHERE pi.property_id = $1
        AND pi.id = ord.image_id
        AND pi.status = 'READY'
    `;
    await client.query(query, [propertyId, orderedImageIds]);
  },

  async deleteById(imageId, client = db) {
    const query = `
      DELETE FROM property_images
      WHERE id = $1
      RETURNING id, property_id, key, url, status, content_type, size_bytes, sort_order, is_cover, created_at, updated_at
    `;
    const result = await client.query(query, [imageId]);
    return result.rows[0] || null;
  },

  async listReadyByPropertyId(propertyId, client = db) {
    const query = `
      SELECT id, property_id, key, url, width, height, variants, status, content_type, size_bytes, sort_order, is_cover, created_at, updated_at
      FROM property_images
      WHERE property_id = $1 AND status = 'READY'
      ORDER BY is_cover DESC, sort_order ASC, created_at ASC
    `;
    const result = await client.query(query, [propertyId]);
    return result.rows;
  },

  async listReadyByEntityId(propertyId, client = db) {
    return this.listReadyByPropertyId(propertyId, client);
  },

  async getReadyImagesByPropertyIds(propertyIds, client = db) {
    if (!propertyIds || propertyIds.length === 0) {
      return new Map();
    }

    const query = `
      SELECT id, property_id, key, url, width, height, variants, status, content_type, size_bytes, sort_order, is_cover, created_at, updated_at
      FROM property_images
      WHERE property_id = ANY($1::uuid[]) AND status = 'READY'
      ORDER BY property_id, is_cover DESC, sort_order ASC, created_at ASC
    `;
    const result = await client.query(query, [propertyIds]);

    const map = new Map();
    for (const id of propertyIds) {
      map.set(id, []);
    }
    for (const row of result.rows) {
      map.get(row.property_id).push(row);
    }
    return map;
  },

  async findOrphanedPending(olderThanHours = 24, limit = 100, client = db) {
    const query = `
      SELECT id, property_id, key, status, created_at
      FROM property_images
      WHERE status = 'PENDING'
        AND created_at < now() - ($1 || ' hours')::interval
      ORDER BY created_at ASC
      LIMIT $2
    `;
    const result = await client.query(query, [olderThanHours, limit]);
    return result.rows;
  },
};
