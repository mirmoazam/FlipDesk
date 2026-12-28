import https from 'node:https';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/guard';
import { getSupabaseAdmin } from '@/lib/supabase/server';

const ALLOWED_AMAZON_IMAGE_HOSTS = /(^|\.)(media-amazon\.com|ssl-images-amazon\.com|images-amazon\.com)$/i;

function fetchBinaryOnce(targetUrl: string): Promise<{ status: number; contentType: string; data: Buffer }> {
  const url = new URL(targetUrl);
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: url.hostname,
        port: 443,
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        agent: false,
        timeout: 15_000,
        headers: { Connection: 'close' },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        res.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total > 8 * 1024 * 1024) {
            req.destroy(new Error('Image too large'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            contentType: String(res.headers['content-type'] ?? 'image/jpeg'),
            data: Buffer.concat(chunks),
          });
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('Image fetch timed out')));
    req.on('error', reject);
    req.end();
  });
}

/**
 * Authenticated proxy for stored Amazon fallback photo references ONLY.
 * Strictly validates item ownership, source type = 'amazon_photo', and Amazon CDN host.
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authError = await requireApiAuth(req);
  if (authError) return authError;

  const { id: itemId } = await context.params;
  const sourceId = req.nextUrl.searchParams.get('source_id') ?? '';
  if (!z.string().uuid().safeParse(itemId).success || !z.string().uuid().safeParse(sourceId).success) {
    return NextResponse.json({ error: 'Invalid ID.' }, { status: 400 });
  }

  const supabase = getSupabaseAdmin();
  const { data: source, error } = await supabase
    .from('sources')
    .select('url, type')
    .eq('id', sourceId)
    .eq('item_id', itemId)
    .eq('type', 'amazon_photo')
    .maybeSingle();

  if (error || !source?.url) {
    return NextResponse.json({ error: 'Fallback photo not found.' }, { status: 404 });
  }

  let parsed: URL;
  try {
    parsed = new URL(source.url as string);
  } catch {
    return NextResponse.json({ error: 'Invalid photo URL.' }, { status: 400 });
  }

  if (parsed.protocol !== 'https:' || !ALLOWED_AMAZON_IMAGE_HOSTS.test(parsed.hostname)) {
    return NextResponse.json({ error: 'Photo host is not permitted for proxying.' }, { status: 403 });
  }

  try {
    const img = await fetchBinaryOnce(parsed.toString());
    if (img.status < 200 || img.status >= 300 || !img.contentType.startsWith('image/')) {
      return NextResponse.json({ error: 'Could not retrieve fallback photo.' }, { status: 502 });
    }
    return new NextResponse(new Uint8Array(img.data), {
      status: 200,
      headers: {
        'Content-Type': img.contentType,
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return NextResponse.json({ error: 'Failed to download fallback photo.' }, { status: 502 });
  }
}
