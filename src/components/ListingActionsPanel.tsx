'use client';

import { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  Rocket,
  Search,
  Send,
  ShieldAlert,
} from 'lucide-react';
import type { ListingRow } from '@/types/database';

interface EbayStatus {
  env: 'sandbox' | 'production';
  marketplaceId: string;
  hasOAuthConfig: boolean;
  hasUserToken: boolean;
  hasPolicies: boolean;
  readyToPush: boolean;
}

interface EbayCategoryOption {
  categoryId: string;
  categoryName: string;
  path: string;
}

interface EbayPushPanelProps {
  itemId: string;
  listing: ListingRow;
  draftTitle: string;
  draftPrice: string;
  onUpdated: () => Promise<void>;
  onError: (msg: string) => void;
  onToast: (msg: string) => void;
}

export function EbayPushPanel({
  itemId,
  listing,
  draftTitle,
  draftPrice,
  onUpdated,
  onError,
  onToast,
}: EbayPushPanelProps) {
  const [status, setStatus] = useState<EbayStatus | null>(null);
  const [categoryQuery, setCategoryQuery] = useState(draftTitle.slice(0, 40));
  const [categoryId, setCategoryId] = useState(listing.item_specifics._ebay_category_id ?? '');
  const [categories, setCategories] = useState<EbayCategoryOption[]>([]);
  const [searchingCats, setSearchingCats] = useState(false);
  const [priceConfirmed, setPriceConfirmed] = useState(false);
  const [busyAction, setBusyAction] = useState<'draft' | 'publish' | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/ebay/status', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: EbayStatus | null) => {
        if (active && json) setStatus(json);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const offerId = listing.item_specifics._ebay_offer_id;
  const sku = listing.item_specifics._ebay_sku;
  const pushedEnv = listing.item_specifics._ebay_env || status?.env || 'sandbox';

  async function searchCategories() {
    if (categoryQuery.trim().length < 2) return;
    setSearchingCats(true);
    try {
      const res = await fetch(
        `/api/ebay/categories?q=${encodeURIComponent(categoryQuery.trim())}`
      );
      const json = (await res.json().catch(() => ({}))) as {
        categories?: EbayCategoryOption[];
        error?: string;
      };
      if (!res.ok) {
        onError(json.error ?? 'Category lookup failed.');
        return;
      }
      setCategories(json.categories ?? []);
    } catch {
      onError('Network error looking up eBay categories.');
    } finally {
      setSearchingCats(false);
    }
  }

  async function handleCreateDraft() {
    const priceNum = Number.parseFloat(draftPrice);
    if (!Number.isFinite(priceNum) || priceNum <= 0) {
      onError('Enter a valid CAD listing price first.');
      return;
    }
    if (!categoryId.trim()) {
      onError('Select or enter an eBay Category ID first.');
      return;
    }
    if (!priceConfirmed) {
      onError('Tick the confirmation box to confirm the CAD price before pushing.');
      return;
    }

    setBusyAction('draft');
    try {
      const res = await fetch(`/api/items/${encodeURIComponent(itemId)}/listings/ebay-push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_draft',
          listing_id: listing.id,
          category_id: categoryId.trim(),
          confirmed_price_cad: priceNum,
          price_confirmed: true,
          quantity: 1,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        ebay?: { offerId: string; env: string };
      };
      if (!res.ok) {
        onError(json.error ?? 'eBay draft creation failed.');
        return;
      }
      await onUpdated();
      onToast(`Created eBay ${json.ebay?.env ?? ''} draft offer (${json.ebay?.offerId ?? ''})`);
    } catch {
      onError('Network error creating eBay draft.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handlePublishLive() {
    const ok = window.confirm(
      `Publish this offer LIVE on eBay (${pushedEnv.toUpperCase()}) for $${draftPrice} CAD?`
    );
    if (!ok) return;

    setBusyAction('publish');
    try {
      const res = await fetch(`/api/items/${encodeURIComponent(itemId)}/listings/ebay-push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'publish',
          listing_id: listing.id,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        published?: { url: string };
      };
      if (!res.ok) {
        onError(json.error ?? 'Failed to publish eBay listing.');
        return;
      }
      await onUpdated();
      onToast('Published on eBay!');
    } catch {
      onError('Network error publishing to eBay.');
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
          <Send className="h-3.5 w-3.5 text-brand-600" />
          Official eBay Canada API Push
        </span>
        {status && (
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
              status.env === 'production'
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-amber-100 text-amber-800'
            }`}
          >
            {status.env} · {status.marketplaceId}
          </span>
        )}
      </div>

      {!status?.readyToPush ? (
        <div className="space-y-1.5 rounded-lg border border-slate-200 bg-white p-2.5 text-[11px] text-slate-600">
          <p className="font-medium text-slate-800">
            eBay API credentials not fully configured yet.
          </p>
          <p>
            Add <code className="font-mono">EBAY_CLIENT_ID</code>,{' '}
            <code className="font-mono">EBAY_CLIENT_SECRET</code>,{' '}
            <code className="font-mono">EBAY_REFRESH_TOKEN</code>, and policy IDs in{' '}
            <code className="font-mono">.env.local</code> (see README Phase 5).
          </p>
          {status?.hasOAuthConfig && !status?.hasUserToken && (
            <a
              href="/api/ebay/oauth/start"
              className="mt-1 inline-flex items-center gap-1 rounded-full bg-brand-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-brand-700"
            >
              Connect eBay Account (OAuth)
            </a>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {/* Category lookup */}
          <div className="flex gap-1.5">
            <input
              type="text"
              placeholder="Search eBay category…"
              value={categoryQuery}
              onChange={(e) => setCategoryQuery(e.target.value)}
              className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-brand-600 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void searchCategories()}
              disabled={searchingCats}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
            >
              {searchingCats ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Search className="h-3 w-3" />
              )}
              Find
            </button>
          </div>

          {categories.length > 0 && (
            <select
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-brand-600 focus:outline-none"
            >
              <option value="">Pick a suggested eBay category…</option>
              {categories.map((cat) => (
                <option key={cat.categoryId} value={cat.categoryId}>
                  {cat.path} ({cat.categoryId})
                </option>
              ))}
            </select>
          )}

          <input
            type="text"
            placeholder="eBay Category ID (e.g., 168061)"
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-brand-600 focus:outline-none"
          />

          <label className="flex items-start gap-2 text-[11px] text-slate-700">
            <input
              type="checkbox"
              checked={priceConfirmed}
              onChange={(e) => setPriceConfirmed(e.target.checked)}
              className="mt-0.5 rounded border-slate-300"
            />
            <span>
              I confirm the listing price is <strong>${draftPrice || '0'} CAD</strong> (not just an
              unreviewed estimate).
            </span>
          </label>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleCreateDraft()}
              disabled={busyAction !== null}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-brand-600 px-3 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
            >
              {busyAction === 'draft' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              {offerId ? 'Update eBay Draft' : 'Create eBay Draft Offer'}
            </button>
            {offerId && listing.status !== 'posted' && (
              <button
                type="button"
                onClick={() => void handlePublishLive()}
                disabled={busyAction !== null}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {busyAction === 'publish' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Rocket className="h-3.5 w-3.5" />
                )}
                Publish Live
              </button>
            )}
          </div>
        </div>
      )}

      {(offerId || listing.external_url) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-2 text-[11px] text-emerald-900">
          <span>
            {sku ? `SKU: ${sku} · ` : ''}
            {offerId ? `Offer ID: ${offerId}` : ''}
          </span>
          {listing.external_url && (
            <a
              href={listing.external_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-semibold text-emerald-800 hover:underline"
            >
              View on eBay <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      )}
    </div>
  );
}

interface FacebookAssistantPanelProps {
  itemId: string;
  listing: ListingRow;
  draftTitle: string;
  draftPrice: string;
  draftDescription: string;
  conditionLabel: string;
  onSharePhotos: () => Promise<void>;
  onUpdated: () => Promise<void>;
  onError: (msg: string) => void;
  onToast: (msg: string) => void;
}

export function FacebookAssistantPanel({
  itemId,
  listing,
  draftTitle,
  draftPrice,
  draftDescription,
  conditionLabel,
  onSharePhotos,
  onUpdated,
  onError,
  onToast,
}: FacebookAssistantPanelProps) {
  const [doneSteps, setDoneSteps] = useState<Record<string, boolean>>({});
  const [externalUrl, setExternalUrl] = useState(listing.external_url ?? '');
  const [markingPosted, setMarkingPosted] = useState(false);

  async function copyStep(stepKey: string, text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setDoneSteps((prev) => ({ ...prev, [stepKey]: true }));
      onToast(`${label} copied`);
    } catch {
      onError('Clipboard copy failed.');
    }
  }

  async function handleMarkPosted() {
    if (externalUrl.trim() && !/^https?:\/\//i.test(externalUrl.trim())) {
      onError('Paste a valid https:// Facebook listing URL (or leave blank).');
      return;
    }
    setMarkingPosted(true);
    try {
      const res = await fetch(`/api/items/${encodeURIComponent(itemId)}/listings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          listing_id: listing.id,
          status: 'posted',
          external_url: externalUrl.trim() || null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        onError(json.error ?? 'Failed to mark Marketplace listing posted.');
        return;
      }
      await onUpdated();
      onToast('Marked posted on Facebook Marketplace');
    } catch {
      onError('Network error updating status.');
    } finally {
      setMarkingPosted(false);
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-slate-900">
          Facebook Marketplace Create-Listing Assistant
        </span>
        <a
          href="https://www.facebook.com/marketplace/create/item"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 rounded-full bg-blue-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-blue-700"
        >
          Open Create Listing <ExternalLink className="h-3 w-3" />
        </a>
      </div>

      <p className="flex items-start gap-1.5 text-[11px] text-slate-500">
        <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
        Personal Facebook Marketplace has no official API. This guided workflow opens your own
        browser with 1-click copy steps — no auto-login bots or account ban risk.
      </p>

      <ol className="space-y-1.5">
        <li className="flex items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-1.5 ring-1 ring-slate-200">
          <span className="inline-flex items-center gap-1.5">
            {doneSteps.photos ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
            ) : (
              <span className="font-bold text-slate-400">1.</span>
            )}
            Photos (user first, Amazon fallback if empty)
          </span>
          <button
            type="button"
            onClick={() => {
              setDoneSteps((prev) => ({ ...prev, photos: true }));
              void onSharePhotos();
            }}
            className="rounded-full border border-slate-200 px-2.5 py-0.5 text-[11px] font-medium hover:bg-slate-50"
          >
            Save / Share
          </button>
        </li>
        <li className="flex items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-1.5 ring-1 ring-slate-200">
          <span className="inline-flex items-center gap-1.5 truncate">
            {doneSteps.title ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
            ) : (
              <span className="font-bold text-slate-400">2.</span>
            )}
            <span className="truncate">Title: {draftTitle}</span>
          </span>
          <button
            type="button"
            onClick={() => void copyStep('title', draftTitle, 'Title')}
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-200 px-2.5 py-0.5 text-[11px] font-medium hover:bg-slate-50"
          >
            {doneSteps.title ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
            Copy
          </button>
        </li>
        <li className="flex items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-1.5 ring-1 ring-slate-200">
          <span className="inline-flex items-center gap-1.5">
            {doneSteps.price ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
            ) : (
              <span className="font-bold text-slate-400">3.</span>
            )}
            Price (CAD{listing.price_is_estimate ? ' — Est.' : ''}): {draftPrice || '—'}
          </span>
          <button
            type="button"
            disabled={!draftPrice}
            onClick={() => void copyStep('price', draftPrice, 'Price')}
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-200 px-2.5 py-0.5 text-[11px] font-medium hover:bg-slate-50 disabled:opacity-40"
          >
            {doneSteps.price ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
            Copy
          </button>
        </li>
        <li className="flex items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-1.5 ring-1 ring-slate-200">
          <span className="inline-flex items-center gap-1.5">
            <span className="font-bold text-slate-400">4.</span>
            Condition dropdown: <strong>{conditionLabel}</strong>
          </span>
        </li>
        <li className="flex items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-1.5 ring-1 ring-slate-200">
          <span className="inline-flex items-center gap-1.5">
            {doneSteps.desc ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
            ) : (
              <span className="font-bold text-slate-400">5.</span>
            )}
            Description ({draftDescription.length} chars)
          </span>
          <button
            type="button"
            onClick={() => void copyStep('desc', draftDescription, 'Description')}
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-200 px-2.5 py-0.5 text-[11px] font-medium hover:bg-slate-50"
          >
            {doneSteps.desc ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
            Copy
          </button>
        </li>
      </ol>

      <div className="flex gap-1.5 pt-1">
        <input
          type="url"
          placeholder="Paste published Marketplace URL (optional)"
          value={externalUrl}
          onChange={(e) => setExternalUrl(e.target.value)}
          className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-brand-600 focus:outline-none"
        />
        <button
          type="button"
          disabled={markingPosted}
          onClick={() => void handleMarkPosted()}
          className="shrink-0 rounded-lg bg-blue-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {markingPosted ? 'Saving…' : 'Mark Posted'}
        </button>
      </div>
      {listing.external_url && (
        <a
          href={listing.external_url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline"
        >
          Open Posted Marketplace Listing <ExternalLink className="h-3 w-3" />
        </a>
      )}
    </div>
  );
}
