import { getSupabaseAdmin } from '@/lib/supabase/server';
import { buildProductSnapshot } from '@/lib/listing-generator';
import type { ClaimRow, ItemRow, ProductRow } from '@/types/database';

/** Finds an already-listed item that is the same product, so a second unit is not listed twice. */

type Specs = Record<string, string | string[]>;
interface Identity {
  label: string | null;
  specs: Specs;
}

const CODE_FIELDS = ['upc', 'ean', 'asin'];
/** Same model, but a different one of these is a different product to a buyer. */
const VARIATION_FIELDS = ['size', 'color', 'capacity', 'style', 'screen_size', 'quantity'];

function norm(value: string | string[] | null | undefined): string {
  const list = Array.isArray(value) ? value : [value ?? ''];
  return list
    .map((v) => v.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''))
    .sort()
    .join('|');
}

export function isSameProduct(a: Identity, b: Identity): boolean {
  const pair = (key: string) => [norm(a.specs[key]), norm(b.specs[key])] as const;
  const equal = (key: string) => {
    const [x, y] = pair(key);
    return Boolean(x) && x === y;
  };
  const differs = (key: string) => {
    const [x, y] = pair(key);
    return Boolean(x) && Boolean(y) && x !== y;
  };

  if (VARIATION_FIELDS.some(differs)) return false;
  if (CODE_FIELDS.some(equal)) return true;
  if (CODE_FIELDS.some(differs)) return false;
  if (equal('brand') && (equal('model') || equal('mpn'))) return true;
  const label = norm(a.label);
  return label.length >= 4 && label === norm(b.label);
}

export interface ListedDuplicate {
  id: string;
  label: string | null;
  quantity: number;
}

export async function findListedDuplicate(item: ItemRow): Promise<ListedDuplicate | null> {
  const supabase = getSupabaseAdmin();
  const { data: others, error } = await supabase
    .from('items')
    .select('*')
    .eq('status', 'listed')
    .eq('condition', item.condition);
  if (error) throw new Error(`Could not check for duplicates: ${error.message}`);

  const candidates = ((others ?? []) as ItemRow[]).filter((o) => o.id !== item.id && !o.merged_into);
  if (candidates.length === 0) return null;

  const [claims, products] = await Promise.all([
    supabase.from('claims').select('*').eq('item_id', item.id).eq('status', 'approved'),
    supabase.from('products').select('*').in('item_id', candidates.map((c) => c.id)),
  ]);
  if (claims.error || products.error) {
    throw new Error(`Could not check for duplicates: ${(claims.error ?? products.error)!.message}`);
  }

  const self: Identity = {
    label: item.label,
    specs: buildProductSnapshot(item, (claims.data ?? []) as ClaimRow[]).specs,
  };
  const specsByItem = new Map(
    ((products.data ?? []) as ProductRow[]).map((p) => [p.item_id, p.specs ?? {}])
  );
  const match = candidates.find((c) =>
    isSameProduct(self, { label: c.label, specs: specsByItem.get(c.id) ?? {} })
  );
  return match ? { id: match.id, label: match.label, quantity: match.quantity ?? 1 } : null;
}

/** Why this item must not get a listing of its own, or null when it may. */
export async function duplicateBlock(
  item: ItemRow,
  alreadyOnChannel: boolean,
  allowDuplicate: boolean
): Promise<string | null> {
  if (item.merged_into) {
    return 'This item is already counted in another listing’s quantity, so it is not posted separately.';
  }
  if (alreadyOnChannel || allowDuplicate) return null;
  const duplicate = await findListedDuplicate(item);
  return duplicate
    ? `Not posted: this looks the same as "${duplicate.label || 'another item'}", which is already listed. Update that listing’s quantity instead, or tick "It’s a different product".`
    : null;
}
