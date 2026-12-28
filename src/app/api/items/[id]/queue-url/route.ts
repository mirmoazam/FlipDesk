import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/guard';
import { getServerEnv } from '@/lib/env';
import { getSupabaseAdmin } from '@/lib/supabase/server';

const bodySchema = z.object({
  source_id: z.string().uuid(),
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

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid source_id.' }, { status: 400 });
  }

  const env = getServerEnv();
  if (!env.hasSupabaseConfig) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  const supabase = getSupabaseAdmin();
  const { data: updated, error } = await supabase
    .from('sources')
    .update({
      capture_status: 'pending',
      locked_at: null,
      last_error: null,
    })
    .eq('id', parsed.data.source_id)
    .eq('item_id', itemId)
    .eq('type', 'url')
    .select('id, capture_status')
    .single();

  if (error || !updated) {
    return NextResponse.json({ error: error?.message ?? 'URL source not found.' }, { status: 404 });
  }

  await supabase.from('events').insert({
    item_id: itemId,
    type: 'capture_job_queued',
    payload: { source_id: updated.id },
  });

  return NextResponse.json({ ok: true, source: updated });
}
