import { getServerEnv } from '@/lib/env';
import { httpsRequest } from '@/lib/https-request';
import { textToHtml } from '@/lib/listing-push';
import { CONDITION_LABELS, type ItemCondition } from '@/types/database';

/**
 * Official eBay Sell REST API client (Canada: EBAY_CA).
 * Supports Sandbox & Production environments via EBAY_ENV.
 * Uses fresh HTTP/1.1 TLS sockets to avoid intermittent Node/Windows HTTP/2 resets.
 */

const EBAY_OAUTH_SCOPES = [
  'https://api.ebay.com/oauth/api_scope/sell.inventory',
  'https://api.ebay.com/oauth/api_scope/sell.account.readonly',
].join(' ');

// eBay's ConditionEnum value and matching condition ID
type EbayCondition = { value: string; id: string };
const EBAY_NEW_OTHER: EbayCondition = { value: 'NEW_OTHER', id: '1500' };
const EBAY_LIKE_NEW: EbayCondition = { value: 'LIKE_NEW', id: '2750' };
const EBAY_USED: EbayCondition = { value: 'USED_EXCELLENT', id: '3000' }; // Shown as "Used"

/**
 * What to send for each condition, best match first. Categories differ: pet
 * supplies, for example, take only New or Used. A later choice may only ever be
 * more cautious, so an opened item is never called New.
 */
const EBAY_CONDITION_CHOICES: Record<ItemCondition, EbayCondition[]> = {
  new: [{ value: 'NEW', id: '1000' }],
  open_box: [EBAY_NEW_OTHER, EBAY_LIKE_NEW, EBAY_USED],
  like_new: [EBAY_LIKE_NEW, EBAY_USED],
  good: [{ value: 'USED_GOOD', id: '5000' }, EBAY_USED],
  fair: [{ value: 'USED_ACCEPTABLE', id: '6000' }, EBAY_USED],
  for_parts: [{ value: 'FOR_PARTS_OR_NOT_WORKING', id: '7000' }],
};

class EbayApiError extends Error {
  constructor(
    message: string,
    readonly statusCode: number
  ) {
    super(message);
  }
}

let cachedAppToken: { token: string; expiresAtMs: number; env: string } | null = null;
let cachedAccessToken: { token: string; expiresAtMs: number; env: string } | null = null;
let cachedTreeId: { id: string; marketplaceId: string; env: string } | null = null;

function getEbayHosts(env: 'sandbox' | 'production') {
  if (env === 'production') {
    return {
      apiHost: 'api.ebay.com',
      mediaHost: 'apim.ebay.com',
      authBaseUrl: 'https://auth.ebay.com/oauth2/authorize',
      itemWebBase: 'https://www.ebay.ca/itm',
    };
  }
  return {
    apiHost: 'api.sandbox.ebay.com',
    mediaHost: 'apim.sandbox.ebay.com',
    authBaseUrl: 'https://auth.sandbox.ebay.com/oauth2/authorize',
    itemWebBase: 'https://www.sandbox.ebay.ca/itm',
  };
}

function basicAuthHeader(clientId: string, clientSecret: string): string {
  return `Basic ${Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64')}`;
}

export function buildEbayAuthorizeUrl(state: string): string {
  const { ebay } = getServerEnv();
  if (!ebay.hasOAuthConfig) {
    throw new Error('Set EBAY_CLIENT_ID, EBAY_CLIENT_SECRET, and EBAY_RU_NAME first.');
  }
  const { authBaseUrl } = getEbayHosts(ebay.env);
  const params = new URLSearchParams({
    client_id: ebay.clientId,
    redirect_uri: ebay.ruName,
    response_type: 'code',
    scope: EBAY_OAUTH_SCOPES,
    state,
  });
  return `${authBaseUrl}?${params.toString()}`;
}

export async function exchangeEbayAuthCode(code: string): Promise<{
  refreshToken: string;
  expiresIn: number;
}> {
  const { ebay } = getServerEnv();
  if (!ebay.hasOAuthConfig) {
    throw new Error('eBay OAuth credentials are not configured.');
  }
  const { apiHost } = getEbayHosts(ebay.env);
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: ebay.ruName,
  }).toString();

  const res = await httpsRequest({
    hostname: apiHost,
    path: '/identity/v1/oauth2/token',
    method: 'POST',
    headers: {
      Authorization: basicAuthHeader(ebay.clientId, ebay.clientSecret),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form,
  });

  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error(`eBay token exchange failed (HTTP ${res.statusCode}): ${res.body.slice(0, 300)}`);
  }

  const json = JSON.parse(res.body) as {
    refresh_token?: string;
    refresh_token_expires_in?: number;
  };
  if (!json.refresh_token) {
    throw new Error('eBay did not return a refresh_token.');
  }
  return {
    refreshToken: json.refresh_token,
    expiresIn: json.refresh_token_expires_in ?? 0,
  };
}

export async function getEbayAccessToken(): Promise<string> {
  const { ebay } = getServerEnv();
  if (!ebay.hasUserToken) {
    throw new Error(
      'eBay user token is not configured. Set EBAY_CLIENT_ID, EBAY_CLIENT_SECRET, and EBAY_REFRESH_TOKEN.'
    );
  }

  if (
    cachedAccessToken &&
    cachedAccessToken.env === ebay.env &&
    cachedAccessToken.expiresAtMs > Date.now() + 60_000
  ) {
    return cachedAccessToken.token;
  }

  const { apiHost } = getEbayHosts(ebay.env);
  const form = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: ebay.refreshToken,
    scope: EBAY_OAUTH_SCOPES,
  }).toString();

  const res = await httpsRequest({
    hostname: apiHost,
    path: '/identity/v1/oauth2/token',
    method: 'POST',
    headers: {
      Authorization: basicAuthHeader(ebay.clientId, ebay.clientSecret),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form,
  });

  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error(`eBay OAuth refresh failed (HTTP ${res.statusCode}): ${res.body.slice(0, 300)}`);
  }

  const json = JSON.parse(res.body) as { access_token?: string; expires_in?: number };
  if (!json.access_token) {
    throw new Error('eBay OAuth refresh returned no access_token.');
  }

  cachedAccessToken = {
    token: json.access_token,
    expiresAtMs: Date.now() + (json.expires_in ?? 7200) * 1000,
    env: ebay.env,
  };

  return json.access_token;
}

/** App-level token: the Taxonomy and Metadata APIs need the base api_scope, not the seller token. */
async function getEbayAppToken(): Promise<string> {
  const { ebay } = getServerEnv();
  if (!ebay.hasAppCredentials) {
    throw new Error('Set EBAY_CLIENT_ID and EBAY_CLIENT_SECRET first.');
  }
  if (
    cachedAppToken &&
    cachedAppToken.env === ebay.env &&
    cachedAppToken.expiresAtMs > Date.now() + 60_000
  ) {
    return cachedAppToken.token;
  }

  const res = await httpsRequest({
    hostname: getEbayHosts(ebay.env).apiHost,
    path: '/identity/v1/oauth2/token',
    method: 'POST',
    headers: {
      Authorization: basicAuthHeader(ebay.clientId, ebay.clientSecret),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      scope: 'https://api.ebay.com/oauth/api_scope',
    }).toString(),
  });
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error(`eBay app token failed (HTTP ${res.statusCode}): ${res.body.slice(0, 300)}`);
  }
  const json = JSON.parse(res.body) as { access_token?: string; expires_in?: number };
  if (!json.access_token) {
    throw new Error('eBay returned no app access_token.');
  }
  cachedAppToken = {
    token: json.access_token,
    expiresAtMs: Date.now() + (json.expires_in ?? 7200) * 1000,
    env: ebay.env,
  };
  return json.access_token;
}

/** Turns eBay's error JSON into the sentences a seller can act on. */
function describeEbayError(body: string): string {
  try {
    const { errors } = JSON.parse(body) as {
      errors?: Array<{ longMessage?: string; message?: string }>;
    };
    const messages = (errors ?? []).map((e) => e.longMessage || e.message).filter(Boolean);
    if (messages.length > 0) return messages.join(' ').slice(0, 600);
  } catch {
    // Fall through to the raw body.
  }
  return body.slice(0, 400);
}

async function ebayApiJson<T>(
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  body?: unknown,
  auth: 'user' | 'app' = 'user',
  host: 'apiHost' | 'mediaHost' = 'apiHost'
): Promise<T> {
  const { ebay } = getServerEnv();
  const token = auth === 'app' ? await getEbayAppToken() : await getEbayAccessToken();

  const send = () =>
    httpsRequest({
      hostname: getEbayHosts(ebay.env)[host],
      path,
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Content-Language': 'en-CA',
        'Accept-Language': 'en-CA',
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

  let res = await send();
  // eBay sometimes answers 5xx for a moment. GET and PUT are safe to repeat;
  // POST is not, because it could create or publish something twice.
  for (let retry = 1; retry <= 2 && method !== 'POST' && res.statusCode >= 500; retry++) {
    await new Promise((resolve) => setTimeout(resolve, retry * 1000));
    res = await send();
  }

  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new EbayApiError(
      `eBay error (HTTP ${res.statusCode}): ${describeEbayError(res.body)}`,
      res.statusCode
    );
  }

  if (!res.body.trim()) {
    return {} as T;
  }
  return JSON.parse(res.body) as T;
}

async function getCategoryTreeId(): Promise<string> {
  const { ebay } = getServerEnv();
  if (!cachedTreeId || cachedTreeId.marketplaceId !== ebay.marketplaceId || cachedTreeId.env !== ebay.env) {
    const tree = await ebayApiJson<{ categoryTreeId?: string }>(
      'GET',
      `/commerce/taxonomy/v1/get_default_category_tree_id?marketplace_id=${encodeURIComponent(
        ebay.marketplaceId
      )}`,
      undefined,
      'app'
    );
    cachedTreeId = {
      id: tree.categoryTreeId || '2', // 2 = eBay Canada default tree
      marketplaceId: ebay.marketplaceId,
      env: ebay.env,
    };
  }
  return cachedTreeId.id;
}

export async function getEbayCategorySuggestions(query: string): Promise<
  Array<{ categoryId: string; categoryName: string; path: string }>
> {
  const treeId = await getCategoryTreeId();
  const data = await ebayApiJson<{
    categorySuggestions?: Array<{
      category?: { categoryId?: string; categoryName?: string };
      categoryTreeNodeAncestors?: Array<{ categoryName?: string }>;
    }>;
  }>(
    'GET',
    `/commerce/taxonomy/v1/category_tree/${encodeURIComponent(
      treeId
    )}/get_category_suggestions?q=${encodeURIComponent(query)}`,
    undefined,
    'app'
  );

  return (data.categorySuggestions ?? [])
    .filter((s) => s.category?.categoryId && s.category?.categoryName)
    .slice(0, 8)
    .map((s) => {
      const ancestors = (s.categoryTreeNodeAncestors ?? [])
        .map((a) => a.categoryName)
        .filter(Boolean)
        .reverse();
      return {
        categoryId: s.category!.categoryId!,
        categoryName: s.category!.categoryName!,
        path: [...ancestors, s.category!.categoryName!].join(' > '),
      };
    });
}

/** Name of a category chosen earlier, or null when eBay cannot say. */
export async function getEbayCategoryName(categoryId: string): Promise<string | null> {
  try {
    const treeId = await getCategoryTreeId();
    const data = await ebayApiJson<{
      categorySubtreeNode?: { category?: { categoryName?: string } };
    }>(
      'GET',
      `/commerce/taxonomy/v1/category_tree/${encodeURIComponent(
        treeId
      )}/get_category_subtree?category_id=${encodeURIComponent(categoryId)}`,
      undefined,
      'app'
    );
    return data.categorySubtreeNode?.category?.categoryName ?? null;
  } catch {
    return null;
  }
}

export async function getEbayPoliciesAndLocations() {
  const { ebay } = getServerEnv();
  const mp = encodeURIComponent(ebay.marketplaceId);
  const [fulfillment, payment, returns, locations] = await Promise.all([
    ebayApiJson<{ fulfillmentPolicies?: Array<{ fulfillmentPolicyId: string; name: string }> }>(
      'GET',
      `/sell/account/v1/fulfillment_policy?marketplace_id=${mp}`
    ),
    ebayApiJson<{ paymentPolicies?: Array<{ paymentPolicyId: string; name: string }> }>(
      'GET',
      `/sell/account/v1/payment_policy?marketplace_id=${mp}`
    ),
    ebayApiJson<{ returnPolicies?: Array<{ returnPolicyId: string; name: string }> }>(
      'GET',
      `/sell/account/v1/return_policy?marketplace_id=${mp}`
    ),
    ebayApiJson<{ locations?: Array<{ merchantLocationKey: string; name?: string }> }>(
      'GET',
      '/sell/inventory/v1/location?limit=25'
    ),
  ]);

  return {
    marketplaceId: ebay.marketplaceId,
    env: ebay.env,
    fulfillmentPolicies: fulfillment.fulfillmentPolicies ?? [],
    paymentPolicies: payment.paymentPolicies ?? [],
    returnPolicies: returns.returnPolicies ?? [],
    merchantLocations: locations.locations ?? [],
  };
}

/** The closest condition this category accepts, and what eBay calls it. */
export async function resolveEbayCondition(
  condition: ItemCondition,
  categoryId: string
): Promise<{ value: string; label: string | null; exact: boolean }> {
  const choices = EBAY_CONDITION_CHOICES[condition];
  const { ebay } = getServerEnv();

  let allowed: Array<{ conditionId?: string; conditionDescription?: string }> = [];
  try {
    const data = await ebayApiJson<{
      itemConditionPolicies?: Array<{ categoryId?: string; itemConditions?: typeof allowed }>;
    }>(
      'GET',
      `/sell/metadata/v1/marketplace/${encodeURIComponent(
        ebay.marketplaceId
      )}/get_item_condition_policies?filter=${encodeURIComponent(`categoryIds:{${categoryId}}`)}`,
      undefined,
      'app'
    );
    allowed = data.itemConditionPolicies?.find((p) => p.categoryId === categoryId)?.itemConditions ?? [];
  } catch {
    // Best-effort; eBay validates the condition again on publish.
  }
  if (allowed.length === 0) return { value: choices[0].value, label: null, exact: true };

  for (const choice of choices) {
    const match = allowed.find((c) => c.conditionId === choice.id);
    if (match) {
      return {
        value: choice.value,
        label: match.conditionDescription ?? null,
        exact: choice === choices[0],
      };
    }
  }
  throw new Error(
    `This eBay category does not accept ${CONDITION_LABELS[condition]} items. Change the eBay category.`
  );
}

/** eBay answers 404 for a SKU it does not have. */
async function nullOn404<T>(request: Promise<T>): Promise<T | null> {
  try {
    return await request;
  } catch (err) {
    if (err instanceof EbayApiError && err.statusCode === 404) return null;
    throw err;
  }
}

/** This SKU's offer and current stock on eBay, or null when eBay has no offer for it. */
export async function getEbayStock(
  sku: string
): Promise<{
  offerId: string;
  live: boolean;
  quantity: number;
  listingId: string | null;
  /** Units this listing has sold so far. */
  sold: number;
} | null> {
  const [offers, stock] = await Promise.all([
    nullOn404(
      ebayApiJson<{
        offers?: Array<{
          offerId?: string;
          format?: string;
          status?: string;
          listing?: { listingId?: string; listingStatus?: string; soldQuantity?: number };
        }>;
      }>('GET', `/sell/inventory/v1/offer?sku=${encodeURIComponent(sku)}`)
    ),
    nullOn404(
      ebayApiJson<{ availability?: { shipToLocationAvailability?: { quantity?: number } } }>(
        'GET',
        `/sell/inventory/v1/inventory_item/${encodeURIComponent(sku)}`
      )
    ),
  ]);
  const offer = offers?.offers?.find((o) => o.format === 'FIXED_PRICE');
  if (!offer?.offerId) return null;
  return {
    offerId: offer.offerId,
    live: offer.status === 'PUBLISHED' && offer.listing?.listingStatus !== 'ENDED',
    quantity: stock?.availability?.shipToLocationAvailability?.quantity ?? 0,
    listingId: offer.listing?.listingId ?? null,
    sold: offer.listing?.soldQuantity ?? 0,
  };
}

/** Sets the total stock (not an increment) and touches nothing else on the listing. */
export async function setEbayQuantity(sku: string, offerId: string, quantity: number): Promise<void> {
  const res = await ebayApiJson<{
    responses?: Array<{ statusCode?: number; errors?: Array<{ longMessage?: string; message?: string }> }>;
  }>('POST', '/sell/inventory/v1/bulk_update_price_quantity', {
    requests: [
      {
        sku,
        shipToLocationAvailability: { quantity },
        offers: [{ offerId, availableQuantity: quantity }],
      },
    ],
  });
  // eBay can answer 200 overall while refusing the individual update.
  const failed = res.responses?.find((r) => (r.statusCode ?? 200) >= 300);
  if (failed) {
    throw new Error(`eBay did not change the quantity: ${describeEbayError(JSON.stringify(failed))}`);
  }
}

export type EbayVideoStatus = 'LIVE' | 'PROCESSING' | 'FAILED';

/** Uploads an MP4 to eBay's video hosting (production only) and returns its ID. */
export async function uploadEbayVideo(title: string, video: Buffer): Promise<string> {
  const { ebay } = getServerEnv();
  const { mediaHost } = getEbayHosts(ebay.env);
  const headers = { Authorization: `Bearer ${await getEbayAccessToken()}` };

  const created = await httpsRequest({
    hostname: mediaHost,
    path: '/commerce/media/v1_beta/video',
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: title.slice(0, 80),
      size: video.length,
      classification: ['ITEM'],
    }),
  });
  const videoId = created.location?.split('/').filter(Boolean).pop();
  if (created.statusCode !== 201 || !videoId) {
    throw new Error(
      `eBay did not accept the video (HTTP ${created.statusCode}): ${describeEbayError(created.body)}`
    );
  }

  const uploaded = await httpsRequest({
    hostname: mediaHost,
    path: `/commerce/media/v1_beta/video/${encodeURIComponent(videoId)}/upload`,
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/octet-stream' },
    body: video,
    timeoutMs: 45_000,
  });
  if (uploaded.statusCode < 200 || uploaded.statusCode >= 300) {
    throw new Error(
      `eBay video upload failed (HTTP ${uploaded.statusCode}): ${describeEbayError(uploaded.body)}`
    );
  }
  return videoId;
}

/** null when eBay no longer has the video (they expire). */
export async function getEbayVideoStatus(
  videoId: string
): Promise<{ status: EbayVideoStatus; message: string } | null> {
  const video = await nullOn404(
    ebayApiJson<{ status?: string; statusMessage?: string }>(
      'GET',
      `/commerce/media/v1_beta/video/${encodeURIComponent(videoId)}`,
      undefined,
      'user',
      'mediaHost'
    )
  );
  if (!video) return null;
  const status =
    video.status === 'LIVE'
      ? 'LIVE'
      : video.status === 'PROCESSING_FAILED' || video.status === 'BLOCKED'
        ? 'FAILED'
        : 'PROCESSING';
  return { status, message: video.statusMessage ?? '' };
}

/**
 * Copies photos to eBay's own picture hosting. Our signed URLs cannot be used
 * directly: they exceed eBay's 500-character limit and expire.
 */
async function uploadEbayPhotos(urls: string[]): Promise<string[]> {
  return Promise.all(
    urls.map(async (imageUrl) => {
      const image = await ebayApiJson<{ imageUrl?: string; maxDimensionImageUrl?: string }>(
        'POST',
        '/commerce/media/v1_beta/image/create_image_from_url',
        { imageUrl },
        'user',
        'mediaHost'
      );
      const hosted = image.maxDimensionImageUrl ?? image.imageUrl;
      if (!hosted) throw new Error('eBay accepted a photo but returned no link for it.');
      return hosted;
    })
  );
}

/** Creates the offer, or updates it in place (which also revises a live listing). */
export async function upsertEbayOffer(input: {
  sku: string;
  title: string;
  description: string;
  condition: ItemCondition;
  conditionDescription?: string;
  itemSpecifics: Record<string, string>;
  imageUrls: string[];
  categoryId: string;
  priceCad: number;
  /** Stock for a new listing. A live listing keeps the stock eBay has now. */
  quantity: number;
  videoIds?: string[];
}): Promise<{ sku: string; offerId: string; env: 'sandbox' | 'production' }> {
  const { ebay } = getServerEnv();
  if (!ebay.hasPolicies) {
    throw new Error(
      'Missing eBay business policy env vars (EBAY_MERCHANT_LOCATION_KEY, EBAY_FULFILLMENT_POLICY_ID, EBAY_PAYMENT_POLICY_ID, EBAY_RETURN_POLICY_ID).'
    );
  }

  const existing = await getEbayStock(input.sku);
  // Re-sending text or photos must never restock units that have already sold.
  const quantity = existing?.live ? existing.quantity : input.quantity;

  const condition = await resolveEbayCondition(input.condition, input.categoryId);
  const imageUrls = await uploadEbayPhotos(input.imageUrls.slice(0, 12));

  // Convert item specifics map into Inventory API aspects format
  const aspects: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(input.itemSpecifics)) {
    if (k.toLowerCase() === 'condition' || k.toLowerCase().startsWith('_')) continue;
    const trimmed = v.trim();
    if (trimmed) aspects[k] = [trimmed.slice(0, 65)];
  }

  await ebayApiJson<Record<string, never>>(
    'PUT',
    `/sell/inventory/v1/inventory_item/${encodeURIComponent(input.sku)}`,
    {
      availability: {
        shipToLocationAvailability: {
          quantity,
        },
      },
      condition: condition.value,
      conditionDescription: input.conditionDescription?.slice(0, 1000) || undefined,
      product: {
        title: input.title.slice(0, 80),
        description: input.description.slice(0, 4000),
        aspects,
        imageUrls,
        ...(input.videoIds?.length ? { videoIds: input.videoIds } : {}),
      },
    }
  );

  const existingOfferId = existing?.offerId;
  const offerRes = await ebayApiJson<{ offerId?: string }>(
    existingOfferId ? 'PUT' : 'POST',
    existingOfferId
      ? `/sell/inventory/v1/offer/${encodeURIComponent(existingOfferId)}`
      : '/sell/inventory/v1/offer',
    {
      sku: input.sku,
      marketplaceId: ebay.marketplaceId,
      format: 'FIXED_PRICE',
      availableQuantity: quantity,
      categoryId: input.categoryId,
      listingDescription: textToHtml(input.description),
      merchantLocationKey: ebay.merchantLocationKey,
      pricingSummary: {
        price: {
          value: input.priceCad.toFixed(2),
          currency: 'CAD',
        },
      },
      listingPolicies: {
        fulfillmentPolicyId: ebay.fulfillmentPolicyId,
        paymentPolicyId: ebay.paymentPolicyId,
        returnPolicyId: ebay.returnPolicyId,
      },
    }
  );

  const offerId = existingOfferId ?? offerRes.offerId;
  if (!offerId) {
    throw new Error('eBay created inventory item but did not return an offerId.');
  }

  return {
    sku: input.sku,
    offerId,
    env: ebay.env,
  };
}

/** Ends the live listing. eBay keeps the offer unpublished, so it can be listed again later. */
export async function withdrawEbayOffer(offerId: string): Promise<void> {
  await ebayApiJson('POST', `/sell/inventory/v1/offer/${encodeURIComponent(offerId)}/withdraw`);
}

export async function publishEbayOffer(
  offerId: string
): Promise<{ listingId: string; url: string; env: 'sandbox' | 'production' }> {
  const { ebay } = getServerEnv();
  const res = await ebayApiJson<{ listingId?: string }>(
    'POST',
    `/sell/inventory/v1/offer/${encodeURIComponent(offerId)}/publish`,
    {}
  );
  if (!res.listingId) {
    throw new Error('eBay publish call returned no listingId.');
  }
  const { itemWebBase } = getEbayHosts(ebay.env);
  return {
    listingId: res.listingId,
    url: `${itemWebBase}/${res.listingId}`,
    env: ebay.env,
  };
}
