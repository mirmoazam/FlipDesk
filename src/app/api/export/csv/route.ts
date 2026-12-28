import { NextRequest, NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth/guard';
import { getServerEnv } from '@/lib/env';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { escapeCsvCell } from '@/lib/listing-generator';
import type { ItemRow, ListingRow, ProductRow } from '@/types/database';

export async function GET(req: NextRequest) {
  const authError = await requireApiAuth(req);
  if (authError) return authError;

  const env = getServerEnv();
  if (!env.hasSupabaseConfig) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  const supabase = getSupabaseAdmin();
  const [{ data: itemsData, error: itemsErr }, { data: productsData }, { data: listingsData }] =
    await Promise.all([
      supabase.from('items').select('*').order('created_at', { ascending: false }),
      supabase.from('products').select('item_id, brand, model, upc_or_asin, estimated_low_cad, estimated_high_cad'),
      supabase.from('listings').select('item_id, platform, title, price_estimate_cad, status'),
    ]);

  if (itemsErr) {
    return NextResponse.json({ error: itemsErr.message }, { status: 500 });
  }

  const items = (itemsData ?? []) as ItemRow[];
  const productByItem = new Map<string, Partial<ProductRow>>();
  for (const p of (productsData ?? []) as Array<Partial<ProductRow> & { item_id: string }>) {
    productByItem.set(p.item_id, p);
  }

  const ebayByItem = new Map<string, Partial<ListingRow>>();
  const fbByItem = new Map<string, Partial<ListingRow>>();
  const websiteByItem = new Map<string, Partial<ListingRow>>();
  for (const l of (listingsData ?? []) as Array<Partial<ListingRow> & { item_id: string; platform: string }>) {
    if (l.platform === 'ebay') ebayByItem.set(l.item_id, l);
    if (l.platform === 'facebook') fbByItem.set(l.item_id, l);
    if (l.platform === 'website') websiteByItem.set(l.item_id, l);
  }

  const headers = [
    'Item ID',
    'Label',
    'Status',
    'Condition',
    'Currency',
    'Brand (Approved)',
    'Model (Approved)',
    'UPC/ASIN (Approved)',
    'Missing Items',
    'Notes',
    'Est. Low (CAD)',
    'Est. High (CAD)',
    'Suggested Estimate (CAD)',
    'Sold Price (CAD)',
    'Sold At',
    'eBay Title (<=80)',
    'eBay Status',
    'Facebook Title',
    'Facebook Status',
    'Source URL',
    'Created At',
    'Updated At',
    'Website Title',
    'Website Status',
  ];

  const rows = items.map((item) => {
    const product = productByItem.get(item.id);
    const ebay = ebayByItem.get(item.id);
    const fb = fbByItem.get(item.id);
    const website = websiteByItem.get(item.id);

    return [
      item.id,
      item.label ?? '',
      item.status,
      item.condition,
      item.currency,
      product?.brand ?? '',
      product?.model ?? '',
      product?.upc_or_asin ?? '',
      item.missing_items,
      item.notes,
      product?.estimated_low_cad ?? '',
      product?.estimated_high_cad ?? '',
      item.estimated_price_cad ?? ebay?.price_estimate_cad ?? '',
      item.sold_price_cad ?? '',
      item.sold_at ?? '',
      ebay?.title ?? '',
      ebay?.status ?? '',
      fb?.title ?? '',
      fb?.status ?? '',
      item.source_url ?? '',
      item.created_at,
      item.updated_at,
      website?.title ?? '',
      website?.status ?? '',
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  const csvBody = [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');

  await supabase.from('events').insert({
    item_id: null,
    type: 'csv_exported',
    payload: { row_count: items.length },
  });

  const dateStamp = new Date().toISOString().slice(0, 10);
  return new NextResponse(csvBody, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="flipdesk-inventory-${dateStamp}.csv"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
