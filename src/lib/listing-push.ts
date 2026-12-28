import { createSignedMediaUrl, getSupabaseAdmin } from '@/lib/supabase/server';
import type { ItemRow, SourceRow } from '@/types/database';

/** Helpers shared by every channel that pushes a listing through an API (eBay, website). */

export const MAX_LISTING_PHOTOS = 12;

/** Stable per-item SKU, so a retry finds the existing offer/product instead of duplicating it. */
export function listingSku(item: Pick<ItemRow, 'id'>): string {
  return `FD-${item.id.slice(0, 8).toUpperCase()}`;
}

function photoOrder(source: Pick<SourceRow, 'metadata'>): number {
  return typeof source.metadata?.order === 'number' ? source.metadata.order : 999;
}

/**
 * User photos first (short-lived signed URLs, in capture order). Amazon photos
 * are used ONLY when the user has uploaded none.
 */
export async function collectListingPhotos(
  itemId: string
): Promise<Array<{ sourceId: string; url: string }>> {
  const { data, error } = await getSupabaseAdmin()
    .from('sources')
    .select('id, type, storage_path, url, metadata')
    .eq('item_id', itemId)
    .in('type', ['photo', 'amazon_photo']);
  if (error) throw new Error(`Could not load photos: ${error.message}`);

  const media = ((data ?? []) as SourceRow[]).sort((a, b) => photoOrder(a) - photoOrder(b));
  const userPhotos = media.filter((s) => s.type === 'photo' && s.storage_path);

  if (userPhotos.length === 0) {
    return media
      .filter((s) => s.type === 'amazon_photo' && s.url)
      .slice(0, MAX_LISTING_PHOTOS)
      .map((s) => ({ sourceId: s.id, url: s.url! }));
  }

  const signed = await Promise.all(
    userPhotos.slice(0, MAX_LISTING_PHOTOS).map(async (s) => ({
      sourceId: s.id,
      url: await createSignedMediaUrl(s.storage_path!),
    }))
  );
  return signed.filter((p): p is { sourceId: string; url: string } => Boolean(p.url));
}

/** The item's first video that eBay has finished processing in this environment, if any. */
export async function collectEbayVideoIds(itemId: string, env: string): Promise<string[]> {
  const { data, error } = await getSupabaseAdmin()
    .from('sources')
    .select('*')
    .eq('item_id', itemId)
    .eq('type', 'video')
    .order('created_at', { ascending: true });
  if (error) throw new Error(`Could not load videos: ${error.message}`);
  const first = ((data ?? []) as SourceRow[])[0]?.metadata;
  return first?.ebay_video_status === 'LIVE' && first.ebay_video_env === env && first.ebay_video_id
    ? [String(first.ebay_video_id)]
    : [];
}

/** Plain-text description -> escaped HTML that keeps its line breaks. */
export function textToHtml(text: string): string {
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  return escaped
    .trim()
    .split(/\n{2,}/)
    .map((block) => `<p>${block.replace(/\n/g, '<br>')}</p>`)
    .join('');
}
