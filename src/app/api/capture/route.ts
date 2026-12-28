import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireCaptureAuth } from '@/lib/auth/guard';
import { getServerEnv } from '@/lib/env';
import {
  getSupabaseAdmin,
  uploadStorageObjectWithRetry,
} from '@/lib/supabase/server';
import {
  SINGLE_VALUED_FIELDS,
  extractClaimsWithGemini,
  normalizeClaimValue,
} from '@/lib/extract';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_SINGLE_PHOTO_BYTES,
  itemConditionSchema,
  mimeToExtension,
  urlsMatchSameProduct,
  validateHttpUrl,
} from '@/lib/validation';
import type { ClaimRow, ItemRow, SourceType } from '@/types/database';

const MAX_TEXT_LENGTH = 60_000;
const MAX_IMAGE_URLS = 12;

const sourceTypeSchema = z.enum(['shortcut', 'text', 'url', 'screenshot', 'playwright']);

const jsonCaptureSchema = z.object({
  item_id: z.string().uuid().optional().nullable(),
  label: z.string().trim().max(120).optional().nullable(),
  condition: itemConditionSchema.optional(),
  source_type: sourceTypeSchema.optional(),
  url: z.string().trim().max(2048).optional().nullable(),
  page_title: z.string().trim().max(500).optional().nullable(),
  visible_text: z.string().max(MAX_TEXT_LENGTH).optional().nullable(),
  pasted_text: z.string().max(MAX_TEXT_LENGTH).optional().nullable(),
  screenshot_base64: z.string().optional().nullable(),
  screenshot_mime: z.string().optional().nullable(),
  image_urls: z.array(z.string().trim().max(2048)).max(MAX_IMAGE_URLS).optional(),
  skip_extract: z.boolean().optional().default(false),
});

interface ParsedCaptureInput {
  itemId: string | null;
  label: string | null;
  condition: 'new' | 'open_box' | 'like_new' | 'good' | 'fair' | 'for_parts';
  explicitSourceType?: SourceType;
  url: string | null;
  pageTitle: string | null;
  visibleText: string;
  pastedText: string;
  screenshotBuffer: Buffer | null;
  screenshotMimeType: string | null;
  screenshotOriginalName: string | null;
  imageUrls: string[];
  skipExtract: boolean;
}

function parseBase64Screenshot(
  raw: string,
  mimeHint: string | null | undefined
): { buffer: Buffer; mimeType: string } | { error: string } {
  let base64Body = raw.trim();
  let mimeType = (mimeHint ?? '').trim().toLowerCase() || 'image/jpeg';

  const dataUrlMatch = base64Body.match(/^data:([^;]+);base64,([\s\S]+)$/i);
  if (dataUrlMatch) {
    mimeType = dataUrlMatch[1].toLowerCase();
    base64Body = dataUrlMatch[2];
  }

  if (!ALLOWED_IMAGE_MIME_TYPES.has(mimeType)) {
    return { error: `Unsupported screenshot type: ${mimeType}.` };
  }

  const cleaned = base64Body.replace(/\s+/g, '');
  const buffer = Buffer.from(cleaned, 'base64');
  if (buffer.length === 0) {
    return { error: 'Screenshot base64 payload was empty.' };
  }
  if (buffer.length > MAX_SINGLE_PHOTO_BYTES) {
    return { error: 'Screenshot exceeds the 10 MB limit.' };
  }

  return { buffer, mimeType };
}

async function parseCaptureRequest(
  req: NextRequest
): Promise<{ ok: true; input: ParsedCaptureInput } | { ok: false; error: string }> {
  const contentType = (req.headers.get('content-type') ?? '').toLowerCase();

  if (contentType.includes('multipart/form-data')) {
    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      return { ok: false, error: 'Invalid multipart/form-data payload.' };
    }

    const itemIdRaw = String(formData.get('item_id') ?? '').trim();
    if (itemIdRaw && !z.string().uuid().safeParse(itemIdRaw).success) {
      return { ok: false, error: 'Invalid item_id UUID.' };
    }

    const urlRaw = String(formData.get('url') ?? '').trim();
    let validatedUrl: string | null = null;
    if (urlRaw) {
      validatedUrl = validateHttpUrl(urlRaw);
      if (!validatedUrl) {
        return { ok: false, error: 'URL must be a valid http:// or https:// address.' };
      }
    }

    const conditionRaw = String(formData.get('condition') ?? '').trim();
    const conditionParsed = conditionRaw
      ? itemConditionSchema.safeParse(conditionRaw)
      : { success: true as const, data: 'open_box' as const };
    if (!conditionParsed.success) {
      return { ok: false, error: 'Invalid condition value.' };
    }

    const sourceTypeRaw = String(formData.get('source_type') ?? '').trim();
    const sourceTypeParsed = sourceTypeRaw ? sourceTypeSchema.safeParse(sourceTypeRaw) : null;
    if (sourceTypeParsed && !sourceTypeParsed.success) {
      return { ok: false, error: 'Invalid source_type.' };
    }

    let screenshotBuffer: Buffer | null = null;
    let screenshotMimeType: string | null = null;
    let screenshotOriginalName: string | null = null;

    const fileEntry = formData.get('screenshot');
    if (fileEntry instanceof File && fileEntry.size > 0) {
      const mime = fileEntry.type || 'image/jpeg';
      if (!ALLOWED_IMAGE_MIME_TYPES.has(mime)) {
        return { ok: false, error: `Unsupported screenshot type: ${mime}.` };
      }
      if (fileEntry.size > MAX_SINGLE_PHOTO_BYTES) {
        return { ok: false, error: 'Screenshot exceeds the 10 MB limit.' };
      }
      screenshotBuffer = Buffer.from(await fileEntry.arrayBuffer());
      screenshotMimeType = mime;
      screenshotOriginalName = fileEntry.name.slice(0, 120);
    }

    const rawImageUrls = String(formData.get('image_urls') ?? '').trim();
    let imageUrls: string[] = [];
    if (rawImageUrls) {
      try {
        const parsedArr = JSON.parse(rawImageUrls);
        if (Array.isArray(parsedArr)) {
          imageUrls = parsedArr
            .map((u) => validateHttpUrl(String(u)))
            .filter((u): u is string => Boolean(u))
            .slice(0, MAX_IMAGE_URLS);
        }
      } catch {
        imageUrls = [];
      }
    }

    return {
      ok: true,
      input: {
        itemId: itemIdRaw || null,
        label: String(formData.get('label') ?? '').trim().slice(0, 120) || null,
        condition: conditionParsed.data,
        explicitSourceType: sourceTypeParsed?.success ? sourceTypeParsed.data : undefined,
        url: validatedUrl,
        pageTitle: String(formData.get('page_title') ?? '').trim().slice(0, 500) || null,
        visibleText: String(formData.get('visible_text') ?? '').slice(0, MAX_TEXT_LENGTH),
        pastedText: String(formData.get('pasted_text') ?? '').slice(0, MAX_TEXT_LENGTH),
        screenshotBuffer,
        screenshotMimeType,
        screenshotOriginalName,
        imageUrls,
        skipExtract: String(formData.get('skip_extract') ?? '').toLowerCase() === 'true',
      },
    };
  }

  // Default: JSON body (used by iOS Shortcut & Phase 3 local worker)
  let rawJson: unknown;
  try {
    rawJson = await req.json();
  } catch {
    return { ok: false, error: 'Expected application/json or multipart/form-data payload.' };
  }

  const parsed = jsonCaptureSchema.safeParse(rawJson);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Invalid capture request payload.',
    };
  }

  let validatedUrl: string | null = null;
  if (parsed.data.url) {
    validatedUrl = validateHttpUrl(parsed.data.url);
    if (!validatedUrl) {
      return { ok: false, error: 'URL must be a valid http:// or https:// address.' };
    }
  }

  let screenshotBuffer: Buffer | null = null;
  let screenshotMimeType: string | null = null;
  if (parsed.data.screenshot_base64) {
    const decoded = parseBase64Screenshot(
      parsed.data.screenshot_base64,
      parsed.data.screenshot_mime
    );
    if ('error' in decoded) {
      return { ok: false, error: decoded.error };
    }
    screenshotBuffer = decoded.buffer;
    screenshotMimeType = decoded.mimeType;
  }

  const imageUrls = (parsed.data.image_urls ?? [])
    .map((u) => validateHttpUrl(u))
    .filter((u): u is string => Boolean(u))
    .slice(0, MAX_IMAGE_URLS);

  return {
    ok: true,
    input: {
      itemId: parsed.data.item_id ?? null,
      label: parsed.data.label ?? null,
      condition: parsed.data.condition ?? 'open_box',
      explicitSourceType: parsed.data.source_type,
      url: validatedUrl,
      pageTitle: parsed.data.page_title ?? null,
      visibleText: parsed.data.visible_text ?? '',
      pastedText: parsed.data.pasted_text ?? '',
      screenshotBuffer,
      screenshotMimeType,
      screenshotOriginalName: screenshotBuffer ? 'screenshot' : null,
      imageUrls,
      skipExtract: parsed.data.skip_extract ?? false,
    },
  };
}

function inferSourceType(input: ParsedCaptureInput, authMethod: string): SourceType {
  if (input.explicitSourceType) return input.explicitSourceType;
  if (input.screenshotBuffer && !input.visibleText.trim() && !input.pastedText.trim()) {
    return 'screenshot';
  }
  if (authMethod === 'token' || authMethod === 'pin') {
    return 'shortcut';
  }
  if (input.pastedText.trim() && !input.visibleText.trim()) {
    return 'text';
  }
  if (input.url && !input.visibleText.trim() && !input.pastedText.trim()) {
    return 'url';
  }
  return 'text';
}

export async function POST(req: NextRequest) {
  const auth = await requireCaptureAuth(req);
  if (!auth.ok) {
    return auth.response;
  }

  const env = getServerEnv();
  if (!env.hasSupabaseConfig) {
    return NextResponse.json(
      { error: 'Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.' },
      { status: 503 }
    );
  }

  const parsed = await parseCaptureRequest(req);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const { input } = parsed;
  const combinedText = [input.visibleText.trim(), input.pastedText.trim()]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, MAX_TEXT_LENGTH);

  if (!input.itemId && !input.url && !input.pageTitle && !combinedText && !input.screenshotBuffer) {
    return NextResponse.json(
      { error: 'Provide at least one of: item_id, url, page_title, visible_text, pasted_text, or screenshot.' },
      { status: 400 }
    );
  }

  const supabase = getSupabaseAdmin();

  // 1. Resolve target item:
  //    a) Explicit item_id -> attach to it (and inherit its Phase 1 source_url if omitted)
  //    b) No item_id, but URL provided -> match existing item by Amazon ASIN or normalized URL
  //    c) Otherwise -> create a new item using whatever info was provided
  let item: ItemRow | null = null;
  let createdNewItem = false;
  let matchedExistingByUrl = false;
  let effectiveUrl: string | null = input.url;

  if (input.itemId) {
    const { data: existing, error: existingErr } = await supabase
      .from('items')
      .select('*')
      .eq('id', input.itemId)
      .single();

    if (existingErr || !existing) {
      return NextResponse.json({ error: 'Target item not found.' }, { status: 404 });
    }
    item = existing as ItemRow;

    // Pull product link from Phase 1 item if caller did not pass one explicitly.
    if (!effectiveUrl && item.source_url) {
      effectiveUrl = item.source_url;
    }
  } else if (effectiveUrl) {
    const { data: candidates } = await supabase
      .from('items')
      .select('*')
      .not('source_url', 'is', null)
      .order('created_at', { ascending: false })
      .limit(100);

    const matched = ((candidates ?? []) as ItemRow[]).find(
      (candidate) => candidate.source_url && urlsMatchSameProduct(candidate.source_url, effectiveUrl!)
    );

    if (matched) {
      item = matched;
      matchedExistingByUrl = true;
    }
  }

  if (!item) {
    const derivedLabel = input.label || (input.pageTitle ? input.pageTitle.slice(0, 120) : null);
    const { data: created, error: createErr } = await supabase
      .from('items')
      .insert({
        label: derivedLabel,
        status: 'captured',
        condition: input.condition,
        notes: '',
        missing_items: '',
        source_url: effectiveUrl,
        currency: 'CAD',
      })
      .select('*')
      .single();

    if (createErr || !created) {
      return NextResponse.json(
        { error: createErr?.message ?? 'Failed to create item.' },
        { status: 500 }
      );
    }
    item = created as ItemRow;
    createdNewItem = true;
  }

  if (!effectiveUrl && !input.pageTitle && !combinedText && !input.screenshotBuffer) {
    if (createdNewItem) {
      await supabase.from('items').delete().eq('id', item.id);
    }
    return NextResponse.json(
      {
        error:
          'This item has no saved product link. Provide pasted text, a screenshot, a page title, or a URL.',
      },
      { status: 400 }
    );
  }

  // 2. Upload screenshot to private storage (if supplied)
  let screenshotStoragePath: string | null = null;
  if (input.screenshotBuffer && input.screenshotMimeType) {
    const ext = mimeToExtension(input.screenshotMimeType);
    screenshotStoragePath = `items/${item.id}/screenshots/${crypto.randomUUID()}.${ext}`;
    try {
      await uploadStorageObjectWithRetry(
        screenshotStoragePath,
        input.screenshotBuffer,
        input.screenshotMimeType
      );
    } catch (err) {
      if (createdNewItem) {
        await supabase.from('items').delete().eq('id', item.id);
      }
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Screenshot upload failed.' },
        { status: 500 }
      );
    }
  }

  // 3. Store the captured source record
  const sourceType = inferSourceType(input, auth.method);
  const canExtract =
    !input.skipExtract &&
    env.hasGeminiConfig &&
    Boolean(combinedText || input.pageTitle || input.screenshotBuffer);

  const initialCaptureStatus = canExtract
    ? 'processing'
    : effectiveUrl && !combinedText && !input.screenshotBuffer
      ? 'pending'
      : 'stored';

  const { data: createdSource, error: sourceErr } = await supabase
    .from('sources')
    .insert({
      item_id: item.id,
      type: sourceType,
      url: effectiveUrl,
      page_title: input.pageTitle,
      raw_text: combinedText || null,
      storage_path: screenshotStoragePath,
      capture_status: initialCaptureStatus,
      metadata: {
        auth_method: auth.method,
        matched_existing_by_url: matchedExistingByUrl,
        inherited_phase1_url: Boolean(!input.url && effectiveUrl),
        has_screenshot: Boolean(screenshotStoragePath),
        screenshot_name: input.screenshotOriginalName,
        visible_text_len: input.visibleText.length,
        pasted_text_len: input.pastedText.length,
        image_url_count: input.imageUrls.length,
      },
    })
    .select('*')
    .single();

  if (sourceErr || !createdSource) {
    return NextResponse.json(
      { error: sourceErr?.message ?? 'Failed to save source.' },
      { status: 500 }
    );
  }

  // Store optional Amazon/source fallback image URLs as metadata sources (not downloaded automatically)
  if (input.imageUrls.length > 0) {
    const photoMetaRows = input.imageUrls.map((imgUrl, index) => ({
      item_id: item!.id,
      type: 'amazon_photo' as const,
      url: imgUrl,
      capture_status: 'stored' as const,
      metadata: {
        order: index,
        from_source_id: createdSource.id,
      },
    }));
    await supabase.from('sources').insert(photoMetaRows);
  }

  // Fill item's source_url / label if previously blank
  const itemPatch: Record<string, unknown> = {};
  if (!item.source_url && effectiveUrl) itemPatch.source_url = effectiveUrl;
  if (!item.label && input.pageTitle) itemPatch.label = input.pageTitle.slice(0, 120);
  if (Object.keys(itemPatch).length > 0) {
    await supabase.from('items').update(itemPatch).eq('id', item.id);
    item = { ...item, ...itemPatch } as ItemRow;
  }

  await supabase.from('events').insert({
    item_id: item.id,
    type: 'source_captured',
    payload: {
      source_id: createdSource.id,
      source_type: sourceType,
      auth_method: auth.method,
      matched_existing_by_url: matchedExistingByUrl,
      has_url: Boolean(effectiveUrl),
      has_screenshot: Boolean(screenshotStoragePath),
      text_length: combinedText.length,
      image_url_count: input.imageUrls.length,
    },
  });

  // 4. If extraction is skipped or Gemini isn't configured, return cleanly with stored source
  if (!canExtract) {
    return NextResponse.json(
      {
        ok: true,
        item_id: item.id,
        source_id: createdSource.id,
        capture_status: initialCaptureStatus,
        extracted_claims: [],
        rejected_count: 0,
        conflicts_found: 0,
        warning:
          !input.skipExtract && !env.hasGeminiConfig
            ? 'Source stored, but GEMINI_API_KEY is not configured yet so claim extraction was skipped.'
            : null,
      },
      { status: 201 }
    );
  }

  // 5. Run Gemini extraction + deterministic verbatim quote verification
  try {
    const extraction = await extractClaimsWithGemini({
      pageTitle: input.pageTitle,
      sourceText: combinedText,
      screenshotBase64: input.screenshotBuffer ? input.screenshotBuffer.toString('base64') : null,
      screenshotMimeType: input.screenshotMimeType,
    });

    // Check existing non-rejected claims for conflicts
    const { data: existingClaimsData } = await supabase
      .from('claims')
      .select('*')
      .eq('item_id', item.id)
      .neq('status', 'rejected');

    const existingClaims = (existingClaimsData ?? []) as ClaimRow[];
    let conflictsFound = 0;
    const conflictingExistingIds = new Set<string>();

    const rowsToInsert = extraction.verified.map((candidate) => {
      let status: 'pending' | 'conflict' = 'pending';

      if (SINGLE_VALUED_FIELDS.has(candidate.field)) {
        const candidateNorm = normalizeClaimValue(candidate.value);
        const clashes = existingClaims.filter(
          (ec) =>
            ec.field === candidate.field &&
            normalizeClaimValue(ec.value) !== candidateNorm
        );

        if (clashes.length > 0) {
          status = 'conflict';
          conflictsFound += 1;
          for (const clash of clashes) {
            if (clash.status === 'pending') {
              conflictingExistingIds.add(clash.id);
            }
          }
        }
      }

      return {
        item_id: item!.id,
        source_id: createdSource.id,
        field: candidate.field,
        value: candidate.value,
        evidence_quote: candidate.evidence_quote,
        confidence: candidate.confidence,
        status,
        overridden_by_user: false,
      };
    });

    let insertedClaims: ClaimRow[] = [];
    if (rowsToInsert.length > 0) {
      const { data: inserted, error: claimInsertErr } = await supabase
        .from('claims')
        .insert(rowsToInsert)
        .select('*');

      if (claimInsertErr) {
        throw new Error(`Failed to store claims: ${claimInsertErr.message}`);
      }
      insertedClaims = (inserted ?? []) as ClaimRow[];
    }

    if (conflictingExistingIds.size > 0) {
      await supabase
        .from('claims')
        .update({ status: 'conflict' })
        .in('id', Array.from(conflictingExistingIds));
    }

    await supabase
      .from('sources')
      .update({
        capture_status: 'extracted',
        last_error: null,
      })
      .eq('id', createdSource.id);

    // If this item had a pending Phase 1 URL source matching the same product, mark it extracted.
    if (effectiveUrl && insertedClaims.length > 0) {
      const { data: pendingUrlSources } = await supabase
        .from('sources')
        .select('id, url')
        .eq('item_id', item.id)
        .eq('type', 'url')
        .eq('capture_status', 'pending');

      const matchingPendingIds = (pendingUrlSources ?? [])
        .filter((s) => s.url && urlsMatchSameProduct(s.url as string, effectiveUrl!))
        .map((s) => s.id as string);

      if (matchingPendingIds.length > 0) {
        await supabase
          .from('sources')
          .update({ capture_status: 'extracted', last_error: null })
          .in('id', matchingPendingIds);
      }
    }

    // Update item status based on extraction outcome
    const nextItemStatus =
      conflictsFound > 0 || item.status === 'needs_review'
        ? 'needs_review'
        : insertedClaims.length > 0 && item.status === 'captured'
          ? 'enriched'
          : item.status;

    if (nextItemStatus !== item.status) {
      await supabase
        .from('items')
        .update({ status: nextItemStatus })
        .eq('id', item.id);
    }

    await supabase.from('events').insert({
      item_id: item.id,
      type: 'claims_extracted',
      payload: {
        source_id: createdSource.id,
        model: extraction.model,
        verified_count: insertedClaims.length,
        rejected_unverified_count: extraction.rejected.length,
        conflicts_found: conflictsFound,
      },
    });

    if (extraction.rejected.length > 0) {
      await supabase.from('events').insert({
        item_id: item.id,
        type: 'claims_rejected_unverified',
        payload: {
          source_id: createdSource.id,
          rejected: extraction.rejected.slice(0, 20),
        },
      });
    }

    return NextResponse.json(
      {
        ok: true,
        item_id: item.id,
        source_id: createdSource.id,
        capture_status: 'extracted',
        item_status: nextItemStatus,
        model: extraction.model,
        extracted_claims: insertedClaims,
        rejected_count: extraction.rejected.length,
        conflicts_found: conflictsFound,
      },
      { status: 201 }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Claim extraction failed.';
    await supabase
      .from('sources')
      .update({
        capture_status: 'failed',
        last_error: message.slice(0, 1000),
      })
      .eq('id', createdSource.id);

    await supabase.from('events').insert({
      item_id: item.id,
      type: 'extraction_failed',
      payload: {
        source_id: createdSource.id,
        error: message.slice(0, 500),
      },
    });

    return NextResponse.json(
      {
        ok: false,
        item_id: item.id,
        source_id: createdSource.id,
        capture_status: 'failed',
        error: `Source saved, but extraction failed: ${message}`,
      },
      { status: 502 }
    );
  }
}
