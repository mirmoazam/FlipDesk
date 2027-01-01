import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/guard';
import { getEbayCategoryName, resolveEbayCondition } from '@/lib/ebay';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import type { ItemRow } from '@/types/database';

const querySchema = z.object({ item_id: z.string().uuid(), category_id: z.string().regex(/^\d{1,12}$/) });

/** The category's name, and what condition eBay will show buyers for this item in it. */
export async function GET(req: NextRequest) {
  const authError = await requireApiAuth(req);
  if (authError) return authError;

  const parsed = querySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });

  const { data } = await getSupabaseAdmin()
    .from('items')
    .select('condition')
    .eq('id', parsed.data.item_id)
    .maybeSingle();
  if (!data) return NextResponse.json({ error: 'Item not found.' }, { status: 404 });

  const categoryName = await getEbayCategoryName(parsed.data.category_id);
  try {
    const { label, exact } = await resolveEbayCondition(
      (data as Pick<ItemRow, 'condition'>).condition,
      parsed.data.category_id
    );
    return NextResponse.json({ categoryName, label, exact, error: null });
  } catch (err) {
    return NextResponse.json({
      categoryName,
      label: null,
      exact: false,
      error: err instanceof Error ? err.message : 'Could not check the condition.',
    });
  }
}
