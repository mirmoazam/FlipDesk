import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/guard';
import { getEbayStock, withdrawEbayOffer } from '@/lib/ebay';
import { getServerEnv } from '@/lib/env';
import { listingSku } from '@/lib/listing-push';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { getWebsiteStock, trashWebsiteProduct } from '@/lib/woocommerce';
import type { ItemRow, ListingPlatform, ListingRow } from '@/types/database';

export const maxDuration = 60;

/**
 * Takes this item's listings down. Each channel stands alone: one failing never
 * stops the others, and a listing is only cleared here once its site confirms.
 * `facebook` has no API, so sending it means the user says they deleted it.
 */
const bodySchema = z.object({
  platforms: z.array(z.enum(['ebay', 'website', 'facebook'])).min(1),
});

interface TakeDownResult {
  platform: ListingPlatform;
  ok: boolean;
  message: string;
}

/** Specifics that point at the listing that is now gone. The eBay offer ID stays, for relisting. */
const GONE_KEYS: Record<ListingPlatform, string[]> = {
  ebay: ['_ebay_listing_id'],
  website: ['_woo_product_id', '_woo_photo_key'],
  facebook: [],
};

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const authError = await requireApiAuth(req);
  if (authError) return authError;

  const { id } = await context.params;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!z.string().uuid().safeParse(id).success || !parsed.success) {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }

  const supabase = getSupabaseAdmin();
  const [{ data: itemData }, { data: listingData, error: listingError }] = await Promise.all([
    supabase.from('items').select('*').eq('id', id).maybeSingle(),
    supabase.from('listings').select('*').eq('item_id', id),
  ]);
  if (!itemData) return NextResponse.json({ error: 'Item not found.' }, { status: 404 });
  if (listingError) return NextResponse.json({ error: listingError.message }, { status: 500 });

  const item = itemData as ItemRow;
  const listings = (listingData ?? []) as ListingRow[];
  const sku = listingSku(item);
  const { ebay, website } = getServerEnv();

  // What is really on each site decides, not what FlipDesk last recorded.
  const remove: Record<ListingPlatform, () => Promise<string>> = {
    ebay: async () => {
      if (!ebay.hasUserToken) throw new Error('eBay is not connected.');
      const stock = await getEbayStock(sku);
      if (!stock?.live) return 'Was not live';
      try {
        await withdrawEbayOffer(stock.offerId);
      } catch (err) {
        // It may have ended or sold out a moment ago, or the answer was lost.
        if ((await getEbayStock(sku))?.live !== false) throw err;
      }
      return 'Listing ended';
    },
    website: async () => {
      if (!website.ready) throw new Error('The website is not connected.');
      const knownId = listings.find((l) => l.platform === 'website')?.item_specifics._woo_product_id;
      const product = await getWebsiteStock(sku, knownId);
      if (!product) return 'Was not on the website';
      await trashWebsiteProduct(product.productId);
      if (await getWebsiteStock(sku, product.productId)) {
        throw new Error('The website still shows this product. Try again.');
      }
      return 'Moved to the website’s Trash';
    },
    facebook: async () => 'Marked as deleted',
  };

  const results = await Promise.all(
    [...new Set(parsed.data.platforms)].map(async (platform): Promise<TakeDownResult> => {
      try {
        const message = await remove[platform]();
        const listing = listings.find((l) => l.platform === platform);
        if (listing) {
          const specifics = { ...listing.item_specifics };
          for (const key of GONE_KEYS[platform]) delete specifics[key];
          const { error } = await supabase
            .from('listings')
            .update({ status: 'draft', external_url: null, item_specifics: specifics })
            .eq('id', listing.id);
          if (error) {
            throw new Error(`${message}, but FlipDesk could not record it. Pressing again is safe.`);
          }
          listing.status = 'draft';
        }
        return { platform, ok: true, message };
      } catch (err) {
        return {
          platform,
          ok: false,
          message: err instanceof Error ? err.message : 'Could not reach this site.',
        };
      }
    })
  );

  // A sold item stays sold; otherwise it is ready to list again once nothing is live.
  if (item.status === 'listed' && !listings.some((l) => l.status === 'posted')) {
    await supabase.from('items').update({ status: 'ready' }).eq('id', id);
  }
  await supabase.from('events').insert({ item_id: id, type: 'listings_taken_down', payload: { results } });

  return NextResponse.json({ results });
}
