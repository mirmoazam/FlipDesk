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

const TRACKING_QUERY_PREFIXES = ['utm_', 'pd_rd_', 'pf_rd_', 'ref_'];
const TRACKING_QUERY_KEYS = new Set([
  'ref',
  'tag',
  'smid',
  'psc',
  'th',
  'qid',
  'sr',
  'linkcode',
  'camp',
  'creative',
  'creativeasin',
  'keywords',
  'dib',
  'dib_tag',
  'sprefix',
  'crid',
  'fbclid',
  'gclid',
]);

/**
 * Extracts a 10-character Amazon ASIN from common Amazon product URL shapes.
 */
export function extractAmazonAsin(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase();
    if (!/(^|\.)amazon\./.test(host)) {
      return null;
    }
    const match = parsed.pathname.match(
      /\/(?:dp|gp\/product|gp\/aw\/d|product)\/([A-Z0-9]{10})(?:[/?]|$)/i
    );
    return match ? match[1].toUpperCase() : null;
  } catch {
    return null;
  }
}

/**
 * Normalizes a URL for deduplication (strips hash, trailing slash, tracking params).
 */
export function normalizeUrlForMatch(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    // Drop Amazon trailing /ref=... segment for clean matching
    let path = parsed.pathname.replace(/\/ref=[^/]*.*$/i, '').replace(/\/+$/, '');
    if (!path) path = '/';

    const keptParams: Array<[string, string]> = [];
    parsed.searchParams.forEach((value, key) => {
      const k = key.toLowerCase();
      if (
        TRACKING_QUERY_KEYS.has(k) ||
        TRACKING_QUERY_PREFIXES.some((prefix) => k.startsWith(prefix))
      ) {
        return;
      }
      keptParams.push([k, value]);
    });
    keptParams.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
    const query = keptParams.length
      ? `?${keptParams.map(([k, v]) => `${k}=${v}`).join('&')}`
      : '';

    return `${host}${path}${query}`;
  } catch {
    return null;
  }
}

export function urlsMatchSameProduct(urlA: string, urlB: string): boolean {
  const asinA = extractAmazonAsin(urlA);
  const asinB = extractAmazonAsin(urlB);
  if (asinA && asinB) {
    return asinA === asinB;
  }
  const normA = normalizeUrlForMatch(urlA);
  const normB = normalizeUrlForMatch(urlB);
  return Boolean(normA && normB && normA === normB);
}

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

export const itemQuantitySchema = z.number().int().min(1).max(100);

export const MAX_VIDEOS_PER_ITEM = 3;
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024; // Storage limit set by migration 0004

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
