'use client';

import { useEffect, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import type { ListingRow } from '@/types/database';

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

export interface EbayCategoryChoice {
  id: string;
  /** True when the user chose it with Change, so FlipDesk must not replace it. */
  picked: boolean;
}

/** Keeps the category of a live listing or one the user chose; otherwise it is worked out again. */
export function initialEbayCategory(listing: ListingRow | undefined): EbayCategoryChoice {
  const picked = listing?.item_specifics._ebay_category_picked === '1';
  const keep = picked || listing?.status === 'posted';
  return { id: (keep && listing?.item_specifics._ebay_category_id) || '', picked };
}

interface EbayCategoryPickerProps {
  itemId: string;
  title: string;
  value: string;
  /** Category used last time, in case eBay suggests nothing now. */
  savedId: string;
  onChange: (choice: EbayCategoryChoice) => void;
}

/** Picks eBay's best category for the title by itself; the user only steps in to change it. */
export function EbayCategoryPicker({
  itemId,
  title,
  value,
  savedId,
  onChange,
}: EbayCategoryPickerProps) {
  const [query, setQuery] = useState(title);
  const [categories, setCategories] = useState<EbayCategoryOption[]>([]);
  const [searching, setSearching] = useState(true);
  const [changing, setChanging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [condition, setCondition] = useState<{
    categoryName: string | null;
    label: string | null;
    exact: boolean;
    error: string | null;
  } | null>(null);

  async function search(text: string): Promise<EbayCategoryOption[]> {
    setSearching(true);
    setError(null);
    try {
      const res = await fetch(`/api/ebay/categories?q=${encodeURIComponent(text.trim())}`);
      const json = (await res.json().catch(() => ({}))) as {
        categories?: EbayCategoryOption[];
        error?: string;
      };
      if (!res.ok) throw new Error(json.error ?? 'Category lookup failed.');
      const found = json.categories ?? [];
      setCategories(found);
      if (found.length === 0) setError('eBay has no match. Try simpler words, like "dog fence".');
      return found;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Category lookup failed.');
      return [];
    } finally {
      setSearching(false);
    }
  }

  // Once per listing. When a category is already set, the lookup only finds its name.
  useEffect(() => {
    let active = true;
    void search(title).then((found) => {
      if (!active || value) return;
      const best = found[0]?.categoryId ?? savedId;
      if (best) onChange({ id: best, picked: false });
      else setChanging(true);
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setCondition(null);
    if (!value) return;
    let active = true;
    fetch(`/api/ebay/condition?item_id=${encodeURIComponent(itemId)}&category_id=${encodeURIComponent(value)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => active && setCondition(json))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [itemId, value]);

  const current = categories.find((c) => c.categoryId === value);

  return (
    <div className="space-y-2 rounded-lg border border-slate-200 px-3 py-2 text-xs">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-slate-700">
          <span className="font-semibold text-slate-900">eBay category: </span>
          {value
            ? (current?.path ?? condition?.categoryName ?? 'checking…')
            : searching
              ? 'choosing…'
              : 'not chosen yet'}
        </p>
        <button
          type="button"
          onClick={() => setChanging((c) => !c)}
          className="shrink-0 font-semibold text-brand-700 hover:underline"
        >
          {changing ? 'Done' : 'Change'}
        </button>
      </div>
      {condition?.error && <p className="text-red-700">{condition.error}</p>}
      {condition?.label && !condition.exact && (
        <p className="text-amber-800">
          Buyers will see the condition as “{condition.label}”, the closest this category allows.
          Your real condition goes in the description.
        </p>
      )}
      {error && <p className="text-red-700">{error}</p>}

      {changing && (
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
          onClick={() => void search(query)}
          disabled={searching || query.trim().length < 2}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
        >
          {searching ? <Loader2 className="h-3 w-3 animate-spin" /> : <Search className="h-3 w-3" />}
          Find
        </button>
      </div>
      )}

      {changing && categories.length > 0 && (
        <select
          aria-label="Suggested eBay categories"
          value={current ? value : ''}
          onChange={(e) => e.target.value && onChange({ id: e.target.value, picked: true })}
          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-brand-600 focus:outline-none"
        >
          <option value="">Pick a suggested eBay category…</option>
          {categories.map((cat) => (
            <option key={cat.categoryId} value={cat.categoryId}>
              {cat.path}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
