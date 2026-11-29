import { db } from '../../infrastructure/postgres.js';

export const packagesRepository = {
  async createPackage({ name, eventType, description, coverImageUrl = null, status = 'ACTIVE' }, client = db) {
    const res = await client.query(
      `INSERT INTO packages (name, event_type, description, cover_image_url, status)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, name, event_type, description, cover_image_url, status, created_at, updated_at`,
      [name, eventType, description, coverImageUrl, status],
    );
    return res.rows[0];
  },

  async findById(id, client = db) {
    const res = await client.query(
      `SELECT id, name, event_type, description, cover_image_url, status, created_at, updated_at
       FROM packages
       WHERE id = $1`,
      [id],
    );
    return res.rows[0] || null;
  },

  async findByIdForUpdate(id, client = db) {
    const res = await client.query(
      `SELECT id, name, event_type, description, cover_image_url, status, created_at, updated_at
       FROM packages
       WHERE id = $1
       FOR UPDATE`,
      [id],
    );
    return res.rows[0] || null;
  },

  async updatePackage(id, fields, client = db) {
    const columnMap = {
      name: 'name',
      event_type: 'event_type',
      description: 'description',
      cover_image_url: 'cover_image_url',
      status: 'status',
    };

    const setClauses = [];
    const values = [];
    let paramIndex = 1;

    for (const [key, col] of Object.entries(columnMap)) {
      if (fields[key] !== undefined) {
        setClauses.push(`${col} = $${paramIndex}`);
        values.push(fields[key]);
        paramIndex++;
      }
    }

    if (setClauses.length === 0) {
      return this.findById(id, client);
    }

    setClauses.push('updated_at = now()');
    values.push(id);

    const res = await client.query(
      `UPDATE packages
       SET ${setClauses.join(', ')}
       WHERE id = $${paramIndex}
       RETURNING id, name, event_type, description, cover_image_url, status, created_at, updated_at`,
      values,
    );
    return res.rows[0] || null;
  },

  async replacePackageServices(packageId, items, client = db) {
    await client.query('DELETE FROM package_services WHERE package_id = $1', [packageId]);

    if (!items || items.length === 0) {
      return [];
    }

    const valueRows = [];
    const values = [packageId];
    let idx = 2;

    for (const item of items) {
      valueRows.push(`($1, $${idx}, $${idx + 1})`);
      values.push(item.service_id, item.quantity);
      idx += 2;
    }

    const res = await client.query(
      `INSERT INTO package_services (package_id, service_id, quantity)
       VALUES ${valueRows.join(', ')}
       RETURNING id, package_id, service_id, quantity, created_at`,
      values,
    );
    return res.rows;
  },

  async findPackageServicesByPackageIds(packageIds, client = db) {
    if (!Array.isArray(packageIds) || packageIds.length === 0) {
      return new Map();
    }

    const res = await client.query(
      `SELECT id, package_id, service_id, quantity, created_at
       FROM package_services
       WHERE package_id = ANY($1::uuid[])
       ORDER BY created_at ASC, id ASC`,
      [packageIds],
    );

    const map = new Map();
    for (const pkgId of packageIds) {
      map.set(pkgId, []);
    }
    for (const row of res.rows) {
      map.get(row.package_id).push(row);
    }
    return map;
  },

  async listActivePackages({ event_type } = {}, client = db) {
    const conditions = ["status = 'ACTIVE'"];
    const values = [];
    let paramIndex = 1;

    if (event_type) {
      conditions.push(`event_type = $${paramIndex}`);
      values.push(event_type);
      paramIndex++;
    }

    const res = await client.query(
      `SELECT id, name, event_type, description, cover_image_url, status, created_at, updated_at
       FROM packages
       WHERE ${conditions.join(' AND ')}
       ORDER BY created_at DESC, id DESC`,
      values,
    );
    return res.rows;
  },

  async deleteById(id, client = db) {
    const res = await client.query('DELETE FROM packages WHERE id = $1 RETURNING id', [id]);
    return res.rows[0] || null;
  },
};
