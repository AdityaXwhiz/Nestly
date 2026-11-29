import { ordersRepository } from './repository.js';
import { sagaOrchestrator } from './saga.js';
import { evaluateCancellationPolicy } from './cancellationPolicy.js';
import { propertiesService } from '../properties/service.js';
import { servicesService } from '../services/service.js';
import { eventsService } from '../events/service.js';
import { packagesService } from '../packages/service.js';
import { reservationsService } from '../reservations/service.js';
import { paymentsService } from '../payments/service.js';
import { usersService } from '../users/service.js';
import { withTx } from '../../infrastructure/postgres.js';
import { AppError } from '../../errors/AppError.js';
import { logger } from '../../middleware/requestLogger.js';
import { ordersTotal } from '../../infrastructure/metrics/index.js';

function formatMinorAmount(amountMinor, currency = 'INR') {
  const numeric = Number(amountMinor || 0);
  const major = numeric / 100;
  const hasSubunits = numeric % 100 !== 0;
  const locale = currency === 'INR' ? 'en-IN' : 'en-US';
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: hasSubunits ? 2 : 0,
      maximumFractionDigits: hasSubunits ? 2 : 0,
    }).format(major);
  } catch {
    return `${currency} ${hasSubunits ? major.toFixed(2) : Math.round(major)}`;
  }
}

function buildLineExplanation({ unit_price_minor, currency, quantity, pricing_unit }) {
  const unitFormatted = formatMinorAmount(unit_price_minor, currency);
  if (pricing_unit === 'PER_DAY') {
    return `${unitFormatted} × ${quantity} ${quantity === 1 ? 'day' : 'days'}`;
  }
  return `${unitFormatted} × ${quantity} ${quantity === 1 ? 'unit' : 'units'}`;
}

/**
 * Attach non-pricing visual display metadata (cover photo, city, provider name) and
 * server-computed integer line_total_minor to order items via service calls.
 * Preserves BR-04: never modifies snapshot title, unit_price_minor, quantity, or total_amount_minor.
 */
async function decorateOrderItemsWithDisplayMeta(itemsList) {
  const flatItems = itemsList.flat();
  const propertyIds = flatItems
    .filter((i) => i.resource_type === 'PROPERTY')
    .map((i) => i.resource_id);
  const serviceIds = flatItems
    .filter((i) => i.resource_type === 'SERVICE')
    .map((i) => i.resource_id);

  let propMap = new Map();
  let svcMap = new Map();
  try {
    [propMap, svcMap] = await Promise.all([
      propertiesService.getDisplayMetadataMap(propertyIds),
      servicesService.getDisplayMetadataMap(serviceIds),
    ]);
  } catch {
    // Non-fatal: immutable snapshot items still render cleanly without display metadata
  }

  return itemsList.map((items) =>
    items.map((item) => {
      const unitMinor = Number(item.unit_price_minor ?? 0);
      const qty = Number(item.quantity ?? 1);
      const lineTotalMinor = unitMinor * qty;

      if (item.resource_type === 'PROPERTY') {
        const meta = propMap.get(item.resource_id) || null;
        return {
          ...item,
          line_total_minor: lineTotalMinor,
          cover_image_url: meta?.cover_image_url || null,
          cover_image_srcset: meta?.cover_image_srcset || null,
          city: meta?.city || null,
          location: meta?.location || null,
        };
      }
      if (item.resource_type === 'SERVICE') {
        const meta = svcMap.get(item.resource_id) || null;
        return {
          ...item,
          line_total_minor: lineTotalMinor,
          cover_image_url: meta?.cover_image_url || null,
          cover_image_srcset: meta?.cover_image_srcset || null,
          category: meta?.category || null,
          service_kind: meta?.kind || null,
          provider_business_name: meta?.provider_business_name || null,
        };
      }
      return {
        ...item,
        line_total_minor: lineTotalMinor,
      };
    }),
  );
}

/**
 * Shared authoritative validation and pricing pass for both POST /orders/preview
 * and POST /orders. Reads directly from PostgreSQL (bypassing Redis cache).
 * Performs NO persistence, NO holds, and NO outbox writes.
 */
async function priceOrderDraft(data, user) {
  if (user.role !== 'CUSTOMER') {
    throw new AppError('FORBIDDEN', 403, 'Only customers may create or preview orders');
  }

  // 0. Verify saved event ownership if event_id is supplied
  if (data.event_id) {
    await eventsService.getEventForOrder(data.event_id, user);
  }

  // Expand optional package_id directly from PostgreSQL (throws 422 ITEM_INVALID if missing/inactive)
  const serviceSpecs = [];
  if (data.package_id) {
    const expanded = await packagesService.expandPackageForOrder(data.package_id);
    for (const pkgItem of expanded.items) {
      serviceSpecs.push({
        service_id: pkgItem.service_id,
        quantity: pkgItem.quantity,
        slot: data.package_service_slots?.[pkgItem.service_id] || null,
        fromPackage: true,
      });
    }
  }

  if (data.services && data.services.length > 0) {
    for (const s of data.services) {
      serviceSpecs.push({
        service_id: s.service_id,
        quantity: s.quantity,
        slot: s.slot || null,
        fromPackage: false,
      });
    }
  }

  const issues = [];
  let property = null;

  // 1. Validate property (if included)
  if (data.property_id) {
    try {
      property = await propertiesService.getPropertyById(data.property_id, { bypassCache: true });
      if (data.guest_count > property.capacity) {
        issues.push({
          resource_type: 'PROPERTY',
          resource_id: data.property_id,
          title: property.title,
          message: `Property "${property.title}": guest_count (${data.guest_count}) exceeds property capacity (${property.capacity})`,
        });
      }
    } catch (err) {
      const rawProp = await propertiesService.findPropertyInternal(data.property_id).catch(() => null);
      issues.push({
        resource_type: 'PROPERTY',
        resource_id: data.property_id,
        ...(rawProp ? { title: rawProp.title } : {}),
        message: rawProp
          ? `Property "${rawProp.title}" is ${rawProp.status.toLowerCase()} and unavailable`
          : err.message || 'Property not found or not active',
      });
    }
  }

  // 2. Validate expanded package services and explicit service lines (from PostgreSQL)
  const validatedServiceLines = [];
  const seenServiceSlotKeys = new Set();

  for (const item of serviceSpecs) {
    try {
      const service = await servicesService.getServiceById(item.service_id, { bypassCache: true });

      let resolvedSlot = item.slot || null;
      if (service.kind === 'capacity') {
        if (!resolvedSlot && item.fromPackage) {
          resolvedSlot = data.during.start.slice(0, 10);
        }
        if (!resolvedSlot) {
          issues.push({
            resource_type: 'SERVICE',
            resource_id: item.service_id,
            title: service.title,
            message: `Slot identifier is required for capacity-based service "${service.title}"`,
          });
        } else {
          if (service.capacity && item.quantity > service.capacity) {
            issues.push({
              resource_type: 'SERVICE',
              resource_id: item.service_id,
              title: service.title,
              message: `Service "${service.title}" requested quantity (${item.quantity}) exceeds capacity (${service.capacity})`,
            });
          } else if (item.fromPackage) {
            const capRow = await reservationsService.getServiceSlotAvailability(service.id, resolvedSlot);
            if (capRow && Number(capRow.reserved) + item.quantity > Number(capRow.capacity)) {
              const remaining = Math.max(0, Number(capRow.capacity) - Number(capRow.reserved));
              issues.push({
                resource_type: 'SERVICE',
                resource_id: service.id,
                title: service.title,
                message: `Service "${service.title}" is full for slot ${resolvedSlot} (remaining capacity: ${remaining})`,
              });
            }
          }
        }
      }

      const dedupeKey = `${service.id}:${resolvedSlot || ''}`;
      if (seenServiceSlotKeys.has(dedupeKey)) {
        issues.push({
          resource_type: 'SERVICE',
          resource_id: service.id,
          title: service.title,
          message: `Duplicate service line for "${service.title}"${resolvedSlot ? ` on slot ${resolvedSlot}` : ''}`,
        });
      }
      seenServiceSlotKeys.add(dedupeKey);

      validatedServiceLines.push({
        service,
        quantity: item.quantity,
        slot: resolvedSlot,
        fromPackage: item.fromPackage,
      });
    } catch (err) {
      const rawSvc = await servicesService.findServiceInternal(item.service_id).catch(() => null);
      issues.push({
        resource_type: 'SERVICE',
        resource_id: item.service_id,
        ...(rawSvc ? { title: rawSvc.title } : {}),
        message: rawSvc
          ? `Service "${rawSvc.title}" is ${rawSvc.status.toLowerCase()} and unavailable`
          : err.message || 'Service not found or not active',
      });
    }
  }

  // 3. Verify single uniform currency across all items
  const allCurrencies = [];
  if (property) allCurrencies.push(property.currency);
  for (const line of validatedServiceLines) {
    allCurrencies.push(line.service.currency);
  }
  if (new Set(allCurrencies).size > 1) {
    issues.push({
      message: 'All items in an order must share the same currency',
    });
  }

  // Reject with 422 if any validation failed
  if (issues.length > 0) {
    throw new AppError('ITEM_INVALID', 422, 'One or more items in the order are invalid', { issues });
  }

  // 4. Calculate duration and build authoritative snapshots
  const startMs = new Date(data.during.start).getTime();
  const endMs = new Date(data.during.end).getTime();
  const durationDays = Math.max(1, Math.ceil((endMs - startMs) / (1000 * 60 * 60 * 24)));
  const duringRange = `[${data.during.start}, ${data.during.end})`;

  const persistItems = [];
  const previewItems = [];

  if (property) {
    const unitPriceMinor = Number(property.pricing_minor);
    const lineTotalMinor = unitPriceMinor * durationDays;
    const itemBase = {
      resource_type: 'PROPERTY',
      resource_id: property.id,
      quantity: durationDays,
      unit_price_minor: unitPriceMinor,
      currency: property.currency,
      title: property.title,
      slot: null,
      pricing_unit: 'PER_DAY',
    };
    persistItems.push(itemBase);
    previewItems.push({
      ...itemBase,
      line_total_minor: lineTotalMinor,
      provider_id: null,
      provider_business_name: null,
      from_package: false,
      explanation: buildLineExplanation(itemBase),
    });
  }

  for (const line of validatedServiceLines) {
    const unitPriceMinor = Number(line.service.price_minor);
    const lineTotalMinor = unitPriceMinor * line.quantity;
    const itemBase = {
      resource_type: 'SERVICE',
      resource_id: line.service.id,
      quantity: line.quantity,
      unit_price_minor: unitPriceMinor,
      currency: line.service.currency,
      title: line.service.title,
      slot: line.slot || null,
      pricing_unit: 'PER_UNIT',
    };
    persistItems.push(itemBase);
    previewItems.push({
      ...itemBase,
      line_total_minor: lineTotalMinor,
      provider_id: line.service.provider_id || null,
      provider_business_name: line.service.provider_business_name || null,
      category: line.service.category || null,
      kind: line.service.kind || null,
      from_package: Boolean(line.fromPackage),
      explanation: buildLineExplanation(itemBase),
    });
  }

  const totalAmountMinor = persistItems.reduce(
    (sum, it) => sum + it.unit_price_minor * it.quantity,
    0,
  );
  const currency = persistItems[0].currency;

  return {
    durationDays,
    duringRange,
    persistItems,
    previewItems,
    totalAmountMinor,
    currency,
  };
}

export const ordersService = {
  /**
   * Authoritative server-side price preview (POST /api/v1/orders/preview).
   * Uses the exact same validation and pricing logic as createOrder, with zero persistence or holds.
   */
  async previewOrder(data, user) {
    const priced = await priceOrderDraft(data, user);

    return {
      currency: priced.currency,
      duration_days: priced.durationDays,
      guest_count: data.guest_count,
      during: data.during,
      package_id: data.package_id || null,
      items: priced.previewItems,
      total_amount_minor: priced.totalAmountMinor,
      indicative: true,
      server_time: new Date().toISOString(),
    };
  },

  /**
   * Create a composite order with price snapshots.
   * Reads prices directly from PostgreSQL (bypassing Redis cache).
   * Validates all items in a single pass (returning 422 ITEM_INVALID on any failure).
   * Calculates duration in days and computes total amount authoritatively on the server.
   * Executes order and item insertions inside a single DB transaction.
   */
  async createOrder(data, user) {
    const priced = await priceOrderDraft(data, user);

    // Atomic single transaction insert
    const createdOrder = await withTx(async (tx) => {
      return ordersRepository.createOrderWithItems(
        {
          userId: user.id,
          status: 'PENDING',
          totalAmountMinor: priced.totalAmountMinor,
          currency: priced.currency,
          during: priced.duringRange,
          guestCount: data.guest_count,
          eventId: data.event_id || null,
          packageId: data.package_id || null,
          items: priced.persistItems,
        },
        tx,
      );
    });

    ordersTotal.inc({ status: 'created' });

    return {
      ...createdOrder,
      server_time: new Date().toISOString(),
    };
  },

  /**
   * Get an order by ID.
   * Enforces customer ownership or ADMIN access.
   * Reads from orders and order_items only; never joins live catalog tables (BR-04).
   * Includes latest payment status and server_time (Change #1 & Change #2).
   */
  async getOrderById(id, user) {
    const order = await ordersRepository.findById(id);
    if (!order) {
      throw new AppError('ORDER_NOT_FOUND', 404, 'Order not found');
    }

    if (order.user_id !== user.id && user.role !== 'ADMIN') {
      throw new AppError('FORBIDDEN', 403, 'You do not have permission to view this order');
    }

    const items = await ordersRepository.findItemsByOrderId(order.id);
    let enrichedItems = items;
    if (order.status === 'CONFIRMED' && items.length > 0 && user?.role === 'CUSTOMER') {
      try {
        const { reviewsService } = await import('../reviews/service.js');
        const reviewsMap = await reviewsService.getOwnerReviewsByOrderItemIds(
          order.user_id,
          items.map((item) => item.id),
        );
        enrichedItems = items.map((item) => ({
          ...item,
          review: reviewsMap.get(item.id) || null,
        }));
      } catch {
        // Ignore if reviews lookup unavailable
      }
    }

    const [decoratedItems] = await decorateOrderItemsWithDisplayMeta([enrichedItems]);
    const propItem = decoratedItems.find((i) => i.resource_type === 'PROPERTY') || null;

    let payment = null;
    try {
      payment = await paymentsService.getLatestPaymentForOrder(order.id);
    } catch {
      // payments module optional or error
    }

    return {
      ...order,
      items: decoratedItems,
      cover_image_url: propItem?.cover_image_url || null,
      property_city: propItem?.city || null,
      property_location: propItem?.location || null,
      payment,
      server_time: new Date().toISOString(),
    };
  },

  /**
   * List orders paginated, newest first.
   * CUSTOMER sees own orders only; ADMIN sees all orders and can filter by status/date range.
   */
  async listOrders(query = {}, user) {
    const page = Number(query.page || 1);
    const limit = Math.min(Number(query.limit || 20), 50);
    const offset = (page - 1) * limit;

    const isAdmin = user.role === 'ADMIN';
    const filterUserId = isAdmin ? null : user.id;

    const { orders, total } = await ordersRepository.listOrders({
      userId: filterUserId,
      status: isAdmin ? query.status || null : null,
      from: isAdmin ? query.from || null : null,
      to: isAdmin ? query.to || null : null,
      limit,
      offset,
    });

    const rawItemsAndPayments = await Promise.all(
      orders.map(async (o) => {
        const items = await ordersRepository.findItemsByOrderId(o.id);
        let payment = null;
        try {
          payment = await paymentsService.getLatestPaymentForOrder(o.id);
        } catch {
          // ignore
        }
        return { order: o, items, payment };
      }),
    );

    const decoratedItemLists = await decorateOrderItemsWithDisplayMeta(
      rawItemsAndPayments.map((r) => r.items),
    );

    const enrichedOrders = rawItemsAndPayments.map(({ order: o, payment }, idx) => {
      const items = decoratedItemLists[idx] || [];
      const propItem = items.find((i) => i.resource_type === 'PROPERTY') || null;
      return {
        ...o,
        items,
        cover_image_url: propItem?.cover_image_url || null,
        property_city: propItem?.city || null,
        property_location: propItem?.location || null,
        payment,
        refunds: payment?.refunds || [],
      };
    });

    return {
      orders: enrichedOrders,
      pagination: {
        page,
        limit,
        total,
        has_more: offset + orders.length < total,
      },
      server_time: new Date().toISOString(),
    };
  },

  /**
   * Place an order on hold via persisted Saga Orchestrator.
   * Steps: 1 hold property, 2 hold each service, with backward compensation on failure.
   */
  async holdOrder(id, user) {
    return sagaOrchestrator.executeHold(id, user);
  },

  /**
   * Server-calculated cancellation preview (BR-07, D-1). Client never computes refunds.
   */
  async getCancellationPreview(id, user, { now = new Date() } = {}) {
    const order = await ordersRepository.findById(id);
    if (!order) {
      throw new AppError('ORDER_NOT_FOUND', 404, 'Order not found');
    }

    if (order.user_id !== user.id && user.role !== 'ADMIN') {
      throw new AppError('FORBIDDEN', 403, 'You do not have permission to view cancellation preview for this order');
    }

    const preview = evaluateCancellationPolicy({
      order,
      userRole: user.role,
      now,
    });

    if (order.status === 'HELD') {
      const payment = await paymentsService.getLatestPaymentForOrder(order.id).catch(() => null);
      if (payment && ['CREATED', 'PENDING', 'PROCESSING'].includes(payment.status)) {
        return {
          ...preview,
          cancellable: false,
          reason_code: 'PAYMENT_IN_PROGRESS',
        };
      }
    }

    return preview;
  },

  /**
   * Cancel an order using state-based idempotency and forward-only Saga orchestration.
   */
  async cancelOrder(id, user, options = {}) {
    return sagaOrchestrator.executeCancel(id, user, options);
  },

  /**
   * Resumes finalization of a CANCELLING order once a pending refund succeeds.
   */
  async completeCancellationAfterRefund(orderId) {
    return sagaOrchestrator.driveCancellationForward(orderId);
  },

  // ------------------ Saga Hooks for Payments Module (Change #6) ------------------

  async onPaymentInitiated(orderId, client = undefined) {
    return sagaOrchestrator.onPaymentInitiated(orderId, client);
  },

  async onPaymentSucceededBeforeConfirm(orderId, client = undefined) {
    return sagaOrchestrator.onPaymentSucceededBeforeConfirm(orderId, client);
  },

  async onBookingConfirmed(orderId, client = undefined) {
    return sagaOrchestrator.onBookingConfirmed(orderId, client);
  },

  async onBookingRefundRequired(orderId, client = undefined) {
    return sagaOrchestrator.onBookingRefundRequired(orderId, client);
  },

  async onPaymentFailed(orderId, client = undefined) {
    return sagaOrchestrator.onPaymentFailed(orderId, client);
  },

  /**
   * Internal service method for cross-module orchestration (e.g. Payments).
   */
  async getOrderInternal(id, client = undefined) {
    const order = await ordersRepository.findById(id, client);
    if (!order) {
      throw new AppError('ORDER_NOT_FOUND', 404, 'Order not found');
    }
    const items = await ordersRepository.findItemsByOrderId(order.id, client);
    return {
      ...order,
      items,
    };
  },

  /**
   * Locking order lookup (SELECT ... FOR UPDATE) for payment & cancellation concurrency serialization (Change #2).
   */
  async getOrderForUpdate(id, client) {
    const order = await ordersRepository.findByIdForUpdate(id, client);
    if (!order) {
      throw new AppError('ORDER_NOT_FOUND', 404, 'Order not found');
    }
    const items = await ordersRepository.findItemsByOrderId(order.id, client);
    return {
      ...order,
      items,
    };
  },

  /**
   * Non-throwing locking order lookup for webhook late-capture protection (Change #1).
   */
  async findOrderForUpdateInternal(id, client) {
    return ordersRepository.findByIdForUpdate(id, client);
  },

  /**
   * Non-throwing internal lookup for async consumers (returns null if missing, Change #6).
   */
  async findOrderInternal(id, client = undefined) {
    const order = await ordersRepository.findById(id, client);
    if (!order) {
      return null;
    }
    const items = await ordersRepository.findItemsByOrderId(order.id, client);
    return {
      ...order,
      items,
    };
  },

  /**
   * Guarded update of order status across module boundaries.
   */
  async updateOrderStatus(id, fromStatus, toStatus, client = undefined) {
    const updated = await ordersRepository.updateStatusGuarded(id, fromStatus, toStatus, {}, client);
    if (updated && (toStatus === 'CONFIRMED' || toStatus === 'FAILED')) {
      ordersTotal.inc({ status: toStatus.toLowerCase() });
    }
    return updated;
  },

  /**
   * Read an order item and lock its parent order row across module boundaries for review checks.
   */
  async getOrderItemForReview(orderItemId, client = undefined) {
    return ordersRepository.findOrderItemWithOrderForReview(orderItemId, client);
  },

  async listOrdersForResourceOwner({
    resourceType,
    resourceIds,
    status = null,
    page = 1,
    limit = 20,
  }) {
    const safePage = Math.max(Number(page) || 1, 1);
    const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 50);
    const offset = (safePage - 1) * safeLimit;

    const { orders, total, itemsByOrderId } = await ordersRepository.listOrdersByResourceOwner({
      resourceType,
      resourceIds,
      status,
      limit: safeLimit,
      offset,
    });

    const customerNames = await usersService.getReviewerFirstNamesMap(
      orders.map((o) => o.user_id),
    );

    const formatted = orders.map((order) => {
      const ownerItems = itemsByOrderId.get(order.id) || [];
      const ownerSubtotalMinor = ownerItems.reduce(
        (sum, item) => sum + Number(item.unit_price_minor) * Number(item.quantity),
        0,
      );
      return {
        id: order.id,
        status: order.status,
        during: order.during,
        guest_count: Number(order.guest_count || 1),
        currency: ownerItems[0]?.currency || order.currency,
        owner_subtotal_minor: ownerSubtotalMinor,
        customer_name: customerNames.get(order.user_id) || 'Verified Guest',
        items: ownerItems,
        cancellation_reason: order.cancellation_reason || null,
        cancellation_tier: order.cancellation_tier || null,
        cancelled_at: order.cancelled_at || null,
        created_at: order.created_at,
        updated_at: order.updated_at,
      };
    });

    return {
      orders: formatted,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        has_more: offset + formatted.length < total,
      },
    };
  },

  async getOwnerOrderStats({ resourceType, resourceIds }) {
    return ordersRepository.getOwnerOrderStats({ resourceType, resourceIds });
  },
};
