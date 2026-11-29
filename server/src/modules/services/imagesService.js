import { serviceImagesRepository } from './imagesRepository.js';
import { servicesRepository } from './repository.js';
import { providersService } from '../providers/service.js';
import { outboxRepository } from '../outbox/repository.js';
import { del, delByPrefix } from '../../infrastructure/redis/cache.js';
import { AppError } from '../../errors/AppError.js';
import {
  createListingImagesService,
  formatListingImage,
} from '../../infrastructure/s3/listingImagesService.js';

export function formatServiceImage(image) {
  return formatListingImage(image, { ownerField: 'service_id' });
}

export const serviceImagesService = createListingImagesService({
  ownerField: 'service_id',
  notFoundCode: 'SERVICE_NOT_FOUND',
  notFoundMessage: 'Service not found',
  forbiddenMessage: 'You do not own this service',
  pendingPrefix: 'uploads/pending/services',
  publicPrefix: 'services',
  repo: serviceImagesRepository,
  async verifyOwnership(service, user, tx, forbiddenMessage) {
    if (user.role === 'ADMIN') return;
    const provider = await providersService.getProviderByUserId(user.id, tx);
    if (!provider || service.provider_id !== provider.id) {
      throw new AppError('FORBIDDEN', 403, forbiddenMessage);
    }
  },
  async afterMutation(serviceId) {
    await Promise.all([
      del(`cache:service:${serviceId}`),
      delByPrefix('cache:search:services:'),
      delByPrefix('cache:search:search:services:'),
    ]);

    const bumpedService = await servicesRepository.bumpServiceVersion(serviceId);
    await outboxRepository.createEvent({
      aggregateId: serviceId,
      eventType: 'service.updated',
      payload: {
        id: serviceId,
        providerId: bumpedService?.provider_id,
        version: Number(bumpedService?.version || 1),
      },
    });
  },
});
