import { getServerEnv } from '@/lib/env';
import { httpsRequest } from '@/lib/https-request';

/**
 * WooCommerce REST API (wc/v3) client for the user's own WordPress store.
 * SERVER-SIDE ONLY. Uses a WooCommerce consumer key/secret over HTTPS.
 */

export type WebsiteProductStatus = 'draft' | 'publish';

interface WooProduct {
  id: number;
  status: string;
  permalink: string;
  images?: Array<{ id: number }>;
  stock_quantity?: number | null;
  total_sales?: number;
}

class WooApiError extends Error {
  constructor(
    message: string,
    readonly statusCode: number
  ) {
    super(message);
  }
}

async function wooJson<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const { website } = getServerEnv();
  if (!website.ready) {
    throw new Error('Set WOO_STORE_URL (https), WOO_CONSUMER_KEY, and WOO_CONSUMER_SECRET first.');
  }
  const base = new URL(website.storeUrl);
  const credentials = Buffer.from(`${website.consumerKey}:${website.consumerSecret}`).toString('base64');

  const res = await httpsRequest({
    hostname: base.hostname,
    path: `${base.pathname.replace(/\/$/, '')}/wp-json/wc/v3${path}`,
    method,
    headers: {
      Authorization: `Basic ${credentials}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': 'FlipDesk',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    // WooCommerce downloads every photo before it answers.
    timeoutMs: 50_000,
  });

  let json: unknown = null;
  try {
    json = JSON.parse(res.body);
  } catch {
    // Handled below: a non-JSON body is always an error here.
  }

  if (res.statusCode < 200 || res.statusCode >= 300 || json === null) {
    const detail = (json as { message?: string } | null)?.message ?? 'unexpected response';
    const hint =
      res.statusCode === 401 || res.statusCode === 403
        ? ' Check that the WooCommerce key is correct and has Read/Write permission.'
        : res.statusCode >= 300 && res.statusCode < 400
          ? ' WOO_STORE_URL redirects; use the exact final address.'
          : '';
    throw new WooApiError(
      `Website API error (HTTP ${res.statusCode}): ${detail}.${hint}`,
      res.statusCode
    );
  }
  return json as T;
}

export async function getWebsiteCategories(): Promise<Array<{ id: number; name: string }>> {
  const rows = await wooJson<Array<{ id: number; name: string }>>(
    'GET',
    '/products/categories?per_page=100&orderby=name&_fields=id,name'
  );
  return rows.map((c) => ({ id: c.id, name: c.name.replace(/&amp;/g, '&') }));
}

async function findExistingProduct(sku: string, knownId?: string): Promise<WooProduct | null> {
  if (knownId) {
    try {
      const product = await wooJson<WooProduct>('GET', `/products/${encodeURIComponent(knownId)}`);
      if (product.status !== 'trash') return product;
    } catch (err) {
      if (!(err instanceof WooApiError && err.statusCode === 404)) throw err;
    }
  }
  // Also recovers products whose creation finished after a timeout on our side.
  const matches = await wooJson<WooProduct[]>('GET', `/products?sku=${encodeURIComponent(sku)}`);
  return matches[0] ?? null;
}

export async function getWebsiteStock(
  sku: string,
  knownProductId?: string
): Promise<{ productId: string; live: boolean; quantity: number; sold: number } | null> {
  const product = await findExistingProduct(sku, knownProductId);
  return product
    ? {
        productId: String(product.id),
        live: product.status === 'publish',
        quantity: product.stock_quantity ?? 0,
        sold: Number(product.total_sales) || 0,
      }
    : null;
}

/** Sets the total stock (not an increment) and touches nothing else on the product. */
export async function setWebsiteQuantity(productId: string, quantity: number): Promise<void> {
  await wooJson<WooProduct>('PUT', `/products/${encodeURIComponent(productId)}`, {
    manage_stock: true,
    stock_quantity: quantity,
    sold_individually: quantity === 1,
  });
}

/** Hides the product from buyers. It stays in WordPress as a draft. */
export async function unpublishWebsiteProduct(productId: string): Promise<void> {
  await wooJson<WooProduct>('PUT', `/products/${encodeURIComponent(productId)}`, { status: 'draft' });
}

/** Moves the product to the WordPress Trash (recoverable), never a permanent delete. */
export async function trashWebsiteProduct(productId: string): Promise<void> {
  await wooJson<WooProduct>('DELETE', `/products/${encodeURIComponent(productId)}?force=false`);
}

export async function upsertWebsiteProduct(input: {
  sku: string;
  knownProductId?: string;
  title: string;
  descriptionHtml: string;
  priceCad: number;
  status: WebsiteProductStatus;
  /** Stock for a product that is not live yet. A live one keeps its stock. */
  quantity: number;
  categoryId?: number;
  attributes: Record<string, string>;
  photos: Array<{ sourceId: string; url: string }>;
  /** photoKey stored by the previous push, if any. */
  previousPhotoKey?: string;
}): Promise<{ productId: string; url: string; status: string; photoKey: string }> {
  const existing = await findExistingProduct(input.sku, input.knownProductId);
  const photoKey = input.photos.map((p) => p.sourceId.slice(0, 8)).join(',');

  // Re-sending unchanged photos would add duplicates to the WordPress media library.
  const sendPhotos =
    !existing?.images?.length ||
    (input.previousPhotoKey !== undefined && input.previousPhotoKey !== photoKey);

  const payload = {
    name: input.title,
    type: 'simple',
    sku: input.sku,
    // Saving a draft must never take a live product offline.
    status: existing?.status === 'publish' ? 'publish' : input.status,
    regular_price: input.priceCad.toFixed(2),
    description: input.descriptionHtml,
    attributes: Object.entries(input.attributes).map(([name, value]) => ({
      name,
      options: [value],
      visible: true,
    })),
    ...(input.categoryId ? { categories: [{ id: input.categoryId }] } : {}),
    ...(sendPhotos ? { images: input.photos.map((p) => ({ src: p.url, alt: input.title })) } : {}),
    // A live product keeps its stock, so an update never restocks a sold item.
    ...(existing?.status === 'publish'
      ? {}
      : {
          manage_stock: true,
          stock_quantity: input.quantity,
          sold_individually: input.quantity === 1,
        }),
  };

  const saved = existing
    ? await wooJson<WooProduct>('PUT', `/products/${existing.id}`, payload)
    : await wooJson<WooProduct>('POST', '/products', payload);

  return {
    productId: String(saved.id),
    url: saved.permalink,
    status: saved.status,
    photoKey,
  };
}
