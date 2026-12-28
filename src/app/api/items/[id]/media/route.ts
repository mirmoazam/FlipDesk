import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/guard';
import { getServerEnv } from '@/lib/env';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import {
  MAX_PHOTOS_PER_ITEM,
  MAX_SINGLE_PHOTO_BYTES,
  MAX_VIDEO_BYTES,
  MAX_VIDEOS_PER_ITEM,
} from '@/lib/validation';
import type { SourceRow } from '@/types/database';

/**
 * Adds and removes an item's private photos and videos. The browser uploads
 * straight to the private bucket with a one-time URL, because videos are larger
 * than Vercel's request limit. The service role key never leaves the server.
 */

const KINDS = {
  photo: { mime: 'image/jpeg', ext: 'jpg', maxBytes: MAX_SINGLE_PHOTO_BYTES, maxCount: MAX_PHOTOS_PER_ITEM },
  video: { mime: 'video/mp4', ext: 'mp4', maxBytes: MAX_VIDEO_BYTES, maxCount: MAX_VIDEOS_PER_ITEM },
} as const;

const bodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('prepare'), kind: z.enum(['photo', 'video']) }),
  z.object({
    action: z.literal('complete'),
    kind: z.enum(['photo', 'video']),
    upload_id: z.string().uuid(),
    original_name: z.string().max(200).optional(),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
  }),
]);

const NEEDS_MIGRATION =
  'Videos are not switched on yet: run supabase/migrations/0004_quantity_and_video.sql in the Supabase SQL Editor first.';

function isUuid(value: string): boolean {
  return z.string().uuid().safeParse(value).success;
}

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const authError = await requireApiAuth(req);
  if (authError) return authError;

  const { id: itemId } = await context.params;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!isUuid(itemId) || !parsed.success) {
    return NextResponse.json({ error: 'Invalid upload request.' }, { status: 400 });
  }

  const supabase = getSupabaseAdmin();
  const bucket = supabase.storage.from(getServerEnv().storageBucket);
  const { kind } = parsed.data;
  const rules = KINDS[kind];

  const [{ data: item }, { data: rows, error: rowsError }] = await Promise.all([
    supabase.from('items').select('id').eq('id', itemId).maybeSingle(),
    supabase.from('sources').select('*').eq('item_id', itemId).eq('type', kind),
  ]);
  if (!item) return NextResponse.json({ error: 'Item not found.' }, { status: 404 });
  if (rowsError) return NextResponse.json({ error: rowsError.message }, { status: 500 });
  const existing = (rows ?? []) as SourceRow[];

  if (parsed.data.action === 'prepare') {
    if (existing.length >= rules.maxCount) {
      return NextResponse.json(
        { error: `An item can have up to ${rules.maxCount} ${kind}s. Remove one first.` },
        { status: 400 }
      );
    }
    const uploadId = crypto.randomUUID();
    const { data, error } = await bucket.createSignedUploadUrl(
      `items/${itemId}/${uploadId}.${rules.ext}`
    );
    if (error || !data) {
      return NextResponse.json(
        { error: error?.message ?? 'Could not start the upload.' },
        { status: 502 }
      );
    }
    return NextResponse.json({ upload_id: uploadId, signed_url: data.signedUrl });
  }

  // complete: trust what storage reports, not what the browser says it sent.
  const fileName = `${parsed.data.upload_id}.${rules.ext}`;
  const storagePath = `items/${itemId}/${fileName}`;
  if (existing.some((s) => s.storage_path === storagePath)) return NextResponse.json({ ok: true });

  const { data: found, error: listError } = await bucket.list(`items/${itemId}`, { search: fileName });
  const file = found?.find((f) => f.name === fileName);
  if (listError || !file) {
    return NextResponse.json(
      { error: 'The upload did not finish. Please try again.' },
      { status: 400 }
    );
  }
  const sizeBytes = Number(file.metadata?.size ?? 0);
  if (file.metadata?.mimetype !== rules.mime || sizeBytes <= 0 || sizeBytes > rules.maxBytes) {
    await bucket.remove([storagePath]);
    return NextResponse.json({ error: `That file is not a supported ${kind}.` }, { status: 400 });
  }

  const lastOrder = Math.max(
    -1,
    ...existing.map((s) => (typeof s.metadata?.order === 'number' ? s.metadata.order : 0))
  );
  const { error: insertError } = await supabase.from('sources').insert({
    item_id: itemId,
    type: kind,
    storage_path: storagePath,
    capture_status: 'stored',
    metadata: {
      order: lastOrder + 1,
      originalName: parsed.data.original_name?.slice(0, 120),
      mimeType: rules.mime,
      sizeBytes,
      width: parsed.data.width,
      height: parsed.data.height,
    },
  });
  if (insertError) {
    await bucket.remove([storagePath]);
    return NextResponse.json(
      { error: insertError.code === '23514' ? NEEDS_MIGRATION : insertError.message },
      { status: 500 }
    );
  }

  await supabase
    .from('events')
    .insert({ item_id: itemId, type: `${kind}_added`, payload: { size_bytes: sizeBytes } });
  return NextResponse.json({ ok: true }, { status: 201 });
}

export async function DELETE(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const authError = await requireApiAuth(req);
  if (authError) return authError;

  const { id: itemId } = await context.params;
  const sourceId = req.nextUrl.searchParams.get('source_id') ?? '';
  if (!isUuid(itemId) || !isUuid(sourceId)) {
    return NextResponse.json({ error: 'Invalid ID.' }, { status: 400 });
  }

  const supabase = getSupabaseAdmin();
  const { data } = await supabase
    .from('sources')
    .select('*')
    .eq('id', sourceId)
    .eq('item_id', itemId)
    .in('type', ['photo', 'video'])
    .maybeSingle();
  const source = data as SourceRow | null;
  if (!source) return NextResponse.json({ error: 'Not found.' }, { status: 404 });

  // Deleting a source also deletes the facts it supports, so refuse when it has any.
  const { data: claims, error: claimsError } = await supabase
    .from('claims')
    .select('id')
    .eq('source_id', sourceId)
    .limit(1);
  if (claimsError) return NextResponse.json({ error: claimsError.message }, { status: 500 });
  if (claims && claims.length > 0) {
    return NextResponse.json(
      { error: 'This photo is the evidence for some product facts, so it cannot be removed.' },
      { status: 409 }
    );
  }

  const { error } = await supabase.from('sources').delete().eq('id', sourceId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (source.storage_path) {
    await supabase.storage.from(getServerEnv().storageBucket).remove([source.storage_path]);
  }
  await supabase
    .from('events')
    .insert({ item_id: itemId, type: `${source.type}_removed`, payload: { source_id: sourceId } });
  return NextResponse.json({ ok: true });
}
