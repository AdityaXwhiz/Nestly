import { db } from '../../infrastructure/postgres.js';

export const availabilityRepository = {
  /**
   * Fetch host-blocked date ranges (is_available = false) overlapping the window.
   */
  async getHostBlockedRanges(propertyId, from, to, client = db) {
    const query = `
      SELECT id, slot_start AS start, slot_end AS end, reason, created_at
      FROM availability
      WHERE resource_type = 'PROPERTY'
        AND resource_id = $1
        AND is_available = false
        AND tstzrange(slot_start, slot_end, '[)') && tstzrange($2, $3, '[)')
      ORDER BY slot_start ASC
    `;
    const result = await client.query(query, [propertyId, from, to]);
    return result.rows;
  },

  async insertBlockedRange({ propertyId, slotStart, slotEnd, reason = null }, client = db) {
    const query = `
      INSERT INTO availability (resource_type, resource_id, slot_start, slot_end, is_available, reason)
      VALUES ('PROPERTY', $1, $2, $3, false, $4)
      RETURNING id, resource_type, resource_id, slot_start, slot_end, is_available, reason, created_at, updated_at
    `;
    const result = await client.query(query, [propertyId, slotStart, slotEnd, reason]);
    return result.rows[0];
  },

  async findBlockedRangeById(blockId, propertyId, client = db) {
    const query = `
      SELECT id, resource_type, resource_id, slot_start, slot_end, is_available, reason, created_at
      FROM availability
      WHERE id = $1
        AND resource_type = 'PROPERTY'
        AND resource_id = $2
        AND is_available = false
    `;
    const result = await client.query(query, [blockId, propertyId]);
    return result.rows[0] || null;
  },

  async deleteBlockedRange(blockId, propertyId, client = db) {
    const query = `
      DELETE FROM availability
      WHERE id = $1
        AND resource_type = 'PROPERTY'
        AND resource_id = $2
        AND is_available = false
      RETURNING id
    `;
    const result = await client.query(query, [blockId, propertyId]);
    return result.rows[0] || null;
  },

  async getBlockedServiceRanges(serviceIds, fromIso, toIso, client = db) {
    if (!serviceIds || serviceIds.length === 0) return [];
    const query = `
      SELECT resource_id AS service_id,
             slot_start AS start,
             slot_end AS end,
             reason
      FROM availability
      WHERE resource_type = 'SERVICE'
        AND resource_id = ANY($1::uuid[])
        AND is_available = false
        AND tstzrange(slot_start, slot_end, '[)') && tstzrange($2, $3, '[)')
      ORDER BY slot_start ASC
    `;
    const result = await client.query(query, [serviceIds, fromIso, toIso]);
    return result.rows;
  },

  async listOverlappingBlockedPropertyIds(propertyIds, fromIso, toIso, client = db) {
    if (!propertyIds || propertyIds.length === 0) return [];
    const query = `
      SELECT DISTINCT resource_id AS property_id
      FROM availability
      WHERE resource_type = 'PROPERTY'
        AND resource_id = ANY($1::uuid[])
        AND is_available = false
        AND tstzrange(slot_start, slot_end, '[)') && tstzrange($2, $3, '[)')
    `;
    const result = await client.query(query, [propertyIds, fromIso, toIso]);
    return result.rows.map((r) => r.property_id);
  },
};
