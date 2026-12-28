import { inclusionLine } from '@/lib/inclusions';
import type { ClaimRow, ItemCondition, ItemRow } from '@/types/database';

/**
 * Single source of truth for FlipDesk product claim fields, eBay (Canada) item
 * specifics mapping, and Facebook Marketplace readiness checklists.
 *
 * No values are ever inferred here — this module only defines the allowed
 * vocabulary and checks which facts are already present vs still missing.
 */

export interface FieldDefinition {
  key: string;
  label: string;
  singleValued: boolean;
  ebaySpecific?: string;
  description: string;
}

export const FIELD_DEFINITIONS: readonly FieldDefinition[] = [
  // Core identity
  { key: 'title', label: 'Title', singleValued: false, description: 'Product title from source' },
  { key: 'brand', label: 'Brand', singleValued: true, ebaySpecific: 'Brand', description: 'Manufacturer or brand name' },
  { key: 'manufacturer', label: 'Manufacturer', singleValued: true, ebaySpecific: 'Manufacturer', description: 'Legal manufacturer if distinct from brand' },
  { key: 'model', label: 'Model', singleValued: true, ebaySpecific: 'Model', description: 'Model name or model number' },
  { key: 'mpn', label: 'MPN', singleValued: true, ebaySpecific: 'MPN', description: 'Manufacturer Part Number' },
  { key: 'upc', label: 'UPC', singleValued: true, ebaySpecific: 'UPC', description: 'Universal Product Code (12 digits)' },
  { key: 'ean', label: 'EAN', singleValued: true, ebaySpecific: 'EAN', description: 'European Article Number (13 digits)' },
  { key: 'asin', label: 'ASIN', singleValued: true, description: 'Amazon Standard Identification Number' },
  { key: 'sku', label: 'SKU', singleValued: true, description: 'Seller or manufacturer SKU' },
  { key: 'category', label: 'Category', singleValued: false, description: 'Product category or department' },
  { key: 'type', label: 'Type', singleValued: true, ebaySpecific: 'Type', description: 'Specific product type (e.g., Dash Cam, Headphones)' },
  { key: 'release_year', label: 'Year / Generation', singleValued: true, ebaySpecific: 'Year', description: 'Release year or product generation' },
  { key: 'country_of_manufacture', label: 'Country of Manufacture', singleValued: true, ebaySpecific: 'Country/Region of Manufacture', description: 'Where the item was made' },

  // Physical attributes & shipping (Canada Post / eBay calculated shipping)
  { key: 'color', label: 'Colour', singleValued: true, ebaySpecific: 'Color', description: 'Product colour or finish' },
  { key: 'material', label: 'Material', singleValued: false, ebaySpecific: 'Material', description: 'Primary materials' },
  { key: 'style', label: 'Style', singleValued: false, ebaySpecific: 'Style', description: 'Design style or form factor' },
  { key: 'size', label: 'Size', singleValued: true, ebaySpecific: 'Size', description: 'General size (apparel, screen, etc.)' },
  { key: 'screen_size', label: 'Screen Size', singleValued: true, ebaySpecific: 'Screen Size', description: 'Display diagonal size if applicable' },
  { key: 'resolution', label: 'Resolution', singleValued: true, ebaySpecific: 'Maximum Resolution', description: 'Display, camera, or video resolution' },
  { key: 'dimensions', label: 'Item Dimensions', singleValued: true, ebaySpecific: 'Item Dimensions', description: 'Assembled/product L x W x H' },
  { key: 'package_dimensions', label: 'Package Dimensions', singleValued: true, description: 'Boxed L x W x H for shipping estimates' },
  { key: 'weight', label: 'Weight', singleValued: true, ebaySpecific: 'Item Weight', description: 'Item or shipping weight' },
  { key: 'quantity', label: 'Pack / Quantity', singleValued: true, ebaySpecific: 'Number of Items in Set', description: 'Unit count or pack size' },

  // Technical & functional specs
  { key: 'capacity', label: 'Capacity', singleValued: true, ebaySpecific: 'Capacity', description: 'Volume, storage, or load capacity' },
  { key: 'power', label: 'Power', singleValued: true, ebaySpecific: 'Power Source', description: 'Voltage, wattage, or power source' },
  { key: 'battery', label: 'Battery', singleValued: true, description: 'Battery type, life, or whether included' },
  { key: 'connectivity', label: 'Connectivity', singleValued: false, ebaySpecific: 'Connectivity', description: 'Wi-Fi, Bluetooth, USB-C, CarPlay, etc.' },
  { key: 'compatibility', label: 'Compatibility', singleValued: false, ebaySpecific: 'Compatible Model', description: 'Supported devices, vehicles, or platforms' },
  { key: 'mounting_type', label: 'Mounting Type', singleValued: false, ebaySpecific: 'Mounting Type', description: 'How the item mounts or installs' },
  { key: 'features', label: 'Features', singleValued: false, ebaySpecific: 'Features', description: 'Key buyer-facing selling features' },

  // Box contents, condition, warranty & retail reference
  { key: 'included_accessories', label: 'Included in Box', singleValued: false, ebaySpecific: 'Items Included', description: 'What the retail listing says is included' },
  { key: 'missing_items', label: 'Missing Items (Source)', singleValued: false, description: 'Missing parts mentioned by source (user inspection overrides)' },
  { key: 'condition_note', label: 'Condition Note (Source)', singleValued: true, description: 'Condition note from source (user inspection overrides)' },
  { key: 'warranty', label: 'Warranty', singleValued: true, ebaySpecific: 'Manufacturer Warranty', description: 'Warranty length or terms stated in source' },
  { key: 'price_seen_cad', label: 'Price Seen (CAD)', singleValued: false, description: 'Retail/listing price explicitly shown in CAD' },
  { key: 'price_seen_other', label: 'Price Seen (Other Currency)', singleValued: false, description: 'Price explicitly shown in non-CAD currency' },
  { key: 'spec', label: 'Other Spec', singleValued: false, description: 'Other factual product specification' },
] as const;

export const ALLOWED_FIELDS: ReadonlySet<string> = new Set(
  FIELD_DEFINITIONS.map((f) => f.key)
);

export const SINGLE_VALUED_FIELDS: ReadonlySet<string> = new Set(
  FIELD_DEFINITIONS.filter((f) => f.singleValued).map((f) => f.key)
);

export const FIELD_LABELS: Record<string, string> = Object.fromEntries(
  FIELD_DEFINITIONS.map((f) => [f.key, f.label])
);

export const ALLOWED_FIELDS_LIST_TEXT = FIELD_DEFINITIONS.map((f) => f.key).join(', ');

export const EBAY_TITLE_MAX_CHARS = 80;
export const FACEBOOK_TITLE_MAX_CHARS = 100;
export const WEBSITE_TITLE_MAX_CHARS = 120;

/**
 * Default platform condition mappings (user's physical inspection always overrides sources).
 */
export const EBAY_CONDITION_MAP: Record<ItemCondition, string> = {
  new: 'New',
  open_box: 'Open box',
  like_new: 'Used — Like New',
  good: 'Used — Good',
  fair: 'Used — Fair / Acceptable',
  for_parts: 'For parts or not working',
};

export const FACEBOOK_CONDITION_MAP: Record<ItemCondition, string> = {
  new: 'New',
  open_box: 'Used - Like New',
  like_new: 'Used - Like New',
  good: 'Used - Good',
  fair: 'Used - Fair',
  for_parts: 'Used - Fair (For Parts)',
};

export interface ReadinessCheckItem {
  id: string;
  label: string;
  satisfied: boolean;
  importance: 'core' | 'recommended';
  sourceNote?: string;
}

export interface PlatformReadiness {
  platform: 'ebay' | 'facebook';
  title: string;
  conditionLabel: string;
  coreReady: number;
  coreTotal: number;
  recommendedReady: number;
  recommendedTotal: number;
  checks: ReadinessCheckItem[];
}

function hasField(activeClaims: ClaimRow[], fields: string[]): boolean {
  const target = new Set(fields);
  return activeClaims.some((c) => target.has(c.field) && c.value.trim().length > 0);
}

/**
 * Evaluates listing readiness for eBay Canada and Facebook Marketplace using
 * only captured inspection data, uploaded photos, and non-rejected claims.
 */
export function evaluateMarketplaceReadiness(
  item: Pick<ItemRow, 'label' | 'condition' | 'notes' | 'missing_items'>,
  claims: ClaimRow[],
  photoCount: number
): { ebay: PlatformReadiness; facebook: PlatformReadiness; conflictCount: number } {
  const activeClaims = claims.filter((c) => c.status !== 'rejected');
  const conflictCount = claims.filter((c) => c.status === 'conflict').length;

  const hasTitle = Boolean(item.label?.trim()) || hasField(activeClaims, ['title']);
  const hasPhoto = photoCount > 0;
  const hasBrand = hasField(activeClaims, ['brand', 'manufacturer']);
  const hasModelOrId = hasField(activeClaims, ['model', 'mpn', 'upc', 'ean', 'asin']);
  const hasColor = hasField(activeClaims, ['color']);
  const hasShippingSize = hasField(activeClaims, ['package_dimensions', 'dimensions', 'size', 'screen_size']);
  const hasWeight = hasField(activeClaims, ['weight']);
  const hasIncluded = hasField(activeClaims, ['included_accessories']);
  const hasPriceRef = hasField(activeClaims, ['price_seen_cad']);
  const hasHighlights = hasField(activeClaims, ['features', 'spec', 'connectivity', 'resolution', 'screen_size']);
  const hasCompatibility = hasField(activeClaims, ['compatibility']);
  const hasConditionAndInspection = Boolean(item.condition);
  // A blank box means everything is included, except on for-parts items.
  const hasAccessoryClarity = inclusionLine(item) !== null || hasIncluded;

  const ebayChecks: ReadinessCheckItem[] = [
    { id: 'title', label: 'Title / Product Name', satisfied: hasTitle, importance: 'core' },
    { id: 'photos', label: 'Photos', satisfied: hasPhoto, importance: 'core', sourceNote: hasPhoto ? `${photoCount} uploaded` : 'Upload photo or fallback in Phase 4' },
    { id: 'condition', label: 'Condition (Your Inspection)', satisfied: hasConditionAndInspection, importance: 'core', sourceNote: EBAY_CONDITION_MAP[item.condition] },
    { id: 'brand', label: 'Brand', satisfied: hasBrand, importance: 'core' },
    { id: 'model', label: 'Model / MPN / UPC / ASIN', satisfied: hasModelOrId, importance: 'core' },
    { id: 'weight', label: 'Weight (Shipping Est.)', satisfied: hasWeight, importance: 'recommended' },
    { id: 'dims', label: 'Dimensions / Box Size', satisfied: hasShippingSize, importance: 'recommended' },
    { id: 'color', label: 'Colour', satisfied: hasColor, importance: 'recommended' },
    { id: 'included', label: 'Items Included', satisfied: hasIncluded, importance: 'recommended' },
    { id: 'price_cad', label: 'Retail Price Seen (CAD)', satisfied: hasPriceRef, importance: 'recommended' },
  ];

  const fbChecks: ReadinessCheckItem[] = [
    { id: 'title', label: 'Title / Product Name', satisfied: hasTitle, importance: 'core' },
    { id: 'photos', label: 'Photos', satisfied: hasPhoto, importance: 'core', sourceNote: hasPhoto ? `${photoCount} uploaded` : 'Needs photo' },
    { id: 'condition', label: 'Condition (Your Inspection)', satisfied: hasConditionAndInspection, importance: 'core', sourceNote: FACEBOOK_CONDITION_MAP[item.condition] },
    { id: 'highlights', label: 'Key Features / Specs', satisfied: hasHighlights, importance: 'core' },
    { id: 'accessories', label: 'What’s Included / Missing', satisfied: hasAccessoryClarity, importance: 'core' },
    { id: 'brand', label: 'Brand', satisfied: hasBrand, importance: 'recommended' },
    { id: 'size', label: 'Size / Dimensions', satisfied: hasShippingSize, importance: 'recommended' },
    { id: 'compat', label: 'Compatibility', satisfied: hasCompatibility, importance: 'recommended' },
    { id: 'price_cad', label: 'Retail Price Seen (CAD)', satisfied: hasPriceRef, importance: 'recommended' },
  ];

  const summarize = (
    platform: 'ebay' | 'facebook',
    title: string,
    conditionLabel: string,
    checks: ReadinessCheckItem[]
  ): PlatformReadiness => ({
    platform,
    title,
    conditionLabel,
    coreReady: checks.filter((c) => c.importance === 'core' && c.satisfied).length,
    coreTotal: checks.filter((c) => c.importance === 'core').length,
    recommendedReady: checks.filter((c) => c.importance === 'recommended' && c.satisfied).length,
    recommendedTotal: checks.filter((c) => c.importance === 'recommended').length,
    checks,
  });

  return {
    ebay: summarize('ebay', 'eBay Canada (≤80-char title)', EBAY_CONDITION_MAP[item.condition], ebayChecks),
    facebook: summarize('facebook', 'Facebook Marketplace (CAD)', FACEBOOK_CONDITION_MAP[item.condition], fbChecks),
    conflictCount,
  };
}
