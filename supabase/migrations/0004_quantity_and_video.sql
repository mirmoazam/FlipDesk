-- Phase 7: item quantity, merged duplicates, and private videos.
-- Safe to run more than once. Changes no existing rows. Still the same 6 tables.

-- How many identical units you have. merged_into marks a second capture of a
-- product that is already listed, so it is never posted as its own listing.
alter table public.items
  add column if not exists quantity integer not null default 1,
  add column if not exists merged_into uuid references public.items(id) on delete set null;

alter table public.items drop constraint if exists items_quantity_check;
alter table public.items
  add constraint items_quantity_check check (quantity between 1 and 100);

alter table public.sources drop constraint if exists sources_type_check;
alter table public.sources
  add constraint sources_type_check
  check (type in ('photo', 'video', 'url', 'text', 'screenshot', 'shortcut', 'playwright', 'amazon_photo'));

-- The bucket stays private; it now also accepts MP4 videos up to 50 MB.
update storage.buckets
set
  public = false,
  file_size_limit = 52428800,
  allowed_mime_types = array[
    'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'video/mp4'
  ]
where id = 'flipdesk-media';
