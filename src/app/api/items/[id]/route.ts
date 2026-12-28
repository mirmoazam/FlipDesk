import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/guard';
import { getServerEnv } from '@/lib/env';
import { createSignedMediaUrl, getSupabaseAdmin } from '@/lib/supabase/server';
import { itemConditionSchema, itemStatusSchema } from '@/lib/validation';
import { findListedDuplicate, type ListedDuplicate } from '@/lib/duplicates';
import { buildProductSnapshot } from '@/lib/listing-generator';
import type {
  AmazonPhotoRef,
  ClaimRow,
  ItemRow,
  ListingRow,
  PhotoView,
  ProductRow,
  SourceRow,
  VideoView,
} from '@/types/database';

const uuidSchema = z.string().uuid();

const patchItemSchema = z.object({
  label: z.string().trim().max(120).nullable().optional(),
  condition: itemConditionSchema.optional(),
  notes: z.string().max(4000).optional(),
  missing_items: z.string().max(2000).optional(),
  status: itemStatusSchema.optional(),
  estimated_price_cad: z.number().min(0).max(1_000_000).nullable().optional(),
  sold_price_cad: z.number().min(0).max(1_000_000).nullable().optional(),
});

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authError = await requireApiAuth(req);
  if (authError) return authError;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: 'Invalid item ID.' }, { status: 400 });
  }

  const env = getServerEnv();
  if (!env.hasSupabaseConfig) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  const supabase = getSupabaseAdmin();
  const { data: item, error: itemError } = await supabase
    .from('items')
    .select('*')
    .eq('id', id)
    .single();

  if (itemError || !item) {
    return NextResponse.json({ error: 'Item not found.' }, { status: 404 });
  }

  const { data: sources, error: sourcesError } = await supabase
    .from('sources')
    .select('*')
    .eq('item_id', id)
    .order('created_at', { ascending: true });

  if (sourcesError) {
    return NextResponse.json({ error: sourcesError.message }, { status: 500 });
  }

  const typedSources = (sources ?? []) as SourceRow[];
  const photoSources = typedSources
    .filter((s) => s.type === 'photo' && s.storage_path)
    .sort((a, b) => {
      const ao = typeof a.metadata?.order === 'number' ? a.metadata.order : 999;
      const bo = typeof b.metadata?.order === 'number' ? b.metadata.order : 999;
      return ao - bo;
    });

  const photos: PhotoView[] = [];
  for (const src of photoSources) {
    if (!src.storage_path) continue;
    const signedUrl = await createSignedMediaUrl(src.storage_path);
    if (signedUrl) {
      photos.push({
        id: src.id,
        storagePath: src.storage_path,
        signedUrl,
        metadata: (src.metadata ?? {}) as PhotoView['metadata'],
      });
    }
  }

  const videos: VideoView[] = [];
  for (const src of typedSources) {
    if (src.type !== 'video' || !src.storage_path) continue;
    const signedUrl = await createSignedMediaUrl(src.storage_path);
    if (signedUrl) {
      const size = src.metadata?.sizeBytes;
      videos.push({ id: src.id, signedUrl, sizeBytes: typeof size === 'number' ? size : null });
    }
  }

  const urlSources = typedSources.filter((s) => s.type === 'url');
  const captureSources = typedSources.filter((s) =>
    ['shortcut', 'text', 'screenshot', 'playwright'].includes(s.type)
  );
  const amazonPhotos: AmazonPhotoRef[] = typedSources
    .filter((s) => s.type === 'amazon_photo' && s.url)
    .map((s, idx) => ({
      id: s.id,
      url: s.url!,
      order: typeof s.metadata?.order === 'number' ? s.metadata.order : idx,
    }))
    .sort((a, b) => a.order - b.order);

  const [{ data: claimsData }, { data: productData }, { data: listingsData }] = await Promise.all([
    supabase
      .from('claims')
      .select('*')
      .eq('item_id', id)
      .order('created_at', { ascending: true }),
    supabase.from('products').select('*').eq('item_id', id).maybeSingle(),
    supabase
      .from('listings')
      .select('*')
      .eq('item_id', id)
      .order('updated_at', { ascending: false }),
  ]);

  // Only worth checking while this item has no live listing of its own.
  const typedItem = item as ItemRow;
  let duplicateOf: ListedDuplicate | null = null;
  const hasLiveListing = ((listingsData ?? []) as ListingRow[]).some((l) => l.status === 'posted');
  if (!typedItem.merged_into && typedItem.status !== 'sold' && !hasLiveListing) {
    duplicateOf = await findListedDuplicate(typedItem).catch(() => null);
  }

  const screenshotUrls: Record<string, string> = {};
  for (const src of captureSources) {
    if (src.storage_path) {
      const signed = await createSignedMediaUrl(src.storage_path);
      if (signed) {
        screenshotUrls[src.id] = signed;
      }
    }
  }

  return NextResponse.json({
    item: item as ItemRow,
    photos,
    videos,
    duplicateOf,
    amazonPhotos,
    urlSources,
    captureSources,
    screenshotUrls,
    claims: (claimsData ?? []) as ClaimRow[],
    product: (productData as ProductRow | null) ?? null,
    listings: (listingsData ?? []) as ListingRow[],
  });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authError = await requireApiAuth(req);
  if (authError) return authError;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: 'Invalid item ID.' }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const parsed = patchItemSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid update payload.' },
      { status: 400 }
    );
  }

  const env = getServerEnv();
  if (!env.hasSupabaseConfig) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  const supabase = getSupabaseAdmin();
  const { data: existing, error: fetchErr } = await supabase
    .from('items')
    .select('*')
    .eq('id', id)
    .single();

  if (fetchErr || !existing) {
    return NextResponse.json({ error: 'Item not found.' }, { status: 404 });
  }

  const currentItem = existing as ItemRow;
  const patch: Record<string, unknown> = {};
  if (parsed.data.label !== undefined) patch.label = parsed.data.label || null;
  if (parsed.data.condition !== undefined) patch.condition = parsed.data.condition;
  if (parsed.data.notes !== undefined) patch.notes = parsed.data.notes;
  if (parsed.data.missing_items !== undefined) patch.missing_items = parsed.data.missing_items;
  if (parsed.data.estimated_price_cad !== undefined) {
    patch.estimated_price_cad = parsed.data.estimated_price_cad;
  }
  if (parsed.data.sold_price_cad !== undefined) {
    patch.sold_price_cad = parsed.data.sold_price_cad;
  }
  if (parsed.data.status !== undefined) {
    patch.status = parsed.data.status;
    if (parsed.data.status === 'sold' && !currentItem.sold_at) {
      patch.sold_at = new Date().toISOString();
    } else if (parsed.data.status !== 'sold' && currentItem.sold_at) {
      patch.sold_at = null;
    }
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ item: currentItem });
  }

  const { data: updated, error: updateErr } = await supabase
    .from('items')
    .update(patch)
    .eq('id', id)
    .select('*')
    .single();

  if (updateErr || !updated) {
    return NextResponse.json(
      { error: updateErr?.message ?? 'Failed to update item.' },
      { status: 500 }
    );
  }

  const updatedItem = updated as ItemRow;

  // Keep products snapshot aligned with user's inspection overrides (condition, notes, missing_items)
  const { data: approvedClaims } = await supabase
    .from('claims')
    .select('*')
    .eq('item_id', id)
    .eq('status', 'approved');

  const snapshot = buildProductSnapshot(updatedItem, (approvedClaims ?? []) as ClaimRow[]);
  await supabase
    .from('products')
    .upsert({ item_id: id, ...snapshot }, { onConflict: 'item_id' });

  const eventType =
    parsed.data.status !== undefined && parsed.data.status !== currentItem.status
      ? 'status_changed'
      : 'item_updated';

  await supabase.from('events').insert({
    item_id: id,
    type: eventType,
    payload: {
      changed_fields: Object.keys(patch),
      from_status: currentItem.status,
      to_status: updatedItem.status,
      sold_price_cad: updatedItem.sold_price_cad,
    },
  });

  return NextResponse.json({ item: updatedItem });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authError = await requireApiAuth(req);
  if (authError) return authError;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: 'Invalid item ID.' }, { status: 400 });
  }

  const env = getServerEnv();
  if (!env.hasSupabaseConfig) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  const supabase = getSupabaseAdmin();

  const { data: sources } = await supabase
    .from('sources')
    .select('storage_path')
    .eq('item_id', id)
    .not('storage_path', 'is', null);

  const storagePaths = (sources ?? [])
    .map((s) => s.storage_path as string)
    .filter(Boolean);

  if (storagePaths.length > 0) {
    await supabase.storage.from(env.storageBucket).remove(storagePaths);
  }

  const { error: deleteError } = await supabase.from('items').delete().eq('id', id);
  if (deleteError) {
    return NextResponse.json({ error: deleteError.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
