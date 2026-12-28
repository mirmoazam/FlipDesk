import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/guard';
import { createSignedMediaUrl, getSupabaseAdmin } from '@/lib/supabase/server';
import { createEbayDraftOffer, publishEbayOffer } from '@/lib/ebay';
import { EBAY_TITLE_MAX_CHARS } from '@/lib/marketplace-fields';
import type { ItemRow, ListingRow, SourceRow } from '@/types/database';

const pushSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('create_draft'),
    listing_id: z.string().uuid(),
    category_id: z.string().trim().min(1).max(32),
    confirmed_price_cad: z.number().positive().max(1_000_000),
    price_confirmed: z.literal(true, {
      errorMap: () => ({ message: 'Confirm the CAD listing price before pushing to eBay.' }),
    }),
    quantity: z.number().int().min(1).max(100).optional().default(1),
  }),
  z.object({
    action: z.literal('publish'),
    listing_id: z.string().uuid(),
  }),
]);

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

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const parsed = pushSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid eBay push request.' },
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
      .eq('platform', 'ebay')
      .single(),
  ]);

  if (!itemData || !listingData) {
    return NextResponse.json({ error: 'Item or eBay listing not found.' }, { status: 404 });
  }

  const item = itemData as ItemRow;
  const listing = listingData as ListingRow;

  if (parsed.data.action === 'create_draft') {
    if (listing.title.length > EBAY_TITLE_MAX_CHARS) {
      return NextResponse.json(
        { error: `eBay title exceeds ${EBAY_TITLE_MAX_CHARS} characters.` },
        { status: 400 }
      );
    }

    // Collect photos: user's private photos first (signed URLs), Amazon fallback ONLY if none uploaded
    const { data: mediaSources } = await supabase
      .from('sources')
      .select('type, storage_path, url, metadata')
      .eq('item_id', itemId)
      .in('type', ['photo', 'amazon_photo']);

    const typedMedia = (mediaSources ?? []) as SourceRow[];
    const userPhotoSources = typedMedia.filter((s) => s.type === 'photo' && s.storage_path);
    const imageUrls: string[] = [];

    if (userPhotoSources.length > 0) {
      for (const s of userPhotoSources.slice(0, 12)) {
        const signed = await createSignedMediaUrl(s.storage_path!);
        if (signed) imageUrls.push(signed);
      }
    } else {
      for (const s of typedMedia.filter((m) => m.type === 'amazon_photo' && m.url).slice(0, 12)) {
        imageUrls.push(s.url!);
      }
    }

    if (imageUrls.length === 0) {
      return NextResponse.json(
        { error: 'At least one photo (user photo or Amazon fallback) is required for eBay.' },
        { status: 400 }
      );
    }

    const sku = `FD-${item.id.slice(0, 8).toUpperCase()}`;
    const conditionDesc = [
      item.notes.trim(),
      item.missing_items.trim() ? `Missing / Not Included: ${item.missing_items.trim()}` : '',
    ]
      .filter(Boolean)
      .join(' | ');

    try {
      const created = await createEbayDraftOffer({
        sku,
        title: listing.title,
        description: listing.description,
        condition: item.condition,
        conditionDescription: conditionDesc,
        itemSpecifics: listing.item_specifics,
        imageUrls,
        categoryId: parsed.data.category_id,
        priceCad: parsed.data.confirmed_price_cad,
        quantity: parsed.data.quantity,
      });

      const updatedSpecifics: Record<string, string> = {
        ...listing.item_specifics,
        _ebay_sku: created.sku,
        _ebay_offer_id: created.offerId,
        _ebay_category_id: parsed.data.category_id,
        _ebay_env: created.env,
      };

      const { data: updatedListing } = await supabase
        .from('listings')
        .update({
          item_specifics: updatedSpecifics,
          price_estimate_cad: parsed.data.confirmed_price_cad,
          price_is_estimate: false,
        })
        .eq('id', listing.id)
        .select('*')
        .single();

      await supabase.from('events').insert({
        item_id: itemId,
        type: 'ebay_draft_created',
        payload: {
          listing_id: listing.id,
          sku: created.sku,
          offer_id: created.offerId,
          category_id: parsed.data.category_id,
          price_cad: parsed.data.confirmed_price_cad,
          env: created.env,
        },
      });

      return NextResponse.json({
        ok: true,
        listing: updatedListing,
        ebay: created,
      });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'eBay draft creation failed.' },
        { status: 502 }
      );
    }
  }

  // action === 'publish'
  const offerId = listing.item_specifics._ebay_offer_id;
  if (!offerId) {
    return NextResponse.json(
      { error: 'Create an eBay draft offer first before publishing.' },
      { status: 400 }
    );
  }

  try {
    const published = await publishEbayOffer(offerId);
    const { data: updatedListing } = await supabase
      .from('listings')
      .update({
        status: 'posted',
        external_url: published.url,
        item_specifics: {
          ...listing.item_specifics,
          _ebay_listing_id: published.listingId,
          _ebay_env: published.env,
        },
      })
      .eq('id', listing.id)
      .select('*')
      .single();

    if (item.status !== 'sold') {
      await supabase.from('items').update({ status: 'listed' }).eq('id', itemId);
    }

    await supabase.from('events').insert({
      item_id: itemId,
      type: 'ebay_listing_published',
      payload: {
        listing_id: listing.id,
        offer_id: offerId,
        ebay_listing_id: published.listingId,
        url: published.url,
        env: published.env,
      },
    });

    return NextResponse.json({
      ok: true,
      listing: updatedListing,
      published,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to publish eBay offer.' },
      { status: 502 }
    );
  }
}
