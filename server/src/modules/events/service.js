import { eventsRepository } from './repository.js';
import { AppError } from '../../errors/AppError.js';

function assertCustomer(user) {
  if (!user || user.role !== 'CUSTOMER') {
    throw new AppError('FORBIDDEN', 403, 'Only customers can manage event plans');
  }
}

function formatEvent(row) {
  if (!row) return null;
  return {
    id: row.id,
    customer_id: row.customer_id,
    name: row.name,
    event_type: row.event_type,
    during: {
      start: row.start_at instanceof Date ? row.start_at.toISOString() : row.start_at,
      end: row.end_at instanceof Date ? row.end_at.toISOString() : row.end_at,
    },
    guest_count: Number(row.guest_count),
    notes: row.notes ?? null,
    status: row.status,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export const eventsService = {
  async createEvent(data, user) {
    assertCustomer(user);

    const during = `[${data.during.start},${data.during.end})`;
    const created = await eventsRepository.createEvent({
      customerId: user.id,
      name: data.name,
      eventType: data.event_type,
      during,
      guestCount: data.guest_count,
      notes: data.notes ?? null,
      status: data.status || 'PLANNED',
    });

    return formatEvent(created);
  },

  async listMyEvents(query = {}, user) {
    assertCustomer(user);

    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(query.limit) || 20));
    const offset = (page - 1) * limit;

    const { rows, total } = await eventsRepository.listByCustomerId(user.id, {
      event_type: query.event_type,
      status: query.status,
      limit,
      offset,
    });

    return {
      events: rows.map(formatEvent),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
        has_more: offset + rows.length < total,
      },
    };
  },

  async getEventById(id, user) {
    assertCustomer(user);

    const existing = await eventsRepository.findById(id);
    if (!existing) {
      throw new AppError('EVENT_NOT_FOUND', 404, 'Event plan not found');
    }

    if (existing.customer_id !== user.id) {
      throw new AppError('FORBIDDEN', 403, 'You do not have permission to access this event plan');
    }

    return formatEvent(existing);
  },

  async updateEvent(id, data, user) {
    assertCustomer(user);

    const existing = await eventsRepository.findById(id);
    if (!existing) {
      throw new AppError('EVENT_NOT_FOUND', 404, 'Event plan not found');
    }

    if (existing.customer_id !== user.id) {
      throw new AppError('FORBIDDEN', 403, 'You do not have permission to update this event plan');
    }

    const fields = {
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.event_type !== undefined ? { event_type: data.event_type } : {}),
      ...(data.guest_count !== undefined ? { guest_count: data.guest_count } : {}),
      ...(data.notes !== undefined ? { notes: data.notes } : {}),
      ...(data.status !== undefined ? { status: data.status } : {}),
      ...(data.during !== undefined
        ? { duringRange: `[${data.during.start},${data.during.end})` }
        : {}),
    };

    const updated = await eventsRepository.updateEvent(id, fields);
    return formatEvent(updated);
  },

  async deleteEvent(id, user) {
    assertCustomer(user);

    const existing = await eventsRepository.findById(id);
    if (!existing) {
      throw new AppError('EVENT_NOT_FOUND', 404, 'Event plan not found');
    }

    if (existing.customer_id !== user.id) {
      throw new AppError('FORBIDDEN', 403, 'You do not have permission to delete this event plan');
    }

    await eventsRepository.deleteById(id);
    return { deleted: true, id };
  },

  /**
   * Cross-module check used by ordersService when POST /orders supplies event_id.
   * Enforces ownership (403 FORBIDDEN) and existence (422 ITEM_INVALID).
   */
  async getEventForOrder(eventId, user) {
    const existing = await eventsRepository.findById(eventId);
    if (!existing) {
      throw new AppError('ITEM_INVALID', 422, 'Referenced event plan was not found', {
        issues: [
          {
            resource_type: 'EVENT',
            resource_id: eventId,
            message: `Event plan ${eventId} was not found`,
          },
        ],
      });
    }

    if (existing.customer_id !== user.id) {
      throw new AppError('FORBIDDEN', 403, 'You do not have permission to use this event plan');
    }

    return formatEvent(existing);
  },
};
