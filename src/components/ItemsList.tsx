'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Camera, Link2, Loader2, AlertCircle, RefreshCw, ImageOff } from 'lucide-react';
import {
  CONDITION_LABELS,
  STATUS_LABELS,
  type ItemStatus,
  type ItemWithMedia,
} from '@/types/database';

const STATUS_BADGE_CLASS: Record<ItemStatus, string> = {
  captured: 'bg-slate-100 text-slate-700',
  enriched: 'bg-blue-50 text-blue-700',
  needs_review: 'bg-amber-50 text-amber-800',
  ready: 'bg-brand-50 text-brand-700',
  listed: 'bg-indigo-50 text-indigo-700',
  sold: 'bg-emerald-100 text-emerald-800',
};

export function ItemsList() {
  const [items, setItems] = useState<ItemWithMedia[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function loadItems() {
    setLoading(true);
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

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white py-14 text-sm text-slate-500">
        <Loader2 className="mb-2 h-5 w-5 animate-spin text-brand-600" />
        Loading captured items…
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

  if (items.length === 0) {
    return (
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
    );
  }

  return (
    <div className="space-y-3">
      {items.map((item) => {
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
                {item.pendingUrlJob && (
                  <>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1 text-brand-700">
                      <Link2 className="h-3 w-3" />
                      Link ({item.pendingUrlJob.capture_status})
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
  );
}
