-- Phase 6: allow WooCommerce website listings alongside eBay and Facebook.
-- Safe to run more than once. Changes no existing rows.

alter table public.listings
  drop constraint if exists listings_platform_check;

alter table public.listings
  add constraint listings_platform_check
  check (platform in ('ebay', 'facebook', 'website'));
