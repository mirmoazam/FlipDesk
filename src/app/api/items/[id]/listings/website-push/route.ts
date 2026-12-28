import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/guard';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { collectListingPhotos, listingSku, textToHtml } from '@/lib/listing-push';
import { duplicateBlock } from '@/lib/duplicates';
import { upsertWebsiteProduct } from '@/lib/woocommerce';
import type { ItemRow, ListingRow } from '@/types/database';

// WooCommerce downloads every photo before it answers.
export const maxDuration = 60;

const pushSchema = z.object({
  listing_id: z.string().uuid(),
  status: z.enum(['draft', 'publish']),
  allow_duplicate: z.boolean().optional().default(false),
  category_id: z.number().int().positive().nullable().optional(),
  confirmed_price_cad: z.number().positive().max(1_000_000),
  price_confirmed: z.literal(true, {
    errorMap: () => ({ message: 'Confirm the CAD listing price before pushing to the website.' }),
  }),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authError = await requireApiAuth(req);
  if (authError) return authError;

  const { id: itemId } = await context.params;
  if (!z.string().uuid().safeParse(itemId).success) {
    return NextResponse.json({ error: 'Invalid item ID.' }, { status: 400 });
  }

  const parsed = pushSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid website push request.' },
      { status: 400 }
    );
  }

  const supabase = getSupabaseAdmin();
  const [{ data: itemData }, { data: listingData }] = await Promise.all([
    supabase.from('items').select('*').eq('id', itemId).single(),
    supabase
      .from('listings')
      .select('*')
      .eq('id', parsed.data.listing_id)
      .eq('item_id', itemId)
      .eq('platform', 'website')
      .single(),
  ]);
  if (!itemData || !listingData) {
    return NextResponse.json({ error: 'Item or website listing not found.' }, { status: 404 });
  }

  const item = itemData as ItemRow;
  const listing = listingData as ListingRow;
  if (item.status === 'sold') {
    return NextResponse.json({ error: 'This item is marked sold.' }, { status: 409 });
  }

  try {
    const blocked = await duplicateBlock(
      item,
      Boolean(listing.item_specifics._woo_product_id),
      parsed.data.allow_duplicate
    );
    if (blocked) return NextResponse.json({ error: blocked }, { status: 409 });

    const photos = await collectListingPhotos(itemId);
    if (photos.length === 0) {
      return NextResponse.json({ error: 'Add at least one photo first.' }, { status: 400 });
    }

    const product = await upsertWebsiteProduct({
      sku: listingSku(item),
      knownProductId: listing.item_specifics._woo_product_id,
      title: listing.title,
      descriptionHtml: textToHtml(listing.description),
      priceCad: parsed.data.confirmed_price_cad,
      status: parsed.data.status,
      quantity: item.quantity ?? 1,
      categoryId: parsed.data.category_id ?? undefined,
      attributes: Object.fromEntries(
        Object.entries(listing.item_specifics).filter(([key]) => !key.startsWith('_'))
      ),
      photos,
      previousPhotoKey: listing.item_specifics._woo_photo_key,
    });
    const isLive = product.status === 'publish';

    const { data: updatedListing, error: saveError } = await supabase
      .from('listings')
      .update({
        item_specifics: {
          ...listing.item_specifics,
          _woo_product_id: product.productId,
          _woo_photo_key: product.photoKey,
          ...(parsed.data.category_id ? { _woo_category_id: String(parsed.data.category_id) } : {}),
        },
        price_estimate_cad: parsed.data.confirmed_price_cad,
        price_is_estimate: false,
        status: isLive ? 'posted' : 'draft',
        external_url: isLive ? product.url : null,
      })
      .eq('id', listing.id)
      .select('*')
      .single();
    if (saveError) {
      throw new Error(
        `The product was saved on the website, but FlipDesk could not record it: ${saveError.message}. Pushing again is safe.`
      );
    }

    if (isLive) {
      await supabase.from('items').update({ status: 'listed' }).eq('id', itemId);
    }
    await supabase.from('events').insert({
      item_id: itemId,
      type: isLive ? 'website_listing_published' : 'website_draft_saved',
      payload: {
        listing_id: listing.id,
        product_id: product.productId,
        url: product.url,
        price_cad: parsed.data.confirmed_price_cad,
      },
    });

    return NextResponse.json({ ok: true, listing: updatedListing, live: isLive, url: product.url });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Website push failed.' },
      { status: 502 }
    );
  }
}
