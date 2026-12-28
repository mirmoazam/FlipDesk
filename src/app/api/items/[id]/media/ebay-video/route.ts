import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/guard';
import { getEbayVideoStatus, uploadEbayVideo, type EbayVideoStatus } from '@/lib/ebay';
import { getServerEnv } from '@/lib/env';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import type { SourceRow } from '@/types/database';

// Copying the video from storage to eBay takes a while.
export const maxDuration = 60;

/**
 * Makes sure the item's first video is on eBay and reports how far it is.
 * Safe to call repeatedly: it uploads once, then only checks the status.
 */
export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const authError = await requireApiAuth(req);
  if (authError) return authError;

  const { id: itemId } = await context.params;
  if (!z.string().uuid().safeParse(itemId).success) {
    return NextResponse.json({ error: 'Invalid item ID.' }, { status: 400 });
  }

  const { ebay, storageBucket } = getServerEnv();
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('sources')
    .select('*')
    .eq('item_id', itemId)
    .eq('type', 'video')
    .order('created_at', { ascending: true });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const video = ((data ?? []) as SourceRow[])[0];
  if (!video?.storage_path) return NextResponse.json({ status: 'NONE', message: '' });
  if (ebay.env !== 'production') {
    return NextResponse.json({ status: 'FAILED', message: 'eBay’s sandbox does not support video.' });
  }

  async function save(videoId: string, status: EbayVideoStatus) {
    const { error: saveError } = await supabase
      .from('sources')
      .update({
        metadata: {
          ...video.metadata,
          ebay_video_id: videoId,
          ebay_video_env: ebay.env,
          ebay_video_status: status,
        },
      })
      .eq('id', video.id);
    if (saveError) throw new Error(`Could not record the eBay video: ${saveError.message}`);
  }

  try {
    const knownId = video.metadata?.ebay_video_id;
    if (knownId && video.metadata.ebay_video_env === ebay.env) {
      const current = await getEbayVideoStatus(String(knownId));
      if (current) {
        if (current.status !== video.metadata.ebay_video_status) {
          await save(String(knownId), current.status);
        }
        return NextResponse.json(current);
      }
    }

    const { data: blob, error: downloadError } = await supabase.storage
      .from(storageBucket)
      .download(video.storage_path);
    if (downloadError || !blob) throw new Error('Could not read the video from storage.');

    const { data: item } = await supabase.from('items').select('label').eq('id', itemId).single();
    const videoId = await uploadEbayVideo(
      (item?.label as string | null) || 'Item video',
      Buffer.from(await blob.arrayBuffer())
    );
    await save(videoId, 'PROCESSING');
    return NextResponse.json({ status: 'PROCESSING', message: '' });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'eBay video upload failed.' },
      { status: 502 }
    );
  }
}
