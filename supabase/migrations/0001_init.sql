-- FlipDesk Initial Schema (Phase 1)
-- Strictly 6 tables: items, sources, claims, products, listings, events
-- Currency default: CAD (Canada)

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Helper trigger function for updated_at
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. items
-- ---------------------------------------------------------------------------
create table if not exists public.items (
  id uuid primary key default gen_random_uuid(),
  label text,
  status text not null default 'captured'
    check (status in ('captured', 'enriched', 'needs_review', 'ready', 'listed', 'sold')),
  condition text not null
    check (condition in ('new', 'open_box', 'like_new', 'good', 'fair', 'for_parts')),
  notes text not null default '',
  missing_items text not null default '',
  source_url text,
  currency text not null default 'CAD'
    check (currency = 'CAD'),
  estimated_price_cad numeric(10, 2),
  sold_price_cad numeric(10, 2),
  sold_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists items_status_created_idx
  on public.items (status, created_at desc);

drop trigger if exists items_set_updated_at on public.items;
create trigger items_set_updated_at
  before update on public.items
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 2. sources
-- Stores captured photos, URLs, pasted/page text, screenshots, Playwright runs,
-- and Amazon fallback photo metadata. Also acts as the capture job queue.
-- ---------------------------------------------------------------------------
create table if not exists public.sources (
  id uuid primary key default gen_random_uuid(),
  item_id uuid references public.items(id) on delete cascade,
  type text not null
    check (type in ('photo', 'url', 'text', 'screenshot', 'shortcut', 'playwright', 'amazon_photo')),
  url text,
  page_title text,
  raw_text text,
  storage_path text,
  metadata jsonb not null default '{}'::jsonb,
  capture_status text not null default 'stored'
    check (capture_status in ('stored', 'pending', 'processing', 'extracted', 'failed')),
  attempts integer not null default 0,
  locked_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);

create index if not exists sources_item_created_idx
  on public.sources (item_id, created_at desc);

create index if not exists sources_pending_jobs_idx
  on public.sources (capture_status, created_at asc)
  where capture_status = 'pending';

-- ---------------------------------------------------------------------------
-- 3. claims
-- Every claim links to a source and carries verbatim supporting text.
-- ---------------------------------------------------------------------------
create table if not exists public.claims (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items(id) on delete cascade,
  source_id uuid not null references public.sources(id) on delete cascade,
  field text not null,
  value text not null,
  evidence_quote text not null,
  confidence numeric(4, 3)
    check (confidence is null or (confidence >= 0 and confidence <= 1)),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'conflict')),
  overridden_by_user boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists claims_item_field_idx
  on public.claims (item_id, field, status);

create index if not exists claims_source_idx
  on public.claims (source_id);

-- ---------------------------------------------------------------------------
-- 4. products
-- Approved facts snapshot per item (user inspection overrides condition & accessories).
-- ---------------------------------------------------------------------------
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null unique references public.items(id) on delete cascade,
  brand text,
  model text,
  category text,
  upc_or_asin text,
  specs jsonb not null default '{}'::jsonb,
  condition text,
  missing_items text,
  approved_notes text,
  estimated_low_cad numeric(10, 2),
  estimated_high_cad numeric(10, 2),
  updated_at timestamptz not null default now()
);

drop trigger if exists products_set_updated_at on public.products;
create trigger products_set_updated_at
  before update on public.products
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 5. listings
-- Generated eBay (max 80-char title) and Facebook Marketplace listings.
-- ---------------------------------------------------------------------------
create table if not exists public.listings (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items(id) on delete cascade,
  platform text not null
    check (platform in ('ebay', 'facebook')),
  title text not null,
  item_specifics jsonb not null default '{}'::jsonb,
  description text not null default '',
  price_estimate_cad numeric(10, 2),
  price_is_estimate boolean not null default true,
  status text not null default 'draft'
    check (status in ('draft', 'posted', 'sold')),
  external_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint listings_ebay_title_len
    check (platform <> 'ebay' or char_length(title) <= 80)
);

create index if not exists listings_item_platform_idx
  on public.listings (item_id, platform);

drop trigger if exists listings_set_updated_at on public.listings;
create trigger listings_set_updated_at
  before update on public.listings
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 6. events
-- Audit log for items, uploads, auth rate-limiting, jobs, reviews, listings, exports.
-- ---------------------------------------------------------------------------
create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  item_id uuid references public.items(id) on delete set null,
  type text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists events_item_created_idx
  on public.events (item_id, created_at desc);

create index if not exists events_type_created_idx
  on public.events (type, created_at desc);

-- ---------------------------------------------------------------------------
-- Row Level Security (Default Deny for anon/authenticated)
-- All FlipDesk access goes through authenticated server-side API routes
-- using SUPABASE_SERVICE_ROLE_KEY after APP_PIN verification.
-- ---------------------------------------------------------------------------
alter table public.items enable row level security;
alter table public.sources enable row level security;
alter table public.claims enable row level security;
alter table public.products enable row level security;
alter table public.listings enable row level security;
alter table public.events enable row level security;

-- Explicit grants: lock down anon/authenticated, grant service_role access
grant usage on schema public to service_role;

grant select, insert, update, delete on table
  public.items,
  public.sources,
  public.claims,
  public.products,
  public.listings,
  public.events
to service_role;

revoke all on table
  public.items,
  public.sources,
  public.claims,
  public.products,
  public.listings,
  public.events
from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Private Storage Bucket: flipdesk-media
-- Set public = false, 15 MB per file limit, images only.
-- If your Supabase role does not allow inserting into storage.buckets via SQL,
-- create the private bucket manually in Dashboard -> Storage -> New bucket.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'flipdesk-media',
  'flipdesk-media',
  false,
  15728640,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
)
on conflict (id) do update
set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
