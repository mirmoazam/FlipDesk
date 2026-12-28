export type ItemStatus =
  | 'captured'
  | 'enriched'
  | 'needs_review'
  | 'ready'
  | 'listed'
  | 'sold';

export type ItemCondition =
  | 'new'
  | 'open_box'
  | 'like_new'
  | 'good'
  | 'fair'
  | 'for_parts';

export type SourceType =
  | 'photo'
  | 'video'
  | 'url'
  | 'text'
  | 'screenshot'
  | 'shortcut'
  | 'playwright'
  | 'amazon_photo';

export type CaptureStatus =
  | 'stored'
  | 'pending'
  | 'processing'
  | 'extracted'
  | 'failed';

export type ClaimStatus = 'pending' | 'approved' | 'rejected' | 'conflict';

export interface ClaimRow {
  id: string;
  item_id: string;
  source_id: string;
  field: string;
  value: string;
  evidence_quote: string;
  confidence: number | null;
  status: ClaimStatus;
  overridden_by_user: boolean;
  created_at: string;
}

export interface ProductRow {
  id: string;
  item_id: string;
  brand: string | null;
  model: string | null;
  category: string | null;
  upc_or_asin: string | null;
  specs: Record<string, string | string[]>;
  condition: string | null;
  missing_items: string | null;
  approved_notes: string | null;
  estimated_low_cad: number | null;
  estimated_high_cad: number | null;
  updated_at: string;
}

export type ListingPlatform = 'ebay' | 'facebook' | 'website';
export type ListingStatus = 'draft' | 'posted' | 'sold';

export interface ListingRow {
  id: string;
  item_id: string;
  platform: ListingPlatform;
  title: string;
  item_specifics: Record<string, string>;
  description: string;
  price_estimate_cad: number | null;
  price_is_estimate: boolean;
  status: ListingStatus;
  external_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface AmazonPhotoRef {
  id: string;
  url: string;
  order: number;
}

export interface ItemRow {
  id: string;
  label: string | null;
  status: ItemStatus;
  condition: ItemCondition;
  notes: string;
  missing_items: string;
  source_url: string | null;
  currency: 'CAD';
  estimated_price_cad: number | null;
  sold_price_cad: number | null;
  sold_at: string | null;
  /** Added by migration 0004; missing until it has been run. */
  quantity?: number;
  merged_into?: string | null;
  created_at: string;
  updated_at: string;
}

export interface SourceRow {
  id: string;
  item_id: string | null;
  type: SourceType;
  url: string | null;
  page_title: string | null;
  raw_text: string | null;
  storage_path: string | null;
  metadata: Record<string, unknown>;
  capture_status: CaptureStatus;
  attempts: number;
  locked_at: string | null;
  last_error: string | null;
  created_at: string;
}

export interface PhotoView {
  id: string;
  storagePath: string;
  signedUrl: string;
  metadata: {
    originalName?: string;
    mimeType?: string;
    sizeBytes?: number;
    width?: number;
    height?: number;
    order?: number;
    convertedFromHeic?: boolean;
  };
}

export interface VideoView {
  id: string;
  signedUrl: string;
  sizeBytes: number | null;
}

export interface ItemWithMedia extends ItemRow {
  photos: PhotoView[];
  pendingUrlJob: Pick<SourceRow, 'id' | 'url' | 'capture_status' | 'last_error' | 'created_at'> | null;
}

export const PLATFORM_LABELS: Record<ListingPlatform, string> = {
  ebay: 'eBay Canada',
  facebook: 'Facebook Marketplace',
  website: 'FrugalXPress',
};

export const CONDITION_LABELS: Record<ItemCondition, string> = {
  new: 'New',
  open_box: 'Open Box',
  like_new: 'Like New',
  good: 'Good',
  fair: 'Fair',
  for_parts: 'For Parts / Not Working',
};

export const STATUS_LABELS: Record<ItemStatus, string> = {
  captured: 'Captured',
  enriched: 'Enriched',
  needs_review: 'Needs Review',
  ready: 'Ready',
  listed: 'Listed',
  sold: 'Sold',
};
