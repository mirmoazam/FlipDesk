import { NextRequest, NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth/guard';
import { getServerEnv } from '@/lib/env';
import { runSalesSync } from '@/lib/sales-sync';
import { getSupabaseAdmin } from '@/lib/supabase/server';

export const maxDuration = 60;

/** The last check, plus sold items whose Facebook listing the user still has to delete. */
async function status() {
  const supabase = getSupabaseAdmin();
  const [{ data: last }, { data: facebook }] = await Promise.all([
    supabase
      .from('events')
      .select('created_at, payload')
      .eq('type', 'sales_sync')
      .order('created_at', { ascending: false })
      .limit(1),
    supabase.from('listings').select('item_id').eq('platform', 'facebook').eq('status', 'posted'),
  ]);
  const ids = (facebook ?? []).map((l) => l.item_id as string);
  const { data: sold } = ids.length
    ? await supabase.from('items').select('id, label').in('id', ids).eq('status', 'sold')
    : { data: [] };
  return {
    scheduleReady: Boolean(getServerEnv().cronSecret),
    last: last?.[0] ?? null,
    facebookToDelete: (sold ?? []).map((i) => ({ id: i.id, label: i.label || 'Untitled item' })),
  };
}

export async function GET(req: NextRequest) {
  const authError = await requireApiAuth(req);
  if (authError) return authError;
  return NextResponse.json(await status());
}

export async function POST(req: NextRequest) {
  const authError = await requireApiAuth(req);
  if (authError) return authError;
  try {
    await runSalesSync('manual');
    return NextResponse.json(await status());
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not check for sales.' },
      { status: 500 }
    );
  }
}
