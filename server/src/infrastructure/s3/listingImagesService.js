import crypto from 'node:crypto';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { s3Service } from './s3Service.js';
import { s3Client } from './client.js';
import {
  buildSrcSet,
  generateResponsiveWebpVariants,
  uploadWebpVariantsToS3,
} from './imageVariants.js';
import { withTx } from '../postgres.js';
import { AppError } from '../../errors/AppError.js';
import { logger } from '../../middleware/requestLogger.js';
import { env } from '../../config/env.js';

export function getImageExtension(contentType) {
  switch (contentType) {
    case 'image/jpeg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    default:
      return 'bin';
  }
}

export function formatListingImage(image, { ownerField }) {
  const publicUrl = image.url || `${env.MEDIA_PUBLIC_BASE_URL}/${image.key}`;
  const variants = image.variants && typeof image.variants === 'object' ? image.variants : {};
  const srcset = buildSrcSet(variants);
  return {
    id: image.id,
    [ownerField]: image[ownerField],
    key: image.key,
    url: publicUrl,
    width: image.width ? Number(image.width) : 960,
    height: image.height ? Number(image.height) : 640,
    variants,
    srcset,
    status: image.status,
    content_type: image.content_type,
    size_bytes: Number(image.size_bytes),
    sort_order: Number(image.sort_order),
    is_cover: Boolean(image.is_cover),
    created_at: image.created_at,
  };
}

/**
 * Shared two-prefix upload, confirm, reorder, cover selection, delete, and orphan-sweep
 * orchestrator parameterized per listing module (properties vs services).
 */
export function createListingImagesService({
  ownerField,
  notFoundCode,
  notFoundMessage,
  forbiddenMessage,
  pendingPrefix,
  publicPrefix,
  repo,
  verifyOwnership,
  afterMutation,
}) {
  const formatImage = (img) => formatListingImage(img, { ownerField });

  return {
    formatImage,

    async requestUploadUrl(entityId, input, user) {
      const contentType = input.content_type || input.contentType;
      const sizeBytes = input.size_bytes ?? input.sizeBytes;

      return withTx(async (tx) => {
        const entity = await repo.lockEntityForUpdate(entityId, tx);
        if (!entity) {
          throw new AppError(notFoundCode, 404, notFoundMessage);
        }

        await verifyOwnership(entity, user, tx, forbiddenMessage);

        const activeCount = await repo.countActiveImages(entityId, tx);
        if (activeCount >= 10) {
          throw new AppError(
            'IMAGE_LIMIT_EXCEEDED',
            400,
            'Listing already has the maximum allowed 10 images',
          );
        }

        const sortOrder = await repo.getNextSortOrder(entityId, tx);
        const ext = getImageExtension(contentType);
        const imageId = crypto.randomUUID();
        const pendingKey = `${pendingPrefix}/${entityId}/${imageId}.${ext}`;

        const pendingRow = await repo.createPendingImage(
          {
            entityId,
            key: pendingKey,
            contentType,
            sizeBytes,
            sortOrder,
          },
          tx,
        );

        const uploadUrl = await s3Service.createPresignedUploadUrl({
          key: pendingKey,
          contentType,
          sizeBytes,
          expiresInSeconds: 300,
        });

        return {
          image_id: pendingRow.id,
          upload_url: uploadUrl,
          key: pendingKey,
          expires_in_seconds: 300,
        };
      });
    },

    async confirmImageUpload(entityId, imageId, user) {
      const entity = await repo.findEntityById(entityId);
      if (!entity) {
        throw new AppError(notFoundCode, 404, notFoundMessage);
      }

      await verifyOwnership(entity, user, undefined, forbiddenMessage);

      const image = await repo.findById(imageId, entityId);
      if (!image) {
        throw new AppError('IMAGE_NOT_FOUND', 404, 'Image record not found');
      }

      if (image.status === 'READY') {
        return { image: formatImage(image) };
      }

      if (image.status === 'FAILED') {
        throw new AppError('IMAGE_CONFIRM_FAILED', 409, 'Image upload has failed and cannot be confirmed');
      }

      try {
        await s3Service.verifyUploadedObject({
          key: image.key,
          expectedContentType: image.content_type,
          expectedSizeBytes: image.size_bytes,
        });
      } catch (err) {
        await s3Service.deleteObject({ key: image.key }).catch((delErr) => {
          logger.warn({ delErr, key: image.key }, 'Failed to delete invalid pending object');
        });
        await repo.deleteById(image.id);
        throw err;
      }

      const ext = getImageExtension(image.content_type);
      const publicKey = `${publicPrefix}/${entityId}/${image.id}.${ext}`;
      const publicUrl = `${env.MEDIA_PUBLIC_BASE_URL}/${publicKey}`;

      await s3Service.promotePendingToPublic({
        pendingKey: image.key,
        publicKey,
        contentType: image.content_type,
      });

      // Best-effort responsive WebP variants (480w / 960w) via sharp
      let imgWidth = null;
      let imgHeight = null;
      let imgVariants = {};
      try {
        const objRes = await s3Client.send(
          new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: publicKey }),
        );
        const chunks = [];
        for await (const chunk of objRes.Body) {
          chunks.push(chunk);
        }
        const rawBuf = Buffer.concat(chunks);
        const generated = await generateResponsiveWebpVariants(rawBuf);
        imgWidth = generated.width;
        imgHeight = generated.height;
        imgVariants = await uploadWebpVariantsToS3({
          originalKey: publicKey,
          buffers: generated.buffers,
          s3: s3Client,
        });
      } catch (varErr) {
        logger.warn({ err: varErr?.message, publicKey }, 'Skipping responsive variant generation');
      }

      const readyRow = await withTx(async (tx) => {
        await repo.lockEntityForUpdate(entityId, tx);
        const marked = await repo.markReady(image.id, {
          publicKey,
          publicUrl,
          width: imgWidth,
          height: imgHeight,
          variants: imgVariants,
        }, tx);
        if (!marked) return null;

        const hasCover = await repo.hasCoverImage(entityId, tx);
        if (!hasCover) {
          return (await repo.setCoverImage(entityId, marked.id, tx)) || marked;
        }
        return marked;
      });

      if (!readyRow) {
        const rechecked = await repo.findById(image.id, entityId);
        if (rechecked?.status === 'READY') {
          return { image: formatImage(rechecked) };
        }
        throw new AppError('IMAGE_CONFIRM_CONFLICT', 409, 'Concurrent confirm detected');
      }

      await afterMutation(entityId);
      return { image: formatImage(readyRow) };
    },

    async reorderImages(entityId, imageIds, user) {
      const images = await withTx(async (tx) => {
        const entity = await repo.lockEntityForUpdate(entityId, tx);
        if (!entity) {
          throw new AppError(notFoundCode, 404, notFoundMessage);
        }

        await verifyOwnership(entity, user, tx, forbiddenMessage);

        const readyImages = await repo.listReadyByEntityId(entityId, tx);
        const readyIds = readyImages.map((img) => img.id);

        if (readyIds.length !== imageIds.length) {
          throw new AppError(
            'VALIDATION_ERROR',
            400,
            'image_ids must include all READY images for this listing once',
          );
        }

        const uniqueRequested = new Set(imageIds);
        if (uniqueRequested.size !== readyIds.length || !readyIds.every((id) => uniqueRequested.has(id))) {
          throw new AppError(
            'VALIDATION_ERROR',
            400,
            'image_ids must match the exact set of READY image IDs belonging to this listing',
          );
        }

        await repo.updateSortOrders(entityId, imageIds, tx);
        return repo.listReadyByEntityId(entityId, tx);
      });

      await afterMutation(entityId);
      return { images: images.map(formatImage) };
    },

    async setCoverImage(entityId, imageId, user) {
      const result = await withTx(async (tx) => {
        const entity = await repo.lockEntityForUpdate(entityId, tx);
        if (!entity) {
          throw new AppError(notFoundCode, 404, notFoundMessage);
        }

        await verifyOwnership(entity, user, tx, forbiddenMessage);

        const target = await repo.findById(imageId, entityId, tx);
        if (!target) {
          throw new AppError('IMAGE_NOT_FOUND', 404, 'Image not found');
        }
        if (target.status !== 'READY') {
          throw new AppError('IMAGE_NOT_READY', 409, 'Only confirmed READY images can be set as cover');
        }

        const coverRow = await repo.setCoverImage(entityId, imageId, tx);
        const allImages = await repo.listReadyByEntityId(entityId, tx);
        return {
          image: coverRow,
          images: allImages,
        };
      });

      await afterMutation(entityId);
      return {
        image: formatImage(result.image),
        images: result.images.map(formatImage),
      };
    },

    async deleteImage(entityId, imageId, user) {
      const deletedImage = await withTx(async (tx) => {
        const entity = await repo.lockEntityForUpdate(entityId, tx);
        if (!entity) {
          throw new AppError(notFoundCode, 404, notFoundMessage);
        }

        await verifyOwnership(entity, user, tx, forbiddenMessage);

        const image = await repo.findById(imageId, entityId, tx);
        if (!image) {
          throw new AppError('IMAGE_NOT_FOUND', 404, 'Image not found');
        }

        await repo.deleteById(imageId, tx);

        if (image.is_cover) {
          const remaining = await repo.listReadyByEntityId(entityId, tx);
          if (remaining.length > 0) {
            await repo.setCoverImage(entityId, remaining[0].id, tx);
          }
        }

        return image;
      });

      await afterMutation(entityId);

      try {
        await s3Service.deleteObject({ key: deletedImage.key });
      } catch (err) {
        logger.error({ err, key: deletedImage.key }, 'Failed to delete S3 object after deleting DB row');
      }

      return { success: true };
    },

    async sweepOrphanedPendingImages({ olderThanHours = 24, limit = 100 } = {}) {
      const orphans = await repo.findOrphanedPending(olderThanHours, limit);
      let deletedCount = 0;

      for (const orphan of orphans) {
        try {
          await s3Service.deleteObject({ key: orphan.key }).catch(() => {});
          await repo.deleteById(orphan.id);
          deletedCount += 1;
        } catch (err) {
          logger.error({ err, orphanId: orphan.id }, 'Error sweeping orphaned pending image');
        }
      }

      return deletedCount;
    },
  };
}
