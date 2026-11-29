import { packagesRepository } from './repository.js';
import { servicesService } from '../services/service.js';
import { auditService } from '../admin/auditService.js';
import { withTx } from '../../infrastructure/postgres.js';
import { del } from '../../infrastructure/redis/cache.js';
import { AppError } from '../../errors/AppError.js';
import { getRequestId } from '../../middleware/requestLogger.js';
import { adminModerationActionsTotal } from '../../infrastructure/metrics/index.js';

function assertAdmin(actor) {
  if (!actor || actor.role !== 'ADMIN') {
    throw new AppError('FORBIDDEN', 403, 'Administrator privileges required');
  }
}

function formatPackageDto(pkg, pkgServices, serviceMap) {
  const services = pkgServices.map((ps) => {
    const svc = serviceMap.get(ps.service_id);
    return {
      service_id: ps.service_id,
      quantity: Number(ps.quantity),
      ...(svc
        ? {
            title: svc.title,
            description: svc.description,
            category: svc.category,
            kind: svc.kind,
            price_minor: Number(svc.price_minor),
            currency: svc.currency,
            duration_minutes: svc.duration_minutes ? Number(svc.duration_minutes) : null,
            capacity: svc.capacity ? Number(svc.capacity) : null,
            status: svc.status,
          }
        : {}),
    };
  });

  const totalAmountMinor = services.reduce(
    (sum, s) => sum + Number(s.price_minor || 0) * Number(s.quantity || 1),
    0,
  );
  const currency = services.find((s) => s.currency)?.currency || 'INR';

  return {
    id: pkg.id,
    name: pkg.name,
    event_type: pkg.event_type,
    description: pkg.description,
    cover_image_url: pkg.cover_image_url || null,
    status: pkg.status,
    total_amount_minor: totalAmountMinor,
    currency,
    services,
    created_at: pkg.created_at,
    updated_at: pkg.updated_at,
  };
}

async function validateAndResolveBundledServices(items, requireActive, client) {
  const serviceIds = items.map((i) => i.service_id);
  const foundServices = await servicesService.getServicesByIds(serviceIds, client);
  const serviceMap = new Map(foundServices.map((s) => [s.id, s]));

  const issues = [];
  const currencies = new Set();

  for (const item of items) {
    const svc = serviceMap.get(item.service_id);
    if (!svc) {
      issues.push({
        resource_type: 'SERVICE',
        resource_id: item.service_id,
        message: `Service ${item.service_id} not found`,
      });
      continue;
    }

    currencies.add(svc.currency);

    if (requireActive && svc.status !== 'ACTIVE') {
      issues.push({
        resource_type: 'SERVICE',
        resource_id: svc.id,
        title: svc.title,
        message: `Service "${svc.title}" is ${svc.status.toLowerCase()} and cannot be bundled into an active package`,
      });
    }

    if (svc.kind === 'capacity' && svc.capacity && item.quantity > svc.capacity) {
      issues.push({
        resource_type: 'SERVICE',
        resource_id: svc.id,
        title: svc.title,
        message: `Quantity (${item.quantity}) exceeds maximum capacity (${svc.capacity}) of service "${svc.title}"`,
      });
    }
  }

  if (currencies.size > 1) {
    issues.push({
      message: 'All services in a package must use the same currency',
    });
  }

  if (issues.length > 0) {
    throw new AppError('ITEM_INVALID', 422, 'One or more bundled services are invalid', { issues });
  }

  return serviceMap;
}

export const packagesService = {
  /**
   * Create a curated package (ADMIN only). No separate package price or discount.
   */
  async createPackage(data, actor) {
    assertAdmin(actor);
    const requestId = getRequestId();

    try {
      const pkg = await withTx(async (tx) => {
        const requireActive = data.status !== 'INACTIVE';
        const serviceMap = await validateAndResolveBundledServices(data.services, requireActive, tx);

        const created = await packagesRepository.createPackage(
          {
            name: data.name,
            eventType: data.event_type,
            description: data.description,
            coverImageUrl: data.cover_image_url ?? null,
            status: data.status || 'ACTIVE',
          },
          tx,
        );

        const pkgServices = await packagesRepository.replacePackageServices(
          created.id,
          data.services,
          tx,
        );

        const dto = formatPackageDto(created, pkgServices, serviceMap);

        await auditService.recordAction(
          {
            actor,
            action: 'PACKAGE_CREATE',
            entity: 'PACKAGE',
            entityId: created.id,
            beforeState: null,
            afterState: dto,
            reason: `Created curated package "${created.name}"`,
            requestId,
          },
          tx,
        );

        return dto;
      });

      adminModerationActionsTotal.inc({ action: 'PACKAGE_CREATE', outcome: 'success' });
      await del('cache:discover:home');
      return pkg;
    } catch (err) {
      adminModerationActionsTotal.inc({ action: 'PACKAGE_CREATE', outcome: 'failed' });
      throw err;
    }
  },

  /**
   * Update a curated package (ADMIN only).
   */
  async updatePackage(id, data, actor) {
    assertAdmin(actor);
    const requestId = getRequestId();

    try {
      const pkg = await withTx(async (tx) => {
        const existing = await packagesRepository.findByIdForUpdate(id, tx);
        if (!existing) {
          throw new AppError('PACKAGE_NOT_FOUND', 404, 'Package not found');
        }

        const prevServicesMap = await packagesRepository.findPackageServicesByPackageIds([id], tx);
        const existingItems = prevServicesMap.get(id) || [];
        const existingSvcMap = new Map(
          (
            await servicesService.getServicesByIds(
              existingItems.map((i) => i.service_id),
              tx,
            )
          ).map((s) => [s.id, s]),
        );
        const beforeState = formatPackageDto(existing, existingItems, existingSvcMap);

        const nextStatus = data.status ?? existing.status;
        const nextItems =
          data.services ??
          existingItems.map((ps) => ({
            service_id: ps.service_id,
            quantity: Number(ps.quantity),
          }));

        const nextServiceMap = await validateAndResolveBundledServices(
          nextItems,
          nextStatus === 'ACTIVE',
          tx,
        );

        const updated = await packagesRepository.updatePackage(id, data, tx);
        const updatedPkgServices = data.services
          ? await packagesRepository.replacePackageServices(id, data.services, tx)
          : existingItems;

        const afterState = formatPackageDto(updated, updatedPkgServices, nextServiceMap);

        await auditService.recordAction(
          {
            actor,
            action: 'PACKAGE_UPDATE',
            entity: 'PACKAGE',
            entityId: id,
            beforeState,
            afterState,
            reason: `Updated curated package "${updated.name}"`,
            requestId,
          },
          tx,
        );

        return afterState;
      });

      adminModerationActionsTotal.inc({ action: 'PACKAGE_UPDATE', outcome: 'success' });
      await del('cache:discover:home');
      return pkg;
    } catch (err) {
      adminModerationActionsTotal.inc({ action: 'PACKAGE_UPDATE', outcome: 'failed' });
      throw err;
    }
  },

  /**
   * Public paginated listing of packages whose own status is ACTIVE AND
   * every bundled service is currently ACTIVE.
   */
  async listPublicPackages({ event_type, page = 1, limit = 20 } = {}) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));

    const activePackages = await packagesRepository.listActivePackages({ event_type });
    if (activePackages.length === 0) {
      return {
        packages: [],
        pagination: {
          page: safePage,
          limit: safeLimit,
          total: 0,
          totalPages: 1,
          has_more: false,
        },
      };
    }

    const pkgIds = activePackages.map((p) => p.id);
    const pkgServicesMap = await packagesRepository.findPackageServicesByPackageIds(pkgIds);

    const allServiceIds = [];
    for (const list of pkgServicesMap.values()) {
      for (const item of list) {
        allServiceIds.push(item.service_id);
      }
    }
    const uniqueServiceIds = [...new Set(allServiceIds)];
    const serviceRows = await servicesService.getServicesByIds(uniqueServiceIds);
    const serviceMap = new Map(serviceRows.map((s) => [s.id, s]));

    const visiblePackages = [];
    for (const pkg of activePackages) {
      const psList = pkgServicesMap.get(pkg.id) || [];
      if (psList.length === 0) continue;
      const allActive = psList.every((ps) => {
        const svc = serviceMap.get(ps.service_id);
        return svc && svc.status === 'ACTIVE';
      });
      if (allActive) {
        visiblePackages.push(formatPackageDto(pkg, psList, serviceMap));
      }
    }

    const total = visiblePackages.length;
    const offset = (safePage - 1) * safeLimit;
    const paged = visiblePackages.slice(offset, offset + safeLimit);

    return {
      packages: paged,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.max(1, Math.ceil(total / safeLimit)),
        has_more: offset + paged.length < total,
      },
    };
  },

  /**
   * Public package detail: visible only if ACTIVE and ALL bundled services are ACTIVE.
   */
  async getPublicPackageById(id) {
    const pkg = await packagesRepository.findById(id);
    if (!pkg || pkg.status !== 'ACTIVE') {
      throw new AppError('PACKAGE_NOT_FOUND', 404, 'Package not found');
    }

    const pkgServicesMap = await packagesRepository.findPackageServicesByPackageIds([id]);
    const psList = pkgServicesMap.get(id) || [];
    if (psList.length === 0) {
      throw new AppError('PACKAGE_NOT_FOUND', 404, 'Package not found');
    }

    const serviceRows = await servicesService.getServicesByIds(psList.map((i) => i.service_id));
    const serviceMap = new Map(serviceRows.map((s) => [s.id, s]));

    const allActive = psList.every((ps) => {
      const svc = serviceMap.get(ps.service_id);
      return svc && svc.status === 'ACTIVE';
    });

    if (!allActive) {
      throw new AppError('PACKAGE_NOT_FOUND', 404, 'Package is unavailable because one or more services are inactive');
    }

    return formatPackageDto(pkg, psList, serviceMap);
  },

  /**
   * Expand a package for POST /orders (always reads PostgreSQL directly).
   * Returns package metadata and bundled service lines ({ service_id, quantity }).
   * Rejects missing or INACTIVE packages with 422 ITEM_INVALID naming the package.
   */
  async expandPackageForOrder(packageId) {
    const pkg = await packagesRepository.findById(packageId);
    if (!pkg) {
      throw new AppError('ITEM_INVALID', 422, 'Package not found', {
        issues: [
          {
            resource_type: 'PACKAGE',
            resource_id: packageId,
            message: `Package ${packageId} was not found`,
          },
        ],
      });
    }

    if (pkg.status !== 'ACTIVE') {
      throw new AppError('ITEM_INVALID', 422, `Package "${pkg.name}" is inactive`, {
        issues: [
          {
            resource_type: 'PACKAGE',
            resource_id: pkg.id,
            title: pkg.name,
            message: `Package "${pkg.name}" is currently ${pkg.status.toLowerCase()}`,
          },
        ],
      });
    }

    const pkgServicesMap = await packagesRepository.findPackageServicesByPackageIds([packageId]);
    const psList = pkgServicesMap.get(packageId) || [];
    if (psList.length === 0) {
      throw new AppError('ITEM_INVALID', 422, `Package "${pkg.name}" has no services`, {
        issues: [
          {
            resource_type: 'PACKAGE',
            resource_id: pkg.id,
            title: pkg.name,
            message: `Package "${pkg.name}" contains no bundled services`,
          },
        ],
      });
    }

    return {
      package: pkg,
      items: psList.map((ps) => ({
        service_id: ps.service_id,
        quantity: Number(ps.quantity),
      })),
    };
  },
};
