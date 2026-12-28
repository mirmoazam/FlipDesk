import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/guard';
import { getEbayStock, setEbayQuantity } from '@/lib/ebay';
import { getServerEnv } from '@/lib/env';
import { soldSeen } from '@/lib/sales-sync';
import { listingSku } from '@/lib/listing-push';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { itemQuantitySchema } from '@/lib/validation';
import { getWebsiteStock, setWebsiteQuantity } from '@/lib/woocommerce';
import type { ItemRow, ListingRow } from '@/types/database';

export const maxDuration = 60;

/**
 * One item = one listing per channel, with a quantity. The number is always the
 * TOTAL you have now, never "add one", so tapping twice cannot count twice.
 */

const postSchema = z.object({
  quantity: itemQuantitySchema,
  /** A second capture of this product, now counted in this item's quantity. */
  merge_item_id: z.string().uuid().optional(),
});

interface ChannelStock {
  platform: 'ebay' | 'website';
  /** null = nothing there yet, or it could not be reached (see error). */
  quantity: number | null;
  live: boolean;
  error: string | null;
}

async function loadItem(itemId: string) {
  const supabase = getSupabaseAdmin();
  const [{ data: item }, { data: listings }] = await Promise.all([
    supabase.from('items').select('*').eq('id', itemId).maybeSingle(),
    supabase.from('listings').select('*').eq('item_id', itemId),
  ]);
  return { item: item as ItemRow | null, listings: (listings ?? []) as ListingRow[] };
}

/**
 * Reads each channel's stock and, when `next` is given, sets it there. The new
 * total already allows for past sales, so those are recorded as dealt with.
 */
async function syncChannels(
  item: ItemRow,
  listings: ListingRow[],
  next?: number
): Promise<ChannelStock[]> {
  const { ebay, website } = getServerEnv();
  const sku = listingSku(item);
  const wooId = listings.find((l) => l.platform === 'website')?.item_specifics._woo_product_id;

  async function markSeen(platform: ChannelStock['platform'], ref: string, sold: number) {
    const listing = listings.find((l) => l.platform === platform);
    if (!listing) return;
    const { error } = await getSupabaseAdmin()
      .from('listings')
      .update({ item_specifics: { ...listing.item_specifics, ...soldSeen(platform, ref, sold) } })
      .eq('id', listing.id);
    if (error) throw new Error(`Quantity set, but not recorded: ${error.message}. Try again.`);
  }

  async function channel(
    platform: ChannelStock['platform'],
    read: () => Promise<{
      live: boolean;
      quantity: number;
      sold: number;
      ref: string;
      set: (q: number) => Promise<void>;
    } | null>
  ): Promise<ChannelStock> {
    try {
      const stock = await read();
      if (!stock) return { platform, quantity: null, live: false, error: null };
      if (next !== undefined && next !== stock.quantity) await stock.set(next);
      if (next !== undefined) await markSeen(platform, stock.ref, stock.sold);
      return { platform, quantity: next ?? stock.quantity, live: stock.live, error: null };
    } catch (err) {
      return {
        platform,
        quantity: null,
        live: false,
        error: err instanceof Error ? err.message : 'Could not reach this site.',
      };
    }
  }

  return Promise.all([
    ...(ebay.hasUserToken
      ? [
          channel('ebay', async () => {
            const s = await getEbayStock(sku);
            return s && { ...s, ref: s.listingId ?? '', set: (q: number) => setEbayQuantity(sku, s.offerId, q) };
          }),
        ]
      : []),
    ...(website.ready
      ? [
          channel('website', async () => {
            const s = await getWebsiteStock(sku, wooId);
            return s && { ...s, ref: s.productId, set: (q: number) => setWebsiteQuantity(s.productId, q) };
          }),
        ]
      : []),
  ]);
}

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const authError = await requireApiAuth(req);
  if (authError) return authError;

  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: 'Invalid item ID.' }, { status: 400 });
  }
  const { item, listings } = await loadItem(id);
  if (!item) return NextResponse.json({ error: 'Item not found.' }, { status: 404 });
  return NextResponse.json({
    quantity: item.quantity ?? 1,
    channels: await syncChannels(item, listings),
  });
}

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const authError = await requireApiAuth(req);
  if (authError) return authError;

  const { id } = await context.params;
  const parsed = postSchema.safeParse(await req.json().catch(() => null));
  if (!z.string().uuid().safeParse(id).success || !parsed.success) {
    return NextResponse.json({ error: 'Quantity must be from 1 to 100.' }, { status: 400 });
  }
  const { quantity, merge_item_id: mergeId } = parsed.data;

  const supabase = getSupabaseAdmin();
  const { item, listings } = await loadItem(id);
  if (!item) return NextResponse.json({ error: 'Item not found.' }, { status: 404 });
  if (item.status === 'sold') {
    return NextResponse.json({ error: 'This item is marked sold.' }, { status: 409 });
  }
  if (item.merged_into) {
    return NextResponse.json(
      { error: 'This item is already counted in another listing. Change the quantity there.' },
      { status: 409 }
    );
  }

  if (mergeId) {
    const other = mergeId === id ? null : await loadItem(mergeId);
    if (!other?.item) return NextResponse.json({ error: 'Item not found.' }, { status: 404 });
    if (other.listings.some((l) => l.status === 'posted')) {
      return NextResponse.json(
        { error: 'That item has a live listing of its own. End it first.' },
        { status: 409 }
      );
    }
  }

  const { error: saveError } = await supabase.from('items').update({ quantity }).eq('id', id);
  if (saveError) {
    return NextResponse.json(
      {
        error: /quantity/.test(saveError.message)
          ? 'Quantity is not switched on yet: run supabase/migrations/0004_quantity_and_video.sql in the Supabase SQL Editor first.'
          : saveError.message,
      },
      { status: 500 }
    );
  }
  if (mergeId) {
    const { error: mergeError } = await supabase
      .from('items')
      .update({ merged_into: id })
      .eq('id', mergeId);
    if (mergeError) return NextResponse.json({ error: mergeError.message }, { status: 500 });
  }

  const channels = await syncChannels(item, listings, quantity);
  await supabase.from('events').insert({
    item_id: id,
    type: 'quantity_changed',
    payload: { from: item.quantity ?? 1, to: quantity, merged_item_id: mergeId ?? null, channels },
  });
  return NextResponse.json({ quantity, channels });
}
