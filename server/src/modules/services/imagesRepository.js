import { db } from '../../infrastructure/postgres.js';

export const serviceImagesRepository = {
  async lockEntityForUpdate(serviceId, client = db) {
    const query = `
      SELECT id, provider_id, status
      FROM services
      WHERE id = $1
      FOR UPDATE
    `;
    const result = await client.query(query, [serviceId]);
    return result.rows[0] || null;
  },

  async findEntityById(serviceId, client = db) {
    const query = `
      SELECT id, provider_id, status
      FROM services
      WHERE id = $1
    `;
    const result = await client.query(query, [serviceId]);
    return result.rows[0] || null;
  },

  async countActiveImages(serviceId, client = db) {
    const query = `
      SELECT count(*)::int AS count
      FROM service_images
      WHERE service_id = $1
        AND (
          status = 'READY'
          OR (status = 'PENDING' AND created_at > now() - interval '5 minutes')
        )
    `;
    const result = await client.query(query, [serviceId]);
    return result.rows[0]?.count || 0;
  },

  async getNextSortOrder(serviceId, client = db) {
    const query = `
      SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_sort
      FROM service_images
      WHERE service_id = $1
    `;
    const result = await client.query(query, [serviceId]);
    return result.rows[0]?.next_sort || 0;
  },

  async createPendingImage(
    { entityId, key, contentType, sizeBytes, sortOrder },
    client = db,
  ) {
    const query = `
      INSERT INTO service_images (
        service_id, key, status, content_type, size_bytes, sort_order
      )
      VALUES ($1, $2, 'PENDING', $3, $4, $5)
      RETURNING id, service_id, key, url, status, content_type, size_bytes, sort_order, is_cover, created_at, updated_at
    `;
    const result = await client.query(query, [
      entityId,
      key,
      contentType,
      sizeBytes,
      sortOrder,
    ]);
    return result.rows[0];
  },

  async findById(imageId, serviceId = null, client = db) {
    const conditions = ['id = $1'];
    const values = [imageId];

    if (serviceId) {
      conditions.push('service_id = $2');
      values.push(serviceId);
    }

    const query = `
      SELECT id, service_id, key, url, status, content_type, size_bytes, sort_order, is_cover, created_at, updated_at
      FROM service_images
      WHERE ${conditions.join(' AND ')}
    `;
    const result = await client.query(query, values);
    return result.rows[0] || null;
  },

  async markReady(imageId, { publicKey, publicUrl, width = null, height = null, variants = {} }, client = db) {
    const query = `
      UPDATE service_images
      SET status = 'READY',
          key = $1,
          url = $2,
          width = $3,
          height = $4,
          variants = $5::jsonb,
          updated_at = now()
      WHERE id = $6 AND status = 'PENDING'
      RETURNING id, service_id, key, url, width, height, variants, status, content_type, size_bytes, sort_order, is_cover, created_at, updated_at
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

  async hasCoverImage(serviceId, client = db) {
    const res = await client.query(
      `SELECT 1 FROM service_images WHERE service_id = $1 AND status = 'READY' AND is_cover = true LIMIT 1`,
      [serviceId],
    );
    return res.rows.length > 0;
  },

  async setCoverImage(serviceId, imageId, client = db) {
    await client.query(
      `UPDATE service_images SET is_cover = false, updated_at = now() WHERE service_id = $1 AND is_cover = true AND id <> $2`,
      [serviceId, imageId],
    );
    const res = await client.query(
      `UPDATE service_images
       SET is_cover = true, updated_at = now()
       WHERE id = $1 AND service_id = $2 AND status = 'READY'
       RETURNING id, service_id, key, url, status, content_type, size_bytes, sort_order, is_cover, created_at, updated_at`,
      [imageId, serviceId],
    );
    return res.rows[0] || null;
  },

  async updateSortOrders(serviceId, orderedImageIds, client = db) {
    const query = `
      UPDATE service_images AS si
      SET sort_order = ord.idx - 1,
          updated_at = now()
      FROM unnest($2::uuid[]) WITH ORDINALITY AS ord(image_id, idx)
      WHERE si.service_id = $1
        AND si.id = ord.image_id
        AND si.status = 'READY'
    `;
    await client.query(query, [serviceId, orderedImageIds]);
  },

  async deleteById(imageId, client = db) {
    const query = `
      DELETE FROM service_images
      WHERE id = $1
      RETURNING id, service_id, key, url, status, content_type, size_bytes, sort_order, is_cover, created_at, updated_at
    `;
    const result = await client.query(query, [imageId]);
    return result.rows[0] || null;
  },

  async listReadyByServiceId(serviceId, client = db) {
    const query = `
      SELECT id, service_id, key, url, width, height, variants, status, content_type, size_bytes, sort_order, is_cover, created_at, updated_at
      FROM service_images
      WHERE service_id = $1 AND status = 'READY'
      ORDER BY is_cover DESC, sort_order ASC, created_at ASC
    `;
    const result = await client.query(query, [serviceId]);
    return result.rows;
  },

  async listReadyByEntityId(serviceId, client = db) {
    return this.listReadyByServiceId(serviceId, client);
  },

  async getReadyImagesByServiceIds(serviceIds, client = db) {
    if (!serviceIds || serviceIds.length === 0) {
      return new Map();
    }

    const query = `
      SELECT id, service_id, key, url, width, height, variants, status, content_type, size_bytes, sort_order, is_cover, created_at, updated_at
      FROM service_images
      WHERE service_id = ANY($1::uuid[]) AND status = 'READY'
      ORDER BY service_id, is_cover DESC, sort_order ASC, created_at ASC
    `;
    const result = await client.query(query, [serviceIds]);

    const map = new Map();
    for (const id of serviceIds) {
      map.set(id, []);
    }
    for (const row of result.rows) {
      map.get(row.service_id).push(row);
    }
    return map;
  },

  async findOrphanedPending(olderThanHours = 24, limit = 100, client = db) {
    const query = `
      SELECT id, service_id, key, status, created_at
      FROM service_images
      WHERE status = 'PENDING'
        AND created_at < now() - ($1 || ' hours')::interval
      ORDER BY created_at ASC
      LIMIT $2
    `;
    const result = await client.query(query, [olderThanHours, limit]);
    return result.rows;
  },
};
