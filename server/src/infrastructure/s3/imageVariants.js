import sharp from 'sharp';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { env } from '../../config/env.js';

/**
 * Responsive WebP variant widths (Frontend V2 · Change #3).
 *
 * Documented S3 / MinIO key convention:
 *   Original image:   {prefix}/{entityId}/{imageId}.{ext}
 *   480w WebP:        {prefix}/{entityId}/{imageId}_w480.webp
 *   960w WebP:        {prefix}/{entityId}/{imageId}_w960.webp
 */
export const RESPONSIVE_WIDTHS = Object.freeze([480, 960]);

export function buildVariantKey(originalKey, width) {
  const dotIdx = originalKey.lastIndexOf('.');
  const stem = dotIdx > 0 ? originalKey.slice(0, dotIdx) : originalKey;
  return `${stem}_w${width}.webp`;
}

export function buildVariantUrlsFromKey(originalKey, baseUrl = env.MEDIA_PUBLIC_BASE_URL) {
  const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
  const map = {};
  for (const w of RESPONSIVE_WIDTHS) {
    map[`w${w}`] = `${cleanBase}/${buildVariantKey(originalKey, w)}`;
  }
  return map;
}

export function buildSrcSet(variants) {
  if (!variants || typeof variants !== 'object') return null;
  const parts = [];
  for (const w of RESPONSIVE_WIDTHS) {
    const url = variants[`w${w}`] || variants[String(w)];
    if (url) {
      parts.push(`${url} ${w}w`);
    }
  }
  return parts.length > 0 ? parts.join(', ') : null;
}

/**
 * Generates 480px and 960px wide WebP buffers plus natural width/height using sharp.
 * Skips variant generation cleanly for tiny synthetic images (< 4px, e.g. 1x1 test fixtures).
 */
export async function generateResponsiveWebpVariants(buffer) {
  try {
    const meta = await sharp(buffer).metadata();
    const width = Number(meta.width || 0);
    const height = Number(meta.height || 0);
    if (width < 4 || height < 4) {
      return { width: width || null, height: height || null, buffers: {} };
    }

    const entries = await Promise.all(
      RESPONSIVE_WIDTHS.map(async (targetWidth) => {
        const out = await sharp(buffer)
          .rotate()
          .resize({ width: targetWidth, withoutEnlargement: true })
          .webp({ quality: 78, effort: 4 })
          .toBuffer();
        return [`w${targetWidth}`, out];
      }),
    );

    return {
      width,
      height,
      buffers: Object.fromEntries(entries),
    };
  } catch {
    return { width: null, height: null, buffers: {} };
  }
}

/**
 * Uploads generated WebP variant buffers to S3/MinIO under the documented `_w480.webp` / `_w960.webp` keys.
 */
export async function uploadWebpVariantsToS3({
  originalKey,
  buffers,
  s3,
  bucket = env.S3_BUCKET,
  baseUrl = env.MEDIA_PUBLIC_BASE_URL,
}) {
  if (!buffers || Object.keys(buffers).length === 0) return {};

  const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
  const variants = {};
  const uploads = [];

  for (const w of RESPONSIVE_WIDTHS) {
    const buf = buffers[`w${w}`];
    if (!buf) continue;
    const key = buildVariantKey(originalKey, w);
    variants[`w${w}`] = `${cleanBase}/${key}`;
    if (s3) {
      uploads.push(
        s3
          .send(
            new PutObjectCommand({
              Bucket: bucket,
              Key: key,
              Body: buf,
              ContentType: 'image/webp',
              CacheControl: 'public, max-age=31536000, immutable',
            }),
          )
          .catch(() => {}),
      );
    }
  }

  await Promise.all(uploads);
  return variants;
}
