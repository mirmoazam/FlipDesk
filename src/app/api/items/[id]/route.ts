import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/guard';
import { getServerEnv } from '@/lib/env';
import { createSignedMediaUrl, getSupabaseAdmin } from '@/lib/supabase/server';
import type { ClaimRow, ItemRow, PhotoView, SourceRow } from '@/types/database';

const uuidSchema = z.string().uuid();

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

  const urlSources = typedSources.filter((s) => s.type === 'url');
  const captureSources = typedSources.filter((s) =>
    ['shortcut', 'text', 'screenshot', 'playwright'].includes(s.type)
  );

  const { data: claimsData } = await supabase
    .from('claims')
    .select('*')
    .eq('item_id', id)
    .order('created_at', { ascending: true });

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
    urlSources,
    captureSources,
    screenshotUrls,
    claims: (claimsData ?? []) as ClaimRow[],
  });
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
