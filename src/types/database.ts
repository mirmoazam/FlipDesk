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

export interface ItemWithMedia extends ItemRow {
  photos: PhotoView[];
  pendingUrlJob: Pick<SourceRow, 'id' | 'url' | 'capture_status' | 'last_error' | 'created_at'> | null;
}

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
