'use client';

import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, Loader2, Trash2 } from 'lucide-react';
import { PLATFORM_LABELS, type ListingPlatform, type ListingRow } from '@/types/database';

interface TakeDownResult {
  platform: ListingPlatform;
  ok: boolean;
  message: string;
}

/** Deletes this item's listings from every site. The item stays in FlipDesk. */
export function TakeDownPanel({
  itemId,
  listings,
  onUpdated,
  onError,
}: {
  itemId: string;
  listings: ListingRow[];
  onUpdated: () => Promise<void>;
  onError: (msg: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<TakeDownResult[]>([]);

  const onSites = listings.filter(
    (l) =>
      l.platform !== 'facebook' &&
      (l.status === 'posted' || l.item_specifics._ebay_listing_id || l.item_specifics._woo_product_id)
  );
  const onFacebook = listings.some((l) => l.platform === 'facebook' && l.status === 'posted');
  if (onSites.length === 0 && !onFacebook && results.length === 0) return null;

  async function takeDown(platforms: ListingPlatform[]) {
    setBusy(true);
    try {
      const res = await fetch(`/api/items/${encodeURIComponent(itemId)}/listings/take-down`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platforms }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; results?: TakeDownResult[] };
      if (!res.ok || !json.results) throw new Error(json.error ?? 'Could not delete the listings.');
      const next = json.results;
      setResults((prev) => [...prev.filter((r) => !next.some((n) => n.platform === r.platform)), ...next]);
      await onUpdated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not delete the listings.');
    } finally {
      setBusy(false);
    }
  }

  function deleteEverywhere() {
    const names = onSites.map((l) => PLATFORM_LABELS[l.platform]).join(' and ');
    const facebook = onFacebook ? ' You will delete the Facebook one yourself in the next step.' : '';
    if (window.confirm(`Delete this listing from ${names}? Buyers will no longer see it.${facebook}`)) {
      void takeDown(['ebay', 'website']);
    }
  }

  return (
    <section className="space-y-2.5 rounded-2xl border border-red-200 bg-white p-4 shadow-sm">
      <div>
        <h2 className="text-sm font-semibold text-slate-900">Delete listing</h2>
        <p className="text-xs text-slate-500">
          Removes it from every site. The item, photos and text stay in FlipDesk.
        </p>
      </div>

      {onSites.length > 0 && (
        <button
          type="button"
          onClick={deleteEverywhere}
          disabled={busy}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-red-600 py-2.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
          Delete from all platforms
        </button>
      )}

      {results.map((r) => (
        <p
          key={r.platform}
          role="status"
          className={`flex items-start gap-1.5 text-xs ${r.ok ? 'text-emerald-700' : 'text-red-700'}`}
        >
          {r.ok ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          )}
          <span>
            {PLATFORM_LABELS[r.platform]}: {r.ok ? r.message : `NOT deleted. ${r.message}`}
          </span>
        </p>
      ))}

      {onFacebook && (
        <div className="space-y-2 rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
          <p>
            <strong>Facebook:</strong> only you can delete this one. Open your listings, delete it
            there, then come back and tap the second button.
          </p>
          <div className="flex flex-wrap gap-2">
            <a
              href="https://www.facebook.com/marketplace/you/selling"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-2 font-semibold text-slate-700"
            >
              Open my Facebook listings <ExternalLink className="h-3 w-3" />
            </a>
            <button
              type="button"
              onClick={() => void takeDown(['facebook'])}
              disabled={busy}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 font-semibold text-slate-700 disabled:opacity-50"
            >
              I deleted it on Facebook
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
