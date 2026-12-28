import {
  EBAY_CONDITION_MAP,
  EBAY_TITLE_MAX_CHARS,
  FACEBOOK_CONDITION_MAP,
  FACEBOOK_TITLE_MAX_CHARS,
  FIELD_DEFINITIONS,
  FIELD_LABELS,
  WEBSITE_TITLE_MAX_CHARS,
} from '@/lib/marketplace-fields';
import type { ClaimRow, ItemCondition, ItemRow, ListingPlatform } from '@/types/database';
import { CONDITION_LABELS } from '@/types/database';

/**
 * Deterministic, approved-facts-only listing builder for eBay Canada,
 * Facebook Marketplace, and the user's own website. Never reads pending, rejected, or conflict claims, and
 * never invents specifications.
 */

export interface ProductSnapshotInput {
  brand: string | null;
  model: string | null;
  category: string | null;
  upc_or_asin: string | null;
  specs: Record<string, string | string[]>;
  condition: string;
  missing_items: string;
  approved_notes: string;
  estimated_low_cad: number | null;
  estimated_high_cad: number | null;
}

const EBAY_SPECIFIC_MAP = new Map<string, string>(
  FIELD_DEFINITIONS.filter((f) => f.ebaySpecific).map((f) => [f.key, f.ebaySpecific!])
);

function firstValue(approvedByField: Map<string, string[]>, keys: string[]): string | null {
  for (const key of keys) {
    const vals = approvedByField.get(key);
    if (vals && vals.length > 0 && vals[0].trim()) {
      return vals[0].trim();
    }
  }
  return null;
}

function parseCadAmount(raw: string): number | null {
  const match = raw.replace(/,/g, '').match(/\d+(?:\.\d{1,2})?/);
  if (!match) return null;
  const num = Number.parseFloat(match[0]);
  return Number.isFinite(num) && num > 0 && num < 1_000_000 ? num : null;
}

/**
 * Estimates a conservative CAD resale range based strictly on an approved
 * retail CAD reference price (if present) and the user's inspected condition.
 * Always labeled as an Estimate — never presented as a confirmed market price.
 */
function estimateResaleRangeCad(
  retailCad: number | null,
  condition: ItemCondition
): { low: number | null; high: number | null; suggested: number | null } {
  if (!retailCad) return { low: null, high: null, suggested: null };

  const factorByCondition: Record<ItemCondition, [number, number]> = {
    new: [0.75, 0.9],
    open_box: [0.6, 0.78],
    like_new: [0.55, 0.72],
    good: [0.4, 0.6],
    fair: [0.25, 0.45],
    for_parts: [0.1, 0.25],
  };

  const [lowFactor, highFactor] = factorByCondition[condition];
  const roundTo5 = (n: number) => Math.max(5, Math.round(n / 5) * 5);
  const low = roundTo5(retailCad * lowFactor);
  const high = Math.max(low, roundTo5(retailCad * highFactor));
  const suggested = roundTo5((low + high) / 2);
  return { low, high, suggested };
}

export function truncateOnWordBoundary(text: string, maxChars: number): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxChars) return cleaned;
  const slice = cleaned.slice(0, maxChars);
  const lastSpace = slice.lastIndexOf(' ');
  if (lastSpace > Math.floor(maxChars * 0.6)) {
    return slice.slice(0, lastSpace).replace(/[\s,|&\-–—]+$/, '');
  }
  return slice.replace(/[\s,|&\-–—]+$/, '');
}

export function buildProductSnapshot(
  item: Pick<ItemRow, 'condition' | 'notes' | 'missing_items' | 'estimated_price_cad'>,
  approvedClaims: ClaimRow[]
): ProductSnapshotInput {
  const approvedOnly = approvedClaims.filter((c) => c.status === 'approved');
  const byField = new Map<string, string[]>();

  for (const claim of approvedOnly) {
    const val = claim.value.trim();
    if (!val) continue;
    const list = byField.get(claim.field) ?? [];
    if (!list.some((existing) => existing.toLowerCase() === val.toLowerCase())) {
      list.push(val);
    }
    byField.set(claim.field, list);
  }

  const specs: Record<string, string | string[]> = {};
  for (const [field, values] of byField.entries()) {
    specs[field] = values.length === 1 ? values[0] : values;
  }

  const retailRaw = firstValue(byField, ['price_seen_cad']);
  const retailCad = retailRaw ? parseCadAmount(retailRaw) : null;
  const est = estimateResaleRangeCad(retailCad, item.condition);

  return {
    brand: firstValue(byField, ['brand', 'manufacturer']),
    model: firstValue(byField, ['model', 'mpn']),
    category: firstValue(byField, ['category', 'type']),
    upc_or_asin: firstValue(byField, ['upc', 'ean', 'asin']),
    specs,
    // User inspection ALWAYS overrides extracted claims for condition & accessories.
    condition: item.condition,
    missing_items: item.missing_items.trim(),
    approved_notes: item.notes.trim(),
    estimated_low_cad: est.low,
    estimated_high_cad: est.high,
  };
}

export interface GeneratedListingDraft {
  platform: ListingPlatform;
  title: string;
  item_specifics: Record<string, string>;
  description: string;
  price_estimate_cad: number | null;
  price_is_estimate: true;
}

export function generateListingsFromApprovedFacts(
  item: Pick<ItemRow, 'label' | 'condition' | 'notes' | 'missing_items' | 'estimated_price_cad'>,
  claims: ClaimRow[]
): {
  ebay: GeneratedListingDraft;
  facebook: GeneratedListingDraft;
  website: GeneratedListingDraft;
  snapshot: ProductSnapshotInput;
} {
  const approvedOnly = claims.filter((c) => c.status === 'approved');
  const snapshot = buildProductSnapshot(item, approvedOnly);

  const byField = new Map<string, string[]>();
  for (const claim of approvedOnly) {
    const val = claim.value.trim();
    if (!val) continue;
    const list = byField.get(claim.field) ?? [];
    if (!list.some((existing) => existing.toLowerCase() === val.toLowerCase())) {
      list.push(val);
    }
    byField.set(claim.field, list);
  }

  const baseTitle =
    firstValue(byField, ['title']) ||
    item.label?.trim() ||
    [snapshot.brand, snapshot.model, snapshot.category].filter(Boolean).join(' ') ||
    'Resale Item';

  // Build crisp eBay title (strictly <= 80 chars) prioritizing brand, model, key title tokens, condition hint
  const ebayPrefixParts: string[] = [];
  const lowerBase = baseTitle.toLowerCase();
  if (snapshot.brand && !lowerBase.includes(snapshot.brand.toLowerCase())) {
    ebayPrefixParts.push(snapshot.brand);
  }
  if (snapshot.model && !lowerBase.includes(snapshot.model.toLowerCase())) {
    ebayPrefixParts.push(snapshot.model);
  }
  ebayPrefixParts.push(baseTitle);

  const ebayRawTitle = ebayPrefixParts.join(' ');
  const ebayTitle = truncateOnWordBoundary(ebayRawTitle, EBAY_TITLE_MAX_CHARS);

  // eBay Item Specifics from approved claims + user condition override
  const ebaySpecifics: Record<string, string> = {
    Condition: EBAY_CONDITION_MAP[item.condition],
  };

  for (const [field, values] of byField.entries()) {
    // Never overwrite user's inspection authority for condition or missing items
    if (field === 'condition_note' || field === 'missing_items' || field === 'title' || field === 'price_seen_cad' || field === 'price_seen_other') {
      continue;
    }
    const ebayKey = EBAY_SPECIFIC_MAP.get(field) ?? FIELD_LABELS[field] ?? field;
    const joined = values.join(', ');
    if (ebayKey && joined && !ebaySpecifics[ebayKey]) {
      ebaySpecifics[ebayKey] = joined.slice(0, 120);
    }
  }

  if (snapshot.upc_or_asin && !ebaySpecifics.UPC && byField.has('asin')) {
    ebaySpecifics.ASIN = byField.get('asin')![0];
  }

  // Shared approved bullet points (excluding inspection-overridden fields)
  const specLines: string[] = [];
  for (const [field, values] of byField.entries()) {
    if (['title', 'condition_note', 'missing_items', 'price_seen_cad', 'price_seen_other'].includes(field)) {
      continue;
    }
    const label = FIELD_LABELS[field] ?? field;
    specLines.push(`- ${label}: ${values.join(', ')}`);
  }

  // Suggested CAD price (user override > estimate derived from approved retail CAD price)
  const retailRaw = firstValue(byField, ['price_seen_cad']);
  const retailCad = retailRaw ? parseCadAmount(retailRaw) : null;
  const est = estimateResaleRangeCad(retailCad, item.condition);
  const priceEstimateCad =
    typeof item.estimated_price_cad === 'number' && item.estimated_price_cad > 0
      ? item.estimated_price_cad
      : est.suggested;

  // eBay Description (approved facts only + user inspection overrides prominently listed)
  const ebayDescParts: string[] = [
    baseTitle,
    '',
    `Condition: ${EBAY_CONDITION_MAP[item.condition]} (inspected in person)`,
  ];
  if (item.notes.trim()) {
    ebayDescParts.push(`Inspection Notes: ${item.notes.trim()}`);
  }
  if (item.missing_items.trim()) {
    ebayDescParts.push(`Missing / Not Included: ${item.missing_items.trim()}`);
  }
  if (specLines.length > 0) {
    ebayDescParts.push('', 'Approved Product Details:', ...specLines);
  }
  ebayDescParts.push(
    '',
    'Ships from Canada. Please review photos and condition notes carefully before purchasing.'
  );

  // Facebook Marketplace Title & Description (Canada CAD local pickup friendly)
  const fbTitle = truncateOnWordBoundary(
    `${ebayPrefixParts.join(' ')} (${FACEBOOK_CONDITION_MAP[item.condition]})`,
    FACEBOOK_TITLE_MAX_CHARS
  );

  const fbDescParts: string[] = [
    baseTitle,
    `Condition: ${FACEBOOK_CONDITION_MAP[item.condition]}`,
  ];
  if (item.notes.trim()) {
    fbDescParts.push(`Notes: ${item.notes.trim()}`);
  }
  if (item.missing_items.trim()) {
    fbDescParts.push(`Note (Missing / Not Included): ${item.missing_items.trim()}`);
  }
  if (specLines.length > 0) {
    fbDescParts.push('', 'Details:', ...specLines);
  }
  if (retailCad) {
    fbDescParts.push('', `Reference retail seen: $${retailCad.toFixed(2)} CAD (reference only).`);
  }
  fbDescParts.push(
    '',
    'Located in Canada. Cash or e-Transfer on pickup. Message me if interested!'
  );

  // Website product page: same approved facts, no marketplace-specific wording
  const websiteDescParts: string[] = [`Condition: ${CONDITION_LABELS[item.condition]}`];
  if (item.notes.trim()) {
    websiteDescParts.push(`Notes: ${item.notes.trim()}`);
  }
  if (item.missing_items.trim()) {
    websiteDescParts.push(`Missing / Not Included: ${item.missing_items.trim()}`);
  }
  if (specLines.length > 0) {
    websiteDescParts.push('', 'Details:', ...specLines);
  }

  return {
    ebay: {
      platform: 'ebay',
      title: ebayTitle,
      item_specifics: ebaySpecifics,
      description: ebayDescParts.join('\n'),
      price_estimate_cad: priceEstimateCad,
      price_is_estimate: true,
    },
    facebook: {
      platform: 'facebook',
      title: fbTitle,
      item_specifics: {
        Condition: FACEBOOK_CONDITION_MAP[item.condition],
      },
      description: fbDescParts.join('\n'),
      price_estimate_cad: priceEstimateCad,
      price_is_estimate: true,
    },
    website: {
      platform: 'website',
      title: truncateOnWordBoundary(ebayRawTitle, WEBSITE_TITLE_MAX_CHARS),
      item_specifics: { ...ebaySpecifics, Condition: CONDITION_LABELS[item.condition] },
      description: websiteDescParts.join('\n'),
      price_estimate_cad: priceEstimateCad,
      price_is_estimate: true,
    },
    snapshot,
  };
}

/**
 * Neutralizes CSV spreadsheet formula injection (=, +, -, @, tab, CR) and
 * wraps values safely according to RFC 4180.
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}
