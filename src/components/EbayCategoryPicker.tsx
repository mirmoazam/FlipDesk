'use client';

import { useEffect, useState } from 'react';
import { Loader2, Search } from 'lucide-react';

export interface EbayStatus {
  env: 'sandbox' | 'production';
  marketplaceId: string;
  hasOAuthConfig: boolean;
  hasUserToken: boolean;
  hasPolicies: boolean;
  readyToPush: boolean;
}

export function useEbayStatus(): EbayStatus | null {
  const [status, setStatus] = useState<EbayStatus | null>(null);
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
  return status;
}

interface EbayCategoryOption {
  categoryId: string;
  categoryName: string;
  path: string;
}

interface EbayCategoryPickerProps {
  initialQuery: string;
  value: string;
  onChange: (categoryId: string) => void;
  onError: (msg: string) => void;
}

/** Live eBay Taxonomy lookup plus a manual category ID field. */
export function EbayCategoryPicker({
  initialQuery,
  value,
  onChange,
  onError,
}: EbayCategoryPickerProps) {
  const [query, setQuery] = useState(initialQuery.slice(0, 40));
  const [categories, setCategories] = useState<EbayCategoryOption[]>([]);
  const [searching, setSearching] = useState(false);

  async function searchCategories() {
    if (query.trim().length < 2) return;
    setSearching(true);
    try {
      const res = await fetch(`/api/ebay/categories?q=${encodeURIComponent(query.trim())}`);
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
      setSearching(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex gap-1.5">
        <input
          type="text"
          placeholder="Search eBay category…"
          aria-label="Search eBay category"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-brand-600 focus:outline-none"
        />
        <button
          type="button"
          onClick={() => void searchCategories()}
          disabled={searching}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
        >
          {searching ? <Loader2 className="h-3 w-3 animate-spin" /> : <Search className="h-3 w-3" />}
          Find
        </button>
      </div>

      {categories.length > 0 && (
        <select
          aria-label="Suggested eBay categories"
          value={value}
          onChange={(e) => onChange(e.target.value)}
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
        inputMode="numeric"
        placeholder="eBay Category ID (e.g., 168061)"
        aria-label="eBay category ID"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-brand-600 focus:outline-none"
      />
    </div>
  );
}
