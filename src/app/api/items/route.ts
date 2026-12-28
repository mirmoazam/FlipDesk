import { NextRequest, NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth/guard';
import { getServerEnv } from '@/lib/env';
import {
  createSignedMediaUrl,
  getSupabaseAdmin,
  uploadStorageObjectWithRetry,
} from '@/lib/supabase/server';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_PHOTOS_PER_ITEM,
  MAX_SINGLE_PHOTO_BYTES,
  itemConditionSchema,
  itemQuantitySchema,
  mimeToExtension,
  validateHttpUrl,
} from '@/lib/validation';
import type { ItemRow, ItemWithMedia, PhotoView, SourceRow } from '@/types/database';

export async function GET(req: NextRequest) {
  const authError = await requireApiAuth(req);
  if (authError) return authError;

  const env = getServerEnv();
  if (!env.hasSupabaseConfig) {
    return NextResponse.json(
      { error: 'Supabase is not configured. Check SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.' },
      { status: 503 }
    );
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data: items, error: itemsError } = await supabase
      .from('items')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100);

    if (itemsError) {
      return NextResponse.json({ error: itemsError.message }, { status: 500 });
    }

    const typedItems = (items ?? []) as ItemRow[];
    if (typedItems.length === 0) {
      return NextResponse.json({ items: [] });
    }

    const itemIds = typedItems.map((i) => i.id);
    const { data: sources, error: sourcesError } = await supabase
      .from('sources')
      .select('id, item_id, type, url, storage_path, metadata, capture_status, last_error, created_at')
      .in('item_id', itemIds)
      .in('type', ['photo', 'url'])
      .order('created_at', { ascending: true });

    if (sourcesError) {
      return NextResponse.json({ error: sourcesError.message }, { status: 500 });
    }

    const typedSources = (sources ?? []) as SourceRow[];
    const sourcesByItem = new Map<string, SourceRow[]>();
    for (const src of typedSources) {
      if (!src.item_id) continue;
      const list = sourcesByItem.get(src.item_id) ?? [];
      list.push(src);
      sourcesByItem.set(src.item_id, list);
    }

    const enriched: ItemWithMedia[] = await Promise.all(
      typedItems.map(async (item) => {
        const itemSources = sourcesByItem.get(item.id) ?? [];
        const photoSources = itemSources
          .filter((s) => s.type === 'photo' && s.storage_path)
          .sort((a, b) => {
            const ao = typeof a.metadata?.order === 'number' ? a.metadata.order : 999;
            const bo = typeof b.metadata?.order === 'number' ? b.metadata.order : 999;
            return ao - bo;
          });

        const photos: PhotoView[] = [];
        for (const src of photoSources.slice(0, 4)) {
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

        const urlSources = itemSources.filter((s) => s.type === 'url');
        const latestUrl = urlSources.length > 0 ? urlSources[urlSources.length - 1] : null;

        return {
          ...item,
          photos,
          pendingUrlJob: latestUrl
            ? {
                id: latestUrl.id,
                url: latestUrl.url,
                capture_status: latestUrl.capture_status,
                last_error: latestUrl.last_error,
                created_at: latestUrl.created_at,
              }
            : null,
        };
      })
    );

    return NextResponse.json({ items: enriched });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load items.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const authError = await requireApiAuth(req);
  if (authError) return authError;

  const env = getServerEnv();
  if (!env.hasSupabaseConfig) {
    return NextResponse.json(
      { error: 'Supabase is not configured. Check SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.' },
      { status: 503 }
    );
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json({ error: 'Expected multipart/form-data payload.' }, { status: 400 });
  }

  const labelRaw = String(formData.get('label') ?? '').trim().slice(0, 120);
  const conditionRaw = String(formData.get('condition') ?? '').trim();
  const notes = String(formData.get('notes') ?? '').trim().slice(0, 4000);
  const missingItems = String(formData.get('missing_items') ?? '').trim().slice(0, 2000);
  const sourceUrlRaw = String(formData.get('source_url') ?? '').trim();
  const photoMetaRaw = String(formData.get('photo_meta') ?? '[]');

  const conditionParsed = itemConditionSchema.safeParse(conditionRaw);
  if (!conditionParsed.success) {
    return NextResponse.json({ error: 'Please select a valid item condition.' }, { status: 400 });
  }

  const quantityParsed = itemQuantitySchema.safeParse(Number(formData.get('quantity') ?? 1));
  if (!quantityParsed.success) {
    return NextResponse.json({ error: 'Quantity must be from 1 to 100.' }, { status: 400 });
  }

  let validatedUrl: string | null = null;
  if (sourceUrlRaw) {
    validatedUrl = validateHttpUrl(sourceUrlRaw);
    if (!validatedUrl) {
      return NextResponse.json(
        { error: 'Link must be a valid http:// or https:// URL.' },
        { status: 400 }
      );
    }
  }

  const files = formData
    .getAll('photos')
    .filter((entry): entry is File => entry instanceof File && entry.size > 0);

  // Videos are uploaded straight to storage right after the item exists.
  const hasVideos = formData.get('has_videos') === '1';
  if (files.length === 0 && !validatedUrl && !notes && !hasVideos) {
    return NextResponse.json(
      { error: 'Add at least one photo, video, link, or note before saving.' },
      { status: 400 }
    );
  }

  if (files.length > MAX_PHOTOS_PER_ITEM) {
    return NextResponse.json(
      { error: `You can upload up to ${MAX_PHOTOS_PER_ITEM} photos per item.` },
      { status: 400 }
    );
  }

  for (const file of files) {
    const mime = file.type || 'image/jpeg';
    if (!ALLOWED_IMAGE_MIME_TYPES.has(mime)) {
      return NextResponse.json(
        { error: `Unsupported image type: ${mime}. Use JPEG, PNG, WebP, or HEIC.` },
        { status: 400 }
      );
    }
    if (file.size > MAX_SINGLE_PHOTO_BYTES) {
      return NextResponse.json(
        { error: `Photo "${file.name}" exceeds the 10 MB limit.` },
        { status: 400 }
      );
    }
  }

  let photoMeta: Array<Record<string, unknown>> = [];
  try {
    const parsedMeta = JSON.parse(photoMetaRaw);
    if (Array.isArray(parsedMeta)) {
      photoMeta = parsedMeta;
    }
  } catch {
    photoMeta = [];
  }

  const supabase = getSupabaseAdmin();
  const uploadedPaths: string[] = [];
  let createdItemId: string | null = null;

  try {
    const { data: createdItem, error: itemError } = await supabase
      .from('items')
      .insert({
        label: labelRaw || null,
        status: 'captured',
        condition: conditionParsed.data,
        notes,
        missing_items: missingItems,
        source_url: validatedUrl,
        currency: 'CAD',
        // Omitted at the default so capturing works before migration 0004 is run.
        ...(quantityParsed.data > 1 ? { quantity: quantityParsed.data } : {}),
      })
      .select('*')
      .single();

    if (itemError || !createdItem) {
      return NextResponse.json(
        { error: itemError?.message ?? 'Failed to create item.' },
        { status: 500 }
      );
    }

    const item = createdItem as ItemRow;
    createdItemId = item.id;

    // Upload photos into private bucket under items/<item_id>/
    for (let idx = 0; idx < files.length; idx += 1) {
      const file = files[idx];
      const mimeType = file.type || 'image/jpeg';
      const ext = mimeToExtension(mimeType);
      const storagePath = `items/${item.id}/${crypto.randomUUID()}.${ext}`;
      const buffer = Buffer.from(await file.arrayBuffer());

      await uploadStorageObjectWithRetry(storagePath, buffer, mimeType);
      uploadedPaths.push(storagePath);

      const meta = photoMeta[idx] ?? {};
      const { error: sourceError } = await supabase.from('sources').insert({
        item_id: item.id,
        type: 'photo',
        storage_path: storagePath,
        capture_status: 'stored',
        metadata: {
          order: idx,
          originalName: String(meta.originalName ?? file.name ?? '').slice(0, 120),
          mimeType,
          sizeBytes: file.size,
          width: typeof meta.width === 'number' ? meta.width : undefined,
          height: typeof meta.height === 'number' ? meta.height : undefined,
          convertedFromHeic: Boolean(meta.convertedFromHeic),
        },
      });

      if (sourceError) {
        throw new Error(`Failed to save photo source record: ${sourceError.message}`);
      }
    }

    // Queue optional product URL as a pending capture job source (used by Phases 2 & 3)
    if (validatedUrl) {
      const { error: urlError } = await supabase.from('sources').insert({
        item_id: item.id,
        type: 'url',
        url: validatedUrl,
        capture_status: 'pending',
        metadata: { submitted_from: 'capture_screen' },
      });

      if (urlError) {
        throw new Error(`Failed to queue link source: ${urlError.message}`);
      }
    }

    await supabase.from('events').insert({
      item_id: item.id,
      type: 'item_created',
      payload: {
        condition: item.condition,
        photo_count: files.length,
        has_link: Boolean(validatedUrl),
      },
    });

    return NextResponse.json({ item }, { status: 201 });
  } catch (err) {
    if (uploadedPaths.length > 0) {
      await supabase.storage.from(env.storageBucket).remove(uploadedPaths);
    }
    if (createdItemId) {
      await supabase.from('items').delete().eq('id', createdItemId);
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to save item.' },
      { status: 500 }
    );
  }
}
