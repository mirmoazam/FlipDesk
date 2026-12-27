'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  Loader2,
  AlertCircle,
  ExternalLink,
  Trash2,
  ImageOff,
} from 'lucide-react';
import {
  CONDITION_LABELS,
  STATUS_LABELS,
  type ItemRow,
  type PhotoView,
  type SourceRow,
} from '@/types/database';
import { formatBytes } from '@/lib/client/image-processor';

interface ItemDetailPayload {
  item: ItemRow;
  photos: PhotoView[];
  urlSources: SourceRow[];
}

export function ItemDetailView({ id }: { id: string }) {
  const router = useRouter();
  const [data, setData] = useState<ItemDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let active = true;
    async function fetchDetail() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/items/${encodeURIComponent(id)}`, { cache: 'no-store' });
        const json = (await res.json().catch(() => ({}))) as Partial<ItemDetailPayload> & {
          error?: string;
        };
        if (!active) return;
        if (!res.ok || !json.item) {
          setError(json.error ?? 'Item not found.');
          return;
        }
        setData({
          item: json.item,
          photos: json.photos ?? [],
          urlSources: json.urlSources ?? [],
        });
      } catch {
        if (active) setError('Network error while loading item.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void fetchDetail();
    return () => {
      active = false;
    };
  }, [id]);

  async function handleDelete() {
    if (deleting) return;
    const confirmed = window.confirm('Delete this item and its private photos permanently?');
    if (!confirmed) return;

    setDeleting(true);
    try {
      const res = await fetch(`/api/items/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        setError(json.error ?? 'Failed to delete item.');
        setDeleting(false);
        return;
      }
      router.push('/');
      router.refresh();
    } catch {
      setError('Network error while deleting.');
      setDeleting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white py-16 text-sm text-slate-500">
        <Loader2 className="mb-2 h-5 w-5 animate-spin text-brand-600" />
        Loading item…
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="space-y-4">
        <Link
          href="/"
          className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"
        >
          <ChevronLeft className="h-4 w-4" />
          Back to items
        </Link>
        <div className="flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error ?? 'Item not found.'}</span>
        </div>
      </div>
    );
  }

  const { item, photos, urlSources } = data;
  const title = item.label || 'Untitled item';

  return (
    <div className="space-y-5 pb-safe">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <Link
            href="/"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
            aria-label="Back to items"
          >
            <ChevronLeft className="h-4 w-4" />
          </Link>
          <div className="min-w-0">
            <h1 className="truncate text-lg font-bold tracking-tight text-slate-900">{title}</h1>
            <p className="text-xs text-slate-500">
              {STATUS_LABELS[item.status]} · {CONDITION_LABELS[item.condition]} · {item.currency}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleDelete}
          disabled={deleting}
          aria-label="Delete item"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-red-200 bg-white text-red-600 transition hover:bg-red-50 disabled:opacity-50"
        >
          {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
        </button>
      </div>

      {/* Private Photos Grid */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">
          Private Photos ({photos.length})
        </h2>
        {photos.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl bg-slate-50 py-10 text-xs text-slate-400">
            <ImageOff className="mb-1.5 h-5 w-5" />
            No photos uploaded
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {photos.map((photo, idx) => (
              <a
                key={photo.id}
                href={photo.signedUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="group overflow-hidden rounded-xl border border-slate-200 bg-slate-50"
              >
                <div className="relative aspect-square bg-slate-100">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photo.signedUrl}
                    alt={`${title} photo ${idx + 1}`}
                    className="h-full w-full object-cover transition group-hover:scale-[1.02]"
                  />
                </div>
                <div className="flex items-center justify-between px-2 py-1 text-[10px] text-slate-500">
                  <span>Photo {idx + 1}</span>
                  {typeof photo.metadata.sizeBytes === 'number' && (
                    <span>{formatBytes(photo.metadata.sizeBytes)}</span>
                  )}
                </div>
              </a>
            ))}
          </div>
        )}
        <p className="mt-2.5 text-[11px] text-slate-400">
          Served via short-lived signed URLs from private Supabase storage.
        </p>
      </section>

      {/* Inspection Details */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-900">Inspection Details</h2>
        <dl className="space-y-2.5 text-sm">
          <div>
            <dt className="text-xs font-medium text-slate-500">Condition</dt>
            <dd className="text-slate-900">{CONDITION_LABELS[item.condition]}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-slate-500">Notes</dt>
            <dd className="whitespace-pre-wrap text-slate-800">
              {item.notes || <span className="text-slate-400">None recorded</span>}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-slate-500">Missing Items</dt>
            <dd className={item.missing_items ? 'text-amber-800' : 'text-slate-400'}>
              {item.missing_items || 'None noted'}
            </dd>
          </div>
        </dl>
      </section>

      {/* Linked Sources */}
      {urlSources.length > 0 && (
        <section className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-900">Linked Product URLs</h2>
          {urlSources.map((src) => (
            <div
              key={src.id}
              className="flex items-start justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs"
            >
              <div className="min-w-0 flex-1">
                {src.url && (
                  <a
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex max-w-full items-center gap-1 break-all font-medium text-brand-700 hover:underline"
                  >
                    <span className="truncate">{src.url}</span>
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                )}
                <p className="mt-1 text-slate-500">
                  Capture status: <span className="font-semibold">{src.capture_status}</span>
                  {src.last_error ? ` — ${src.last_error}` : ''}
                </p>
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
