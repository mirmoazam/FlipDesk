-- Fix: Grant server-side service_role explicit privileges on FlipDesk tables
-- while keeping anon and authenticated completely locked down.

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
