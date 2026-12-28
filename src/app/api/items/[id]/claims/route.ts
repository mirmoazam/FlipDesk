import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/guard';
import { getServerEnv } from '@/lib/env';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { SINGLE_VALUED_FIELDS } from '@/lib/marketplace-fields';
import { buildProductSnapshot } from '@/lib/listing-generator';
import type { ClaimRow, ItemRow } from '@/types/database';

const claimPatchSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('update_claim'),
    claim_id: z.string().uuid(),
    status: z.enum(['pending', 'approved', 'rejected']),
    value: z.string().trim().min(1).max(500).optional(),
    reject_other_conflicts: z.boolean().optional().default(false),
  }),
  z.object({
    action: z.literal('approve_all_non_conflicting'),
  }),
]);

export async function PATCH(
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

  const parsed = claimPatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid claim update payload.' },
      { status: 400 }
    );
  }

  const env = getServerEnv();
  if (!env.hasSupabaseConfig) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  const supabase = getSupabaseAdmin();
  const { data: itemRow, error: itemErr } = await supabase
    .from('items')
    .select('*')
    .eq('id', itemId)
    .single();

  if (itemErr || !itemRow) {
    return NextResponse.json({ error: 'Item not found.' }, { status: 404 });
  }
  const item = itemRow as ItemRow;

  if (parsed.data.action === 'approve_all_non_conflicting') {
    await supabase
      .from('claims')
      .update({ status: 'approved' })
      .eq('item_id', itemId)
      .eq('status', 'pending');

    await supabase.from('events').insert({
      item_id: itemId,
      type: 'claims_bulk_approved',
      payload: { skipped_conflicts: true },
    });
  } else {
    const { claim_id, status, value, reject_other_conflicts } = parsed.data;
    const { data: targetClaim, error: targetErr } = await supabase
      .from('claims')
      .select('*')
      .eq('id', claim_id)
      .eq('item_id', itemId)
      .single();

    if (targetErr || !targetClaim) {
      return NextResponse.json({ error: 'Claim not found.' }, { status: 404 });
    }

    const existing = targetClaim as ClaimRow;
    const patch: Record<string, unknown> = { status };
    if (value !== undefined && value !== existing.value) {
      patch.value = value;
      patch.overridden_by_user = true;
    }

    const { error: updateErr } = await supabase
      .from('claims')
      .update(patch)
      .eq('id', claim_id)
      .eq('item_id', itemId);

    if (updateErr) {
      return NextResponse.json({ error: updateErr.message }, { status: 500 });
    }

    // If resolving a conflict by approving one value, optionally reject competing claims for that field.
    if (
      status === 'approved' &&
      reject_other_conflicts &&
      SINGLE_VALUED_FIELDS.has(existing.field)
    ) {
      await supabase
        .from('claims')
        .update({ status: 'rejected' })
        .eq('item_id', itemId)
        .eq('field', existing.field)
        .neq('id', claim_id)
        .in('status', ['conflict', 'pending']);
    }

    await supabase.from('events').insert({
      item_id: itemId,
      type: 'claim_reviewed',
      payload: {
        claim_id,
        field: existing.field,
        status,
        overridden_by_user: Boolean(patch.overridden_by_user),
      },
    });
  }

  // Re-read all claims, sync products snapshot from approved facts ONLY + inspection overrides.
  const { data: allClaimsData } = await supabase
    .from('claims')
    .select('*')
    .eq('item_id', itemId)
    .order('created_at', { ascending: true });

  const allClaims = (allClaimsData ?? []) as ClaimRow[];
  const approvedClaims = allClaims.filter((c) => c.status === 'approved');
  const unresolvedConflicts = allClaims.filter((c) => c.status === 'conflict').length;

  const snapshot = buildProductSnapshot(item, approvedClaims);
  const { data: upsertedProduct } = await supabase
    .from('products')
    .upsert({ item_id: itemId, ...snapshot }, { onConflict: 'item_id' })
    .select('*')
    .single();

  // Transition item status cleanly without overriding listed/sold states.
  let nextStatus = item.status;
  if (item.status !== 'listed' && item.status !== 'sold') {
    if (unresolvedConflicts > 0) {
      nextStatus = 'needs_review';
    } else if (approvedClaims.length > 0) {
      nextStatus = 'ready';
    } else if (allClaims.length > 0) {
      nextStatus = 'enriched';
    }
  }

  if (nextStatus !== item.status) {
    await supabase.from('items').update({ status: nextStatus }).eq('id', itemId);
  }

  return NextResponse.json({
    ok: true,
    item_status: nextStatus,
    claims: allClaims,
    product: upsertedProduct ?? null,
    unresolved_conflicts: unresolvedConflicts,
    approved_count: approvedClaims.length,
  });
}
