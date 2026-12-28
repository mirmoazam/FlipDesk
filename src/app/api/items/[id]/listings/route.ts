import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/guard';
import { getServerEnv } from '@/lib/env';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { EBAY_TITLE_MAX_CHARS } from '@/lib/marketplace-fields';
import { generateListingsFromApprovedFacts } from '@/lib/listing-generator';
import type { ClaimRow, ItemRow, ListingRow } from '@/types/database';

const generateSchema = z.object({
  // Omit to (re)generate every platform; pass a subset to leave other edited drafts alone.
  platforms: z.array(z.enum(['ebay', 'facebook', 'website'])).min(1).optional(),
});

const patchListingSchema = z.object({
  listing_id: z.string().uuid(),
  title: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(10_000).optional(),
  price_estimate_cad: z.number().min(0).max(1_000_000).nullable().optional(),
  status: z.enum(['draft', 'posted', 'sold']).optional(),
  external_url: z.string().trim().max(2048).nullable().optional(),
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

  const parsed = generateSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid platforms.' }, { status: 400 });
  }

  const env = getServerEnv();
  if (!env.hasSupabaseConfig) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  const supabase = getSupabaseAdmin();
  const [{ data: itemData, error: itemErr }, { data: claimsData }] = await Promise.all([
    supabase.from('items').select('*').eq('id', itemId).single(),
    supabase.from('claims').select('*').eq('item_id', itemId),
  ]);

  if (itemErr || !itemData) {
    return NextResponse.json({ error: 'Item not found.' }, { status: 404 });
  }

  const item = itemData as ItemRow;
  const allClaims = (claimsData ?? []) as ClaimRow[];
  const approvedClaims = allClaims.filter((c) => c.status === 'approved');

  if (approvedClaims.length === 0) {
    return NextResponse.json(
      {
        error:
          'Approve at least one claim in the Review tab first. Listings are generated strictly from approved facts only.',
      },
      { status: 400 }
    );
  }

  const { ebay, facebook, website, snapshot } = generateListingsFromApprovedFacts(
    item,
    approvedClaims
  );
  const platforms = parsed.data.platforms ?? ['ebay', 'facebook', 'website'];
  const drafts = [ebay, facebook, website].filter((d) => platforms.includes(d.platform));

  // Save consolidated approved product snapshot
  const { data: product } = await supabase
    .from('products')
    .upsert({ item_id: itemId, ...snapshot }, { onConflict: 'item_id' })
    .select('*')
    .single();

  // Replace existing draft rows per platform while keeping posted/sold history untouched if present
  const savedListings: ListingRow[] = [];
  let warning: string | null = null;
  for (const draft of drafts) {
    const { data: existing } = await supabase
      .from('listings')
      .select('id, item_specifics')
      .eq('item_id', itemId)
      .eq('platform', draft.platform)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existing) {
      // Keep "_" keys (offer/product IDs); losing them would orphan what is already posted.
      const channelIds = Object.fromEntries(
        Object.entries((existing as ListingRow).item_specifics).filter(([k]) => k.startsWith('_'))
      );
      const { data: updated, error: updErr } = await supabase
        .from('listings')
        .update({
          title: draft.title,
          item_specifics: { ...draft.item_specifics, ...channelIds },
          description: draft.description,
          price_estimate_cad: draft.price_estimate_cad,
          price_is_estimate: true,
        })
        .eq('id', existing.id)
        .select('*')
        .single();

      if (updErr) {
        return NextResponse.json({ error: updErr.message }, { status: 500 });
      }
      savedListings.push(updated as ListingRow);
    } else {
      const { data: inserted, error: insErr } = await supabase
        .from('listings')
        .insert({
          item_id: itemId,
          platform: draft.platform,
          title: draft.title,
          item_specifics: draft.item_specifics,
          description: draft.description,
          price_estimate_cad: draft.price_estimate_cad,
          price_is_estimate: true,
          status: 'draft',
        })
        .select('*')
        .single();

      if (insErr && draft.platform === 'website' && insErr.code === '23514') {
        warning =
          'FrugalXPress draft not created: run supabase/migrations/0003_website_platform.sql in the Supabase SQL Editor first.';
        continue;
      }
      if (insErr) {
        return NextResponse.json({ error: insErr.message }, { status: 500 });
      }
      savedListings.push(inserted as ListingRow);
    }
  }

  // Record estimated price on item if not manually set yet
  if (item.estimated_price_cad === null && ebay.price_estimate_cad !== null) {
    await supabase
      .from('items')
      .update({ estimated_price_cad: ebay.price_estimate_cad })
      .eq('id', itemId);
  }

  await supabase.from('events').insert({
    item_id: itemId,
    type: 'listing_generated',
    payload: {
      platforms: savedListings.map((l) => l.platform),
      approved_claims_used: approvedClaims.length,
      ebay_title_len: ebay.title.length,
      price_estimate_cad: ebay.price_estimate_cad,
      price_is_estimate: true,
    },
  });

  return NextResponse.json({
    ok: true,
    listings: savedListings,
    warning,
    product: product ?? null,
    approved_claims_used: approvedClaims.length,
  });
}

export async function PATCH(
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

  const parsed = patchListingSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid listing payload.' },
      { status: 400 }
    );
  }

  const supabase = getSupabaseAdmin();
  const { data: existing, error: fetchErr } = await supabase
    .from('listings')
    .select('*')
    .eq('id', parsed.data.listing_id)
    .eq('item_id', itemId)
    .single();

  if (fetchErr || !existing) {
    return NextResponse.json({ error: 'Listing not found.' }, { status: 404 });
  }

  const row = existing as ListingRow;
  if (
    row.platform === 'ebay' &&
    parsed.data.title !== undefined &&
    parsed.data.title.length > EBAY_TITLE_MAX_CHARS
  ) {
    return NextResponse.json(
      { error: `eBay title must be ${EBAY_TITLE_MAX_CHARS} characters or fewer.` },
      { status: 400 }
    );
  }

  const patch: Record<string, unknown> = { price_is_estimate: true };
  if (parsed.data.title !== undefined) patch.title = parsed.data.title;
  if (parsed.data.description !== undefined) patch.description = parsed.data.description;
  if (parsed.data.price_estimate_cad !== undefined) {
    patch.price_estimate_cad = parsed.data.price_estimate_cad;
  }
  if (parsed.data.status !== undefined) patch.status = parsed.data.status;
  if (parsed.data.external_url !== undefined) {
    if (parsed.data.external_url && !/^https?:\/\//i.test(parsed.data.external_url)) {
      return NextResponse.json({ error: 'External URL must be http:// or https://.' }, { status: 400 });
    }
    patch.external_url = parsed.data.external_url || null;
  }

  const { data: updated, error: updErr } = await supabase
    .from('listings')
    .update(patch)
    .eq('id', parsed.data.listing_id)
    .eq('item_id', itemId)
    .select('*')
    .single();

  if (updErr || !updated) {
    return NextResponse.json({ error: updErr?.message ?? 'Failed to save listing.' }, { status: 500 });
  }

  // Sync parent item status cleanly when user marks a listing posted/sold.
  if (parsed.data.status === 'posted') {
    const { data: parent } = await supabase
      .from('items')
      .select('status')
      .eq('id', itemId)
      .single();
    if (parent && parent.status !== 'sold' && parent.status !== 'listed') {
      await supabase.from('items').update({ status: 'listed' }).eq('id', itemId);
    }
  }

  return NextResponse.json({ ok: true, listing: updated });
}
