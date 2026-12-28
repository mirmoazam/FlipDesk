import { getEbayStock, setEbayQuantity, withdrawEbayOffer } from '@/lib/ebay';
import { getServerEnv } from '@/lib/env';
import { listingSku } from '@/lib/listing-push';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { getWebsiteStock, setWebsiteQuantity, unpublishWebsiteProduct } from '@/lib/woocommerce';
import type { ItemRow, ListingRow } from '@/types/database';

/**
 * Finds units sold on eBay or the website and brings the other channel in line:
 * lower stock while some are left, deactivated once none are.
 *
 * Only a sale changes anything. Sales come from each site's own running "sold"
 * count, compared with the count already dealt with (kept on the listing row),
 * so running twice, or a listing that merely ended, never counts as a sale.
 */

type Channel = 'ebay' | 'website';

const SEEN_KEY: Record<Channel, string> = { ebay: '_ebay_sold_seen', website: '_woo_sold_seen' };
const CONCURRENCY = 4;
const TIME_BUDGET_MS = 40_000;

interface ChannelState {
  live: boolean;
  quantity: number;
  /** Units sold since this listing (`ref`) was created. */
  sold: number;
  ref: string;
  setQuantity: (quantity: number) => Promise<void>;
  deactivate: () => Promise<void>;
}

export interface SalesSyncReport {
  checked: number;
  sold: Array<{ id: string; label: string }>;
  updated: Array<{ id: string; label: string; left: number }>;
  problems: Array<{ id: string; label: string; message: string }>;
  /** Items left for the next run because time ran out. */
  skipped: number;
}

/** Listing fields that record the sold count as dealt with. */
export function soldSeen(channel: Channel, ref: string, sold: number): Record<string, string> {
  return { [SEEN_KEY[channel]]: `${ref}:${sold}` };
}

/** Units sold since the last time this was recorded. A new listing starts again from zero. */
export function newlySold(
  specifics: Record<string, string>,
  channel: Channel,
  state: Pick<ChannelState, 'ref' | 'sold' | 'live' | 'quantity'>
): number {
  const [ref, count] = (specifics[SEEN_KEY[channel]] ?? '').split(':');
  const seen = ref === state.ref ? Number(count) || 0 : 0;
  const counted = Math.max(0, state.sold - seen);
  // eBay may drop the sold count with an ended listing. FlipDesk never sets the
  // stock to 0, so "ended with 0 left" still means it sold out.
  return counted === 0 && channel === 'ebay' && !state.live && state.quantity === 0
    ? Number.POSITIVE_INFINITY
    : counted;
}

async function readChannel(item: ItemRow, listing: ListingRow): Promise<ChannelState | null> {
  const { ebay, website } = getServerEnv();
  const sku = listingSku(item);
  if (listing.platform === 'ebay') {
    if (!ebay.hasUserToken) throw new Error('eBay is not connected.');
    const s = await getEbayStock(sku);
    return (
      s && {
        ...s,
        ref: s.listingId ?? listing.item_specifics._ebay_listing_id ?? '',
        setQuantity: (q) => setEbayQuantity(sku, s.offerId, q),
        deactivate: () => withdrawEbayOffer(s.offerId),
      }
    );
  }
  if (!website.ready) throw new Error('The website is not connected.');
  const s = await getWebsiteStock(sku, listing.item_specifics._woo_product_id);
  return (
    s && {
      ...s,
      ref: s.productId,
      setQuantity: (q) => setWebsiteQuantity(s.productId, q),
      deactivate: () => unpublishWebsiteProduct(s.productId),
    }
  );
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : 'Could not reach this site.');

async function syncItem(item: ItemRow, listings: ListingRow[], report: SalesSyncReport): Promise<void> {
  const supabase = getSupabaseAdmin();
  const label = item.label || 'Untitled item';
  const problem = (message: string) => report.problems.push({ id: item.id, label, message });
  const nameOf = (l: ListingRow) => (l.platform === 'ebay' ? 'eBay' : 'FrugalXPress');

  // Any site that could not be read or changed. The sale then stays open for the next run.
  let failed = false;
  const channels = (
    await Promise.all(
      listings.map(async (listing) => {
        try {
          const state = await readChannel(item, listing);
          if (!state) {
            if (item.status === 'sold') {
              await supabase
                .from('listings')
                .update({ status: 'draft', external_url: null })
                .eq('id', listing.id);
              return null;
            }
            problem(`${nameOf(listing)}: the listing is no longer there. Nothing was changed.`);
            return null;
          }
          const sold = newlySold(listing.item_specifics, listing.platform as Channel, state);
          if (!state.live && sold === 0 && item.status !== 'sold') {
            problem(
              `${nameOf(listing)}: the listing has ended, but no sale is recorded. If it sold, set the item to Sold.`
            );
          }
          return { listing, state, sold };
        } catch (err) {
          failed = true;
          problem(`${nameOf(listing)} could not be checked: ${messageOf(err)}`);
          return null;
        }
      })
    )
  ).filter((c) => c !== null);

  const soldNow = channels.reduce((sum, c) => sum + c.sold, 0);
  if (soldNow === 0 && item.status !== 'sold') return;

  const total = item.quantity ?? 1;
  const left = item.status === 'sold' ? 0 : Math.max(0, total - soldNow);

  // Sites first, records second: if a site fails, the next run sees the same sale and retries.
  await Promise.all(
    channels.map(async ({ listing, state }) => {
      try {
        if (!state.live || state.quantity <= left) return;
        if (left > 0) await state.setQuantity(left);
        else await state.deactivate();
      } catch (err) {
        failed = true;
        problem(
          `Sold, but ${nameOf(listing)} could NOT be ${left > 0 ? 'lowered' : 'deactivated'}: ${messageOf(err)} Do it there yourself, or check again.`
        );
      }
    })
  );
  if (failed && left > 0) return;

  const saves = await Promise.all(
    channels.map(async ({ listing, state, sold }) => {
      // Still live with stock means deactivating it failed: keep it as posted for the next run.
      if (failed && state.live && state.quantity > 0) return { error: null };
      const specifics: Record<string, string> = {
        ...listing.item_specifics,
        ...soldSeen(listing.platform as Channel, state.ref, state.sold),
      };
      const closed = left === 0;
      if (closed) delete specifics._ebay_listing_id;
      return supabase
        .from('listings')
        .update({
          item_specifics: specifics,
          ...(closed ? { status: sold > 0 ? 'sold' : 'draft' } : {}),
          ...(closed && sold === 0 ? { external_url: null } : {}),
        })
        .eq('id', listing.id);
    })
  );
  const itemSave =
    item.status === 'sold'
      ? { error: null }
      : await supabase
          .from('items')
          .update(left > 0 ? { quantity: left } : { status: 'sold', sold_at: new Date().toISOString() })
          .eq('id', item.id);
  const saveError = [...saves, itemSave].find((r) => r.error)?.error;
  if (saveError) problem(`A sale was found, but FlipDesk could not record it: ${saveError.message}`);

  if (left > 0) report.updated.push({ id: item.id, label, left });
  else report.sold.push({ id: item.id, label });
  await supabase.from('events').insert({
    item_id: item.id,
    type: left > 0 ? 'sale_detected' : 'sold_out_synced',
    payload: {
      left,
      channels: channels.map((c) => ({
        platform: c.listing.platform,
        sold: Number.isFinite(c.sold) ? c.sold : 'sold out',
      })),
    },
  });
}

export async function runSalesSync(trigger: 'scheduled' | 'manual'): Promise<SalesSyncReport> {
  const started = Date.now();
  const supabase = getSupabaseAdmin();
  const report: SalesSyncReport = { checked: 0, sold: [], updated: [], problems: [], skipped: 0 };

  const { data: listingData, error: listingError } = await supabase
    .from('listings')
    .select('*')
    .in('platform', ['ebay', 'website'])
    .eq('status', 'posted');
  if (listingError) throw new Error(`Could not load listings: ${listingError.message}`);
  const listings = (listingData ?? []) as ListingRow[];

  if (listings.length > 0) {
    const { data: itemData, error: itemError } = await supabase
      .from('items')
      .select('*')
      .in('id', [...new Set(listings.map((l) => l.item_id))]);
    if (itemError) throw new Error(`Could not load items: ${itemError.message}`);
    const queue = [...((itemData ?? []) as ItemRow[])];

    await Promise.all(
      Array.from({ length: CONCURRENCY }, async () => {
        while (queue.length > 0 && Date.now() - started < TIME_BUDGET_MS) {
          const item = queue.shift()!;
          report.checked += 1;
          try {
            await syncItem(item, listings.filter((l) => l.item_id === item.id), report);
          } catch (err) {
            report.problems.push({ id: item.id, label: item.label || 'Untitled item', message: messageOf(err) });
          }
        }
      })
    );
    report.skipped = queue.length;
  }

  await supabase.from('events').insert({ type: 'sales_sync', payload: { trigger, ...report } });
  return report;
}
