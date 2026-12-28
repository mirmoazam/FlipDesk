'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Download,
  ImageOff,
  Link2,
  Loader2,
  RefreshCw,
  Search,
} from 'lucide-react';
import { SalesSyncPanel } from '@/components/SalesSyncPanel';
import {
  CONDITION_LABELS,
  STATUS_LABELS,
  type ItemStatus,
  type ItemWithMedia,
} from '@/types/database';

const STATUS_ORDER: ItemStatus[] = [
  'captured',
  'enriched',
  'needs_review',
  'ready',
  'listed',
  'sold',
];

const STATUS_BADGE_CLASS: Record<ItemStatus, string> = {
  captured: 'bg-slate-100 text-slate-700',
  enriched: 'bg-blue-50 text-blue-700',
  needs_review: 'bg-amber-100 text-amber-800',
  ready: 'bg-brand-50 text-brand-700',
  listed: 'bg-indigo-50 text-indigo-700',
  sold: 'bg-emerald-100 text-emerald-800',
};

const STATUS_CARD_ACTIVE_CLASS: Record<ItemStatus, string> = {
  captured: 'border-slate-500 ring-1 ring-slate-500 bg-slate-50',
  enriched: 'border-blue-500 ring-1 ring-blue-500 bg-blue-50/50',
  needs_review: 'border-amber-500 ring-1 ring-amber-500 bg-amber-50/60',
  ready: 'border-brand-600 ring-1 ring-brand-600 bg-brand-50/60',
  listed: 'border-indigo-500 ring-1 ring-indigo-500 bg-indigo-50/50',
  sold: 'border-emerald-600 ring-1 ring-emerald-600 bg-emerald-50/60',
};

export function ItemsList() {
  const [items, setItems] = useState<ItemWithMedia[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<ItemStatus | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  async function loadItems(quiet = false) {
    if (!quiet) setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/items', { cache: 'no-store' });
      const data = (await res.json().catch(() => ({}))) as {
        items?: ItemWithMedia[];
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? 'Failed to load items.');
        return;
      }
      setItems(data.items ?? []);
    } catch {
      setError('Network error while loading items.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadItems();
  }, []);

  const statusCounts = useMemo(() => {
    const counts: Record<ItemStatus, number> = {
      captured: 0,
      enriched: 0,
      needs_review: 0,
      ready: 0,
      listed: 0,
      sold: 0,
    };
    for (const item of items) {
      counts[item.status] += 1;
    }
    return counts;
  }, [items]);

  const totalSoldCad = useMemo(() => {
    return items.reduce((sum, item) => {
      if (item.status === 'sold' && typeof item.sold_price_cad === 'number') {
        return sum + item.sold_price_cad;
      }
      return sum;
    }, 0);
  }, [items]);

  const totalEstimateCad = useMemo(() => {
    return items.reduce((sum, item) => {
      if (item.status !== 'sold' && typeof item.estimated_price_cad === 'number') {
        return sum + item.estimated_price_cad;
      }
      return sum;
    }, 0);
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (!q) return true;
      return [
        item.label ?? '',
        item.notes ?? '',
        item.missing_items ?? '',
        CONDITION_LABELS[item.condition],
        item.source_url ?? '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [items, statusFilter, searchQuery]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white py-14 text-sm text-slate-500">
        <Loader2 className="mb-2 h-5 w-5 animate-spin text-brand-600" />
        Loading dashboard…
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
        <div className="flex items-start gap-2">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="space-y-2">
            <p>{error}</p>
            <button
              type="button"
              onClick={() => void loadItems()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-red-700 shadow-sm ring-1 ring-red-200 hover:bg-red-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <SalesSyncPanel onSynced={() => void loadItems(true)} />

      {/* Status Dashboard KPIs */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-xs text-slate-600">
            <span>
              <strong className="text-sm text-slate-900">{items.length}</strong> total items
            </span>
            <span>
              Sold: <strong className="text-emerald-700">${totalSoldCad.toFixed(2)} CAD</strong>
            </span>
            {totalEstimateCad > 0 && (
              <span>
                Est. pipeline:{' '}
                <strong className="text-amber-700">${totalEstimateCad.toFixed(2)} CAD</strong>{' '}
                <span className="text-[10px] text-slate-400">(est.)</span>
              </span>
            )}
          </div>
          <a
            href="/api/export/csv"
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </a>
        </div>

        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {STATUS_ORDER.map((status) => {
            const active = statusFilter === status;
            return (
              <button
                key={status}
                type="button"
                onClick={() => setStatusFilter(active ? 'all' : status)}
                className={`rounded-xl border p-2 text-left transition ${
                  active
                    ? STATUS_CARD_ACTIVE_CLASS[status]
                    : 'border-slate-200 bg-slate-50/70 hover:bg-slate-100'
                }`}
              >
                <div className="text-base font-bold text-slate-900">{statusCounts[status]}</div>
                <div className="truncate text-[10px] font-medium text-slate-600">
                  {STATUS_LABELS[status]}
                </div>
              </button>
            );
          })}
        </div>

        {/* Search & active filter indicator */}
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              placeholder="Search items, notes, missing parts, ASIN…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-600 focus:bg-white focus:outline-none"
            />
          </div>
          {statusFilter !== 'all' && (
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className="shrink-0 rounded-full bg-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-300"
            >
              Clear
            </button>
          )}
        </div>
      </section>

      {/* Items List */}
      {items.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-brand-50 text-brand-600">
            <Camera className="h-6 w-6" />
          </div>
          <h2 className="text-base font-semibold text-slate-900">No items captured yet</h2>
          <p className="mt-1 max-w-xs text-sm text-slate-500">
            Take or pick iPhone photos, record condition and missing items, and optionally save a
            product link.
          </p>
          <Link
            href="/capture"
            className="mt-5 inline-flex items-center gap-2 rounded-full bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-brand-700"
          >
            <Camera className="h-4 w-4" />
            Capture First Item
          </Link>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center text-sm text-slate-500">
          No items match your current filter.
        </div>
      ) : (
        <div className="space-y-3">
          {filteredItems.map((item) => {
            const cover = item.photos[0];
            const title = item.label || 'Untitled item';
            const created = new Date(item.created_at).toLocaleDateString('en-CA', {
              month: 'short',
              day: 'numeric',
            });

            return (
              <Link
                key={item.id}
                href={`/items/${item.id}`}
                className="flex gap-3.5 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm transition active:scale-[0.99] hover:border-slate-300"
              >
                <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-slate-100">
                  {cover ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={cover.signedUrl}
                      alt={title}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-slate-400">
                      <ImageOff className="h-5 w-5" />
                    </div>
                  )}
                  {item.photos.length > 1 && (
                    <span className="absolute bottom-1 right-1 rounded bg-slate-900/75 px-1.5 py-0.5 text-[10px] font-medium text-white">
                      +{item.photos.length - 1}
                    </span>
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="truncate text-sm font-semibold text-slate-900">{title}</h3>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${STATUS_BADGE_CLASS[item.status]}`}
                    >
                      {STATUS_LABELS[item.status]}
                    </span>
                  </div>

                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                    <span className="font-medium text-slate-700">
                      {CONDITION_LABELS[item.condition]}
                    </span>
                    <span>·</span>
                    <span>{created}</span>
                    {item.status === 'sold' && item.sold_price_cad !== null && (
                      <>
                        <span>·</span>
                        <span className="font-semibold text-emerald-700">
                          Sold ${item.sold_price_cad.toFixed(2)} CAD
                        </span>
                      </>
                    )}
                    {item.status !== 'sold' && item.estimated_price_cad !== null && (
                      <>
                        <span>·</span>
                        <span className="font-medium text-amber-700">
                          Est. ${item.estimated_price_cad.toFixed(2)} CAD
                        </span>
                      </>
                    )}
                    {item.pendingUrlJob && item.pendingUrlJob.capture_status === 'pending' && (
                      <>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1 text-brand-700">
                          <Link2 className="h-3 w-3" />
                          Queued
                        </span>
                      </>
                    )}
                  </div>

                  {item.notes && (
                    <p className="mt-1.5 line-clamp-1 text-xs text-slate-500">{item.notes}</p>
                  )}
                  {item.missing_items && (
                    <p className="mt-0.5 line-clamp-1 text-xs text-amber-700">
                      Missing: {item.missing_items}
                    </p>
                  )}
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
