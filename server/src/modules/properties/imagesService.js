import { propertyImagesRepository } from './imagesRepository.js';
import { propertiesRepository } from './repository.js';
import { outboxRepository } from '../outbox/repository.js';
import { del, delByPrefix } from '../../infrastructure/redis/cache.js';
import { AppError } from '../../errors/AppError.js';
import {
  createListingImagesService,
  formatListingImage,
} from '../../infrastructure/s3/listingImagesService.js';

export function formatImage(image) {
  return formatListingImage(image, { ownerField: 'property_id' });
}

export const propertyImagesService = createListingImagesService({
  ownerField: 'property_id',
  notFoundCode: 'PROPERTY_NOT_FOUND',
  notFoundMessage: 'Property not found',
  forbiddenMessage: 'You do not own this property',
  pendingPrefix: 'uploads/pending',
  publicPrefix: 'properties',
  repo: propertyImagesRepository,
  async verifyOwnership(property, user, _tx, forbiddenMessage) {
    if (user.role !== 'ADMIN' && property.host_id !== user.id) {
      throw new AppError('FORBIDDEN', 403, forbiddenMessage);
    }
  },
  async afterMutation(propertyId) {
    await Promise.all([
      del(`cache:property:${propertyId}`),
      delByPrefix('cache:search:properties:'),
      delByPrefix('cache:search:search:properties:'),
    ]);

    const bumpedProperty = await propertiesRepository.bumpPropertyVersion(propertyId);
    await outboxRepository.createEvent({
      aggregateId: propertyId,
      eventType: 'property.updated',
      payload: {
        id: propertyId,
        hostId: bumpedProperty?.host_id,
        version: Number(bumpedProperty?.version || 1),
      },
    });
  },
});
