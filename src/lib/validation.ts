import { z } from 'zod';

export const itemConditionSchema = z.enum([
  'new',
  'open_box',
  'like_new',
  'good',
  'fair',
  'for_parts',
]);

export const itemStatusSchema = z.enum([
  'captured',
  'enriched',
  'needs_review',
  'ready',
  'listed',
  'sold',
]);

export const pinLoginSchema = z.object({
  pin: z.string().trim().min(1, 'Enter your PIN').max(64),
});

export function validateHttpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

export const MAX_PHOTOS_PER_ITEM = 12;
export const MAX_SINGLE_PHOTO_BYTES = 10 * 1024 * 1024; // 10 MB after compression (or raw HEIC fallback)

export function mimeToExtension(mimeType: string): string {
  switch (mimeType) {
    case 'image/jpeg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    case 'image/heic':
      return 'heic';
    case 'image/heif':
      return 'heif';
    default:
      return 'jpg';
  }
}
