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
  Sparkles,
  CheckCircle2,
  CircleDashed,
} from 'lucide-react';
import {
  CONDITION_LABELS,
  STATUS_LABELS,
  type ClaimRow,
  type ItemRow,
  type PhotoView,
  type SourceRow,
} from '@/types/database';
import { formatBytes } from '@/lib/client/image-processor';
import {
  FIELD_LABELS,
  evaluateMarketplaceReadiness,
} from '@/lib/marketplace-fields';

interface ItemDetailPayload {
  item: ItemRow;
  photos: PhotoView[];
  urlSources: SourceRow[];
  captureSources: SourceRow[];
  screenshotUrls: Record<string, string>;
  claims: ClaimRow[];
}

export function ItemDetailView({ id }: { id: string }) {
  const router = useRouter();
  const [data, setData] = useState<ItemDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [queuingSourceId, setQueuingSourceId] = useState<string | null>(null);

  async function refreshDetail() {
    const res = await fetch(`/api/items/${encodeURIComponent(id)}`, { cache: 'no-store' });
    const json = (await res.json().catch(() => ({}))) as Partial<ItemDetailPayload>;
    if (res.ok && json.item) {
      setData({
        item: json.item,
        photos: json.photos ?? [],
        urlSources: json.urlSources ?? [],
        captureSources: json.captureSources ?? [],
        screenshotUrls: json.screenshotUrls ?? {},
        claims: json.claims ?? [],
      });
    }
  }

  async function handleQueueUrl(sourceId: string) {
    setQueuingSourceId(sourceId);
    setError(null);
    try {
      const res = await fetch(`/api/items/${encodeURIComponent(id)}/queue-url`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source_id: sourceId }),
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        setError(json.error ?? 'Failed to queue URL.');
        return;
      }
      await refreshDetail();
    } catch {
      setError('Network error while queuing URL.');
    } finally {
      setQueuingSourceId(null);
    }
  }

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
          captureSources: json.captureSources ?? [],
          screenshotUrls: json.screenshotUrls ?? {},
          claims: json.claims ?? [],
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

  const { item, photos, urlSources, captureSources, screenshotUrls, claims } = data;
  const title = item.label || 'Untitled item';
  const readiness = evaluateMarketplaceReadiness(item, claims, photos.length);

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
                {src.capture_status !== 'pending' && src.capture_status !== 'processing' && (
                  <button
                    type="button"
                    onClick={() => void handleQueueUrl(src.id)}
                    disabled={queuingSourceId === src.id}
                    className="mt-2 inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                  >
                    {queuingSourceId === src.id ? 'Queuing…' : 'Queue for Local Worker'}
                  </button>
                )}
                {src.capture_status === 'failed' && (
                  <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-amber-900">
                    <p className="font-medium">
                      Automatic capture was blocked or failed. Please take a screenshot of the
                      product page and upload it instead.
                    </p>
                    <Link
                      href={`/capture/source?item_id=${encodeURIComponent(item.id)}${
                        src.url ? `&url=${encodeURIComponent(src.url)}` : ''
                      }`}
                      className="mt-2 inline-flex items-center gap-1 rounded-full bg-amber-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
                    >
                      Upload Screenshot
                    </Link>
                  </div>
                )}
              </div>
            </div>
          ))}
        </section>
      )}

      {/* eBay Canada & Facebook Marketplace Prep Checklist */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              eBay &amp; Marketplace Prep
            </h2>
            <p className="text-[11px] text-slate-500">
              Checks what’s already captured vs still missing (your inspection always overrides
              condition &amp; accessories).
            </p>
          </div>
          {readiness.conflictCount > 0 && (
            <span className="shrink-0 rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-semibold text-red-800">
              {readiness.conflictCount} conflict{readiness.conflictCount === 1 ? '' : 's'}
            </span>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          {[readiness.ebay, readiness.facebook].map((platform) => (
            <div
              key={platform.platform}
              className="rounded-xl border border-slate-200 bg-slate-50 p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-slate-900">{platform.title}</h3>
                  <p className="text-[11px] text-slate-500">
                    Condition: <span className="font-medium text-slate-700">{platform.conditionLabel}</span>
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    platform.coreReady === platform.coreTotal
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {platform.coreReady}/{platform.coreTotal} core
                </span>
              </div>

              <ul className="mt-2.5 space-y-1 text-[11px]">
                {platform.checks.map((chk) => (
                  <li key={chk.id} className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 ${
                        chk.satisfied ? 'text-slate-800' : 'text-slate-500'
                      }`}
                    >
                      {chk.satisfied ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                      ) : (
                        <CircleDashed
                          className={`h-3.5 w-3.5 shrink-0 ${
                            chk.importance === 'core' ? 'text-amber-500' : 'text-slate-300'
                          }`}
                        />
                      )}
                      <span>{chk.label}</span>
                    </span>
                    {!chk.satisfied && (
                      <span
                        className={`text-[10px] font-medium ${
                          chk.importance === 'core' ? 'text-amber-700' : 'text-slate-400'
                        }`}
                      >
                        {chk.importance === 'core' ? 'needed' : 'optional'}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      {/* Phase 2: Extracted Claims & Captured Sources */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">
            Extracted Claims ({claims.length})
          </h2>
          <Link
            href={`/capture/source?item_id=${encodeURIComponent(item.id)}${
              item.source_url ? `&url=${encodeURIComponent(item.source_url)}` : ''
            }`}
            className="inline-flex items-center gap-1 rounded-full bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Add Source
          </Link>
        </div>

        {claims.length === 0 ? (
          <p className="rounded-xl bg-slate-50 px-3 py-4 text-center text-xs text-slate-500">
            No claims extracted yet. Paste product text, share from Safari, or upload a screenshot
            to extract quote-verified specs.
          </p>
        ) : (
          <ul className="space-y-2">
            {claims.map((claim) => (
              <li
                key={claim.id}
                className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold uppercase tracking-wide text-slate-500">
                    {FIELD_LABELS[claim.field] || claim.field}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      claim.status === 'conflict'
                        ? 'bg-red-100 text-red-800'
                        : claim.status === 'approved'
                          ? 'bg-emerald-100 text-emerald-800'
                          : claim.status === 'rejected'
                            ? 'bg-slate-200 text-slate-500'
                            : 'bg-amber-50 text-amber-800'
                    }`}
                  >
                    {claim.status}
                  </span>
                </div>
                <p className="mt-1 text-sm font-medium text-slate-900">{claim.value}</p>
                <blockquote className="mt-1.5 border-l-2 border-brand-400 pl-2 text-[11px] italic text-slate-600">
                  “{claim.evidence_quote}”
                </blockquote>
              </li>
            ))}
          </ul>
        )}

        {captureSources.length > 0 && (
          <div className="space-y-2 border-t border-slate-100 pt-3">
            <h3 className="text-xs font-semibold text-slate-600">
              Captured Sources ({captureSources.length})
            </h3>
            {captureSources.map((src) => (
              <div
                key={src.id}
                className="rounded-xl border border-slate-200 bg-white p-2.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-800">
                    {src.page_title || src.type}
                  </span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                    {src.type} · {src.capture_status}
                  </span>
                </div>
                {src.url && (
                  <a
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 inline-flex max-w-full items-center gap-1 truncate text-[11px] text-brand-700 hover:underline"
                  >
                    {src.url}
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                )}
                {src.last_error && (
                  <p className="mt-1 text-[11px] text-red-600">{src.last_error}</p>
                )}
                {screenshotUrls[src.id] && (
                  <a
                    href={screenshotUrls[src.id]}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2 block overflow-hidden rounded-lg border border-slate-200"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={screenshotUrls[src.id]}
                      alt="Captured screenshot"
                      className="max-h-40 w-full object-contain bg-slate-50"
                    />
                  </a>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
