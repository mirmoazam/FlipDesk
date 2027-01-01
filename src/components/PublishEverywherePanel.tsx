'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, Loader2, Plus, Rocket } from 'lucide-react';
import {
  EbayCategoryPicker,
  initialEbayCategory,
  useEbayStatus,
} from '@/components/EbayCategoryPicker';
import { PLATFORM_LABELS, type ListingPlatform, type ListingRow } from '@/types/database';

const PLATFORMS: ListingPlatform[] = ['ebay', 'website', 'facebook'];

interface WebsiteStatus {
  ready: boolean;
  categories: Array<{ id: number; name: string }>;
  error: string | null;
}

interface ChannelResult {
  ok: boolean;
  message: string;
  url?: string | null;
}

interface PublishEverywherePanelProps {
  itemId: string;
  isSold: boolean;
  hasVideo: boolean;
  hasDuplicate: boolean;
  listings: ListingRow[];
  drafts: Record<string, { title: string; description: string; price: string }>;
  onUpdated: () => Promise<void>;
  onError: (msg: string) => void;
}

async function sendJson(url: string, method: 'POST' | 'PATCH', body: unknown) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(typeof json.error === 'string' ? json.error : `Request failed (${res.status}).`);
  }
  return json;
}

/** One confirmed price, one tap: eBay and the website by API, then the guided Facebook step. */
export function PublishEverywherePanel({
  itemId,
  isSold,
  hasVideo,
  hasDuplicate,
  listings,
  drafts,
  onUpdated,
  onError,
}: PublishEverywherePanelProps) {
  const ebayStatus = useEbayStatus();
  const [websiteStatus, setWebsiteStatus] = useState<WebsiteStatus | null>(null);

  const byPlatform = (platform: ListingPlatform) => listings.find((l) => l.platform === platform);
  const ebay = byPlatform('ebay');
  const website = byPlatform('website');

  const [selected, setSelected] = useState<Record<ListingPlatform, boolean>>({
    ebay: true,
    website: true,
    facebook: true,
  });
  const [price, setPrice] = useState(
    String(listings.find((l) => l.price_estimate_cad !== null)?.price_estimate_cad ?? '')
  );
  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const [priceConfirmed, setPriceConfirmed] = useState(false);
  const [ebayCategory, setEbayCategory] = useState(() => initialEbayCategory(ebay));
  const [websiteCategoryId, setWebsiteCategoryId] = useState(
    website?.item_specifics._woo_category_id ?? ''
  );
  const [busy, setBusy] = useState<'draft' | 'publish' | 'add' | null>(null);
  const [results, setResults] = useState<Partial<Record<ListingPlatform, ChannelResult>>>({});

  useEffect(() => {
    let active = true;
    fetch('/api/website/status', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: WebsiteStatus | null) => {
        if (active && json) setWebsiteStatus(json);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const base = `/api/items/${encodeURIComponent(itemId)}/listings`;

  /** Why a channel cannot be used right now, or null when it can. */
  function blockedReason(platform: ListingPlatform): string | null {
    if (!byPlatform(platform)) return 'No draft yet';
    if (platform === 'ebay') {
      if (!ebayStatus) return 'Checking…';
      if (!ebayStatus.readyToPush) return 'Not connected (README, section 9)';
    }
    if (platform === 'website') {
      if (!websiteStatus) return 'Checking…';
      if (!websiteStatus.ready) return websiteStatus.error ?? 'Not connected (README, section 10)';
    }
    return null;
  }

  const active = PLATFORMS.filter((p) => selected[p] && !blockedReason(p));

  async function addWebsiteDraft() {
    setBusy('add');
    try {
      // Only the website, so edits already made to the other drafts are kept.
      const json = await sendJson(base, 'POST', { platforms: ['website'] });
      if (typeof json.warning === 'string') onError(json.warning);
      await onUpdated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not create the website draft.');
    } finally {
      setBusy(null);
    }
  }

  /** Gives eBay up to a minute and a half to process the video. Returns a note when it is left out. */
  async function prepareEbayVideo(): Promise<string> {
    if (!hasVideo) return '';
    try {
      for (let attempt = 0; attempt < 18; attempt += 1) {
        const json = await sendJson(`/api/items/${encodeURIComponent(itemId)}/media/ebay-video`, 'POST', {});
        if (json.status === 'LIVE' || json.status === 'NONE') return '';
        if (json.status === 'FAILED') {
          return ` (without the video: ${String(json.message || 'eBay could not process it.')})`;
        }
        setResults((prev) => ({ ...prev, ebay: { ok: true, message: 'eBay is processing the video…' } }));
        await new Promise((resolve) => setTimeout(resolve, 5000));
      }
      return ' (without the video: eBay is still processing it. Send again in a few minutes to add it.)';
    } catch (err) {
      return ` (without the video: ${err instanceof Error ? err.message : 'upload failed.'})`;
    }
  }

  async function pushChannel(
    platform: ListingPlatform,
    mode: 'draft' | 'publish',
    priceCad: number
  ): Promise<ChannelResult> {
    const listing = byPlatform(platform)!;

    if (platform === 'facebook') {
      return { ok: true, message: 'Text and price ready. Finish in the Facebook app below.' };
    }

    if (platform === 'website') {
      const json = await sendJson(`${base}/website-push`, 'POST', {
        listing_id: listing.id,
        status: mode,
        category_id: websiteCategoryId ? Number(websiteCategoryId) : null,
        confirmed_price_cad: priceCad,
        price_confirmed: true,
        allow_duplicate: allowDuplicate,
      });
      return json.live
        ? { ok: true, message: 'Live', url: json.url as string }
        : { ok: true, message: 'Draft saved in WooCommerce' };
    }

    const videoNote = await prepareEbayVideo();
    await sendJson(`${base}/ebay-push`, 'POST', {
      action: 'create_draft',
      listing_id: listing.id,
      category_id: ebayCategory.id,
      category_picked: ebayCategory.picked,
      confirmed_price_cad: priceCad,
      price_confirmed: true,
      allow_duplicate: allowDuplicate,
    });
    if (mode === 'draft') {
      return { ok: true, message: `Unpublished offer saved${videoNote}` };
    }
    const json = await sendJson(`${base}/ebay-push`, 'POST', {
      action: 'publish',
      listing_id: listing.id,
    });
    const published = json.published as { url: string; env: string };
    return {
      ok: true,
      message: `${published.env === 'sandbox' ? 'Live in the eBay SANDBOX (test only)' : 'Live'}${videoNote}`,
      url: published.url,
    };
  }

  async function run(mode: 'draft' | 'publish') {
    const priceCad = Number.parseFloat(price);
    if (!Number.isFinite(priceCad) || priceCad <= 0) {
      onError('Enter a valid CAD price.');
      return;
    }
    if (active.includes('ebay') && !ebayCategory.id) {
      onError('FlipDesk could not choose an eBay category yet. Tap Change beside it, or untick eBay.');
      return;
    }
    if (mode === 'publish') {
      const names = active.filter((p) => p !== 'facebook').map((p) => PLATFORM_LABELS[p]);
      if (
        names.length > 0 &&
        !window.confirm(`Publish LIVE on ${names.join(' and ')} for $${priceCad.toFixed(2)} CAD?`)
      ) {
        return;
      }
    }

    setBusy(mode);
    setResults({});
    try {
      // Save on-screen edits for every draft first: the push routes read the database,
      // and the refresh afterwards would otherwise discard unsaved text.
      const saveErrors: Partial<Record<ListingPlatform, string>> = {};
      await Promise.all(
        listings.map(async (listing) => {
          const draft = drafts[listing.id];
          if (!draft) return;
          try {
            await sendJson(base, 'PATCH', {
              listing_id: listing.id,
              title: draft.title,
              description: draft.description,
              ...(active.includes(listing.platform) ? { price_estimate_cad: priceCad } : {}),
            });
          } catch (err) {
            saveErrors[listing.platform] = err instanceof Error ? err.message : 'Could not save edits.';
          }
        })
      );

      // Channels are independent: one failing never blocks or undoes another.
      await Promise.all(
        active.map(async (platform) => {
          let result: ChannelResult;
          try {
            if (saveErrors[platform]) throw new Error(saveErrors[platform]);
            result = await pushChannel(platform, mode, priceCad);
          } catch (err) {
            result = { ok: false, message: err instanceof Error ? err.message : 'Failed.' };
          }
          setResults((prev) => ({ ...prev, [platform]: result }));
        })
      );
      if (Object.keys(saveErrors).length === 0) await onUpdated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not refresh the item.');
    } finally {
      setBusy(null);
    }
  }

  const disabled = busy !== null || isSold || !priceConfirmed || active.length === 0;

  return (
    <section className="space-y-3 rounded-2xl border border-brand-600 bg-white p-4 shadow-sm">
      <div>
        <h2 className="text-sm font-bold text-slate-900">Post everywhere</h2>
        <p className="text-xs text-slate-500">
          {isSold
            ? 'This item is marked sold, so posting is turned off.'
            : 'Listings already live are updated in place, not duplicated. Their quantity stays as it is.'}
        </p>
        {hasVideo && (
          <p className="mt-1 text-xs text-slate-500">
            Your first video goes to eBay. FrugalXPress can’t take videos from FlipDesk; for Facebook,
            share it from the Photos tab.
          </p>
        )}
      </div>

      <ul className="space-y-1.5">
        {PLATFORMS.map((platform) => {
          const blocked = blockedReason(platform);
          const result = results[platform];
          const listing = byPlatform(platform);
          return (
            <li key={platform} className="rounded-lg border border-slate-200 px-3 py-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 font-semibold text-slate-900">
                  <input
                    type="checkbox"
                    checked={selected[platform] && !blocked}
                    disabled={Boolean(blocked) || busy !== null}
                    onChange={(e) =>
                      setSelected((prev) => ({ ...prev, [platform]: e.target.checked }))
                    }
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  {PLATFORM_LABELS[platform]}
                  {platform === 'ebay' && ebayStatus?.readyToPush && ebayStatus.env === 'sandbox' && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                      SANDBOX
                    </span>
                  )}
                </label>
                {platform === 'website' && !listing ? (
                  <button
                    type="button"
                    onClick={() => void addWebsiteDraft()}
                    disabled={busy !== null}
                    className="inline-flex items-center gap-1 rounded-full border border-slate-300 px-2.5 py-1 text-[11px] font-medium text-slate-700 disabled:opacity-50"
                  >
                    {busy === 'add' ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Plus className="h-3 w-3" />
                    )}
                    Add draft
                  </button>
                ) : (
                  <span className="text-right text-[11px] text-slate-500">
                    {blocked ?? (listing?.status === 'posted' ? 'Posted' : 'Draft')}
                  </span>
                )}
              </div>
              {result && (
                <p
                  role="status"
                  className={`mt-1.5 flex items-start gap-1.5 text-[11px] ${
                    result.ok ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {result.ok ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="min-w-0 break-words">{result.message}</span>
                  {result.url && (
                    <a
                      href={result.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex shrink-0 items-center gap-1 font-semibold hover:underline"
                    >
                      View <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  {platform === 'facebook' && result.ok && (
                    <a href="#listing-facebook" className="shrink-0 font-semibold hover:underline">
                      Go to steps
                    </a>
                  )}
                </p>
              )}
            </li>
          );
        })}
      </ul>

      {active.includes('ebay') && ebay && (
        <EbayCategoryPicker
          itemId={itemId}
          title={ebay.title}
          value={ebayCategory.id}
          savedId={ebay.item_specifics._ebay_category_id ?? ''}
          onChange={setEbayCategory}
        />
      )}

      {active.includes('website') && (websiteStatus?.categories.length ?? 0) > 0 && (
        <select
          aria-label="FrugalXPress category"
          value={websiteCategoryId}
          onChange={(e) => setWebsiteCategoryId(e.target.value)}
          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-brand-600 focus:outline-none"
        >
          <option value="">FrugalXPress category (optional)</option>
          {websiteStatus!.categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      )}

      <div>
        <label htmlFor="publish-price" className="mb-1 block text-xs font-semibold text-slate-700">
          Price for all selected (CAD)
        </label>
        <input
          id="publish-price"
          type="number"
          inputMode="decimal"
          step="0.01"
          min="0"
          value={price}
          onChange={(e) => {
            setPrice(e.target.value);
            setPriceConfirmed(false);
          }}
          className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-brand-600 focus:outline-none"
        />
      </div>

      <label className="flex items-start gap-2 text-xs text-slate-700">
        <input
          type="checkbox"
          checked={priceConfirmed}
          onChange={(e) => setPriceConfirmed(e.target.checked)}
          className="mt-0.5 h-4 w-4 rounded border-slate-300"
        />
        <span>
          I confirm <strong>${price || '0'} CAD</strong> is my price, not an unreviewed estimate.
        </span>
      </label>

      {hasDuplicate && (
        <label className="flex items-start gap-2 text-xs text-amber-900">
          <input
            type="checkbox"
            checked={allowDuplicate}
            onChange={(e) => setAllowDuplicate(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-slate-300"
          />
          <span>It’s a different product, so list it separately.</span>
        </label>
      )}

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => void run('draft')}
          disabled={disabled}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white py-2.5 text-xs font-semibold text-slate-800 disabled:opacity-50"
        >
          {busy === 'draft' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Send drafts to eBay &amp; website
        </button>
        <button
          type="button"
          onClick={() => void run('publish')}
          disabled={disabled}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-brand-600 py-2.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
        >
          {busy === 'publish' ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Rocket className="h-3.5 w-3.5" />
          )}
          Publish live
        </button>
      </div>
    </section>
  );
}
