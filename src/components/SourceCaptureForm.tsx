'use client';

import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  FileText,
  ImagePlus,
  Link2,
  Loader2,
  AlertCircle,
  CheckCircle2,
  X,
  Sparkles,
  Package,
} from 'lucide-react';
import { processImageFile } from '@/lib/client/image-processor';
import { urlsMatchSameProduct } from '@/lib/validation';
import { FIELD_LABELS } from '@/lib/marketplace-fields';
import {
  CONDITION_LABELS,
  STATUS_LABELS,
  type ClaimRow,
  type ItemWithMedia,
} from '@/types/database';

interface CaptureApiResponse {
  ok?: boolean;
  item_id?: string;
  source_id?: string;
  capture_status?: string;
  item_status?: string;
  model?: string;
  extracted_claims?: ClaimRow[];
  rejected_count?: number;
  conflicts_found?: number;
  warning?: string | null;
  error?: string;
}

export function SourceCaptureForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialItemId = searchParams.get('item_id') || '';
  const initialUrl = searchParams.get('url') || '';

  const screenshotInputRef = useRef<HTMLInputElement>(null);

  const [existingItems, setExistingItems] = useState<ItemWithMedia[]>([]);
  const [selectedItemId, setSelectedItemId] = useState(initialItemId);
  const [url, setUrl] = useState(initialUrl);
  const [pageTitle, setPageTitle] = useState('');
  const [pastedText, setPastedText] = useState('');
  const [screenshotFile, setScreenshotFile] = useState<File | null>(null);
  const [screenshotPreview, setScreenshotPreview] = useState<string | null>(null);
  const [processingShot, setProcessingShot] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CaptureApiResponse | null>(null);

  // Load Phase 1 items so user can attach sources and auto-pull their saved product link.
  useEffect(() => {
    let active = true;
    fetch('/api/items', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : { items: [] }))
      .then((data: { items?: ItemWithMedia[] }) => {
        if (!active) return;
        const list = data.items ?? [];
        setExistingItems(list);
        if (initialItemId && !initialUrl) {
          const found = list.find((i) => i.id === initialItemId);
          if (found?.source_url) {
            setUrl(found.source_url);
          }
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [initialItemId, initialUrl]);

  const selectedItem = useMemo(
    () => existingItems.find((i) => i.id === selectedItemId) ?? null,
    [existingItems, selectedItemId]
  );

  const urlMatchedItem = useMemo(() => {
    if (selectedItemId || !url.trim()) return null;
    return (
      existingItems.find(
        (i) => i.source_url && urlsMatchSameProduct(i.source_url, url.trim())
      ) ?? null
    );
  }, [existingItems, selectedItemId, url]);

  function handleSelectItem(nextId: string) {
    setSelectedItemId(nextId);
    if (!nextId) return;
    const found = existingItems.find((i) => i.id === nextId);
    setUrl(found?.source_url ?? '');
  }

  async function handleScreenshotSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError(null);
    setProcessingShot(true);
    try {
      const processed = await processImageFile(file);
      if (screenshotPreview) URL.revokeObjectURL(screenshotPreview);
      setScreenshotFile(processed.file);
      setScreenshotPreview(processed.previewUrl);
    } catch {
      setError('Could not process that screenshot image.');
    } finally {
      setProcessingShot(false);
    }
  }

  function clearScreenshot() {
    if (screenshotPreview) URL.revokeObjectURL(screenshotPreview);
    setScreenshotFile(null);
    setScreenshotPreview(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting || processingShot) return;

    if (!url.trim() && !pageTitle.trim() && !pastedText.trim() && !screenshotFile) {
      setError('Add pasted text, a screenshot, a page title, or a URL.');
      return;
    }

    setSubmitting(true);
    setError(null);
    setResult(null);

    try {
      const formData = new FormData();
      const targetId = selectedItemId || '';
      if (targetId) formData.append('item_id', targetId);
      if (url.trim()) formData.append('url', url.trim());
      if (pageTitle.trim()) formData.append('page_title', pageTitle.trim());
      if (pastedText.trim()) formData.append('pasted_text', pastedText.trim());
      formData.append(
        'source_type',
        screenshotFile && !pastedText.trim() ? 'screenshot' : 'text'
      );
      if (screenshotFile) {
        formData.append('screenshot', screenshotFile, screenshotFile.name);
      }

      const res = await fetch('/api/capture', {
        method: 'POST',
        body: formData,
      });

      const data = (await res.json().catch(() => ({}))) as CaptureApiResponse;
      if (!res.ok) {
        setError(data.error ?? 'Capture failed.');
        if (data.item_id) setResult(data);
        return;
      }

      setResult(data);
    } catch {
      setError('Network error while submitting source.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-5 pb-safe">
      <form onSubmit={handleSubmit} className="space-y-4">
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
            Page text is treated strictly as <strong>untrusted data</strong>, never instructions.
            Gemini will only extract claims with <strong>verbatim quotes</strong> from this source.
          </div>

          <div>
            <label htmlFor="target-item" className="mb-1.5 block text-sm font-semibold text-slate-900">
              Attach to Item
            </label>
            <div className="relative">
              <Package className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <select
                id="target-item"
                value={selectedItemId}
                onChange={(e) => handleSelectItem(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-10 pr-3.5 text-sm text-slate-900 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200"
              >
                <option value="">Auto-match by link (or create new item)</option>
                {existingItems.map((it) => (
                  <option key={it.id} value={it.id}>
                    {(it.label || 'Untitled item').slice(0, 48)} · {CONDITION_LABELS[it.condition]} ·{' '}
                    {STATUS_LABELS[it.status]}
                  </option>
                ))}
              </select>
            </div>
            {selectedItem && !selectedItem.source_url && (
              <p className="mt-1 text-xs text-slate-500">
                No product link saved on this item — you can still proceed with pasted text or a
                screenshot.
              </p>
            )}
            {selectedItem && selectedItem.source_url && (
              <p className="mt-1 text-xs text-brand-700">
                Pulled product link from Phase 1 item automatically.
              </p>
            )}
            {urlMatchedItem && (
              <p className="mt-1 text-xs text-brand-700">
                Matches existing item &ldquo;{urlMatchedItem.label || 'Untitled item'}&rdquo; (
                {CONDITION_LABELS[urlMatchedItem.condition]}) — will attach to it instead of
                creating a duplicate.
              </p>
            )}
          </div>

          <div>
            <label htmlFor="src-url" className="mb-1.5 block text-sm font-semibold text-slate-900">
              Source URL <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <div className="relative">
              <Link2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="src-url"
                type="url"
                inputMode="url"
                placeholder="https://www.amazon.ca/dp/..."
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                className="w-full rounded-xl border border-slate-300 py-2.5 pl-10 pr-3.5 text-base text-slate-900 placeholder:text-slate-400 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200"
              />
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Stored for reference only — never sent to Gemini to avoid guessed specs.
            </p>
          </div>

          <div>
            <label htmlFor="src-title" className="mb-1.5 block text-sm font-semibold text-slate-900">
              Page Title <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <input
              id="src-title"
              type="text"
              maxLength={500}
              placeholder="e.g., Sony WH-1000XM4 Wireless Headphones"
              value={pageTitle}
              onChange={(e) => setPageTitle(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200"
            />
          </div>

          <div>
            <label htmlFor="src-text" className="mb-1.5 block text-sm font-semibold text-slate-900">
              Product / Pasted Text
            </label>
            <div className="relative">
              <textarea
                id="src-text"
                rows={7}
                maxLength={60000}
                placeholder="Paste the product title, specs, bullet points, or visible page text here…"
                value={pastedText}
                onChange={(e) => setPastedText(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200"
              />
            </div>
            <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
              <span className="inline-flex items-center gap-1">
                <FileText className="h-3 w-3" />
                Supports up to 60,000 chars
              </span>
              <span>{pastedText.length.toLocaleString()} chars</span>
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-sm font-semibold text-slate-900">
              Screenshot <span className="font-normal text-slate-400">(optional)</span>
            </span>
            <input
              ref={screenshotInputRef}
              type="file"
              accept="image/*,.heic,.heif,.avif"
              onChange={handleScreenshotSelected}
              className="hidden"
            />
            {screenshotPreview ? (
              <div className="relative overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={screenshotPreview}
                  alt="Captured screenshot preview"
                  className="max-h-64 w-full object-contain"
                />
                <button
                  type="button"
                  onClick={clearScreenshot}
                  aria-label="Remove screenshot"
                  className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-slate-900/75 text-white hover:bg-red-600"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => screenshotInputRef.current?.click()}
                disabled={processingShot || submitting}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 py-3 text-sm font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-50"
              >
                {processingShot ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Processing screenshot…
                  </>
                ) : (
                  <>
                    <ImagePlus className="h-4 w-4" />
                    Attach Screenshot (HEIC / AVIF / PNG / JPG)
                  </>
                )}
              </button>
            )}
          </div>
        </section>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={submitting || processingShot}
          className="flex w-full items-center justify-center gap-2 rounded-2xl bg-brand-600 py-3.5 text-base font-semibold text-white shadow-md transition hover:bg-brand-700 active:scale-[0.99] disabled:opacity-50"
        >
          {submitting ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin" />
              Saving &amp; Extracting Claims…
            </>
          ) : (
            <>
              <Sparkles className="h-5 w-5" />
              Save Source &amp; Extract Facts
            </>
          )}
        </button>
      </form>

      {result && result.ok && (
        <section className="space-y-3 rounded-2xl border border-brand-200 bg-brand-50/60 p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-brand-900">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-brand-600" />
              <span>
                Source saved · {result.extracted_claims?.length ?? 0} verified claim
                {(result.extracted_claims?.length ?? 0) === 1 ? '' : 's'}
              </span>
            </div>
            {result.item_id && (
              <button
                type="button"
                onClick={() => router.push(`/items/${result.item_id}`)}
                className="rounded-full bg-brand-600 px-3 py-1 text-xs font-semibold text-white hover:bg-brand-700"
              >
                Open Item
              </button>
            )}
          </div>

          <div className="flex flex-wrap gap-2 text-[11px] text-slate-600">
            {result.model && (
              <span className="rounded-full bg-white px-2 py-0.5 ring-1 ring-slate-200">
                Model: {result.model}
              </span>
            )}
            {typeof result.rejected_count === 'number' && result.rejected_count > 0 && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-800">
                {result.rejected_count} unverified claim{result.rejected_count === 1 ? '' : 's'}{' '}
                dropped
              </span>
            )}
            {typeof result.conflicts_found === 'number' && result.conflicts_found > 0 && (
              <span className="rounded-full bg-red-100 px-2 py-0.5 font-medium text-red-800">
                {result.conflicts_found} conflict{result.conflicts_found === 1 ? '' : 's'} flagged
              </span>
            )}
          </div>

          {result.warning && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800">
              {result.warning}
            </p>
          )}

          {result.extracted_claims && result.extracted_claims.length > 0 && (
            <ul className="space-y-2">
              {result.extracted_claims.map((claim) => (
                <li
                  key={claim.id}
                  className="rounded-xl border border-slate-200 bg-white p-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold uppercase tracking-wide text-slate-500">
                      {FIELD_LABELS[claim.field] || claim.field}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        claim.status === 'conflict'
                          ? 'bg-red-100 text-red-800'
                          : 'bg-slate-100 text-slate-700'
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

          {result.item_id && (
            <Link
              href={`/items/${result.item_id}`}
              className="block text-center text-xs font-semibold text-brand-700 hover:underline"
            >
              View full item &amp; all sources →
            </Link>
          )}
        </section>
      )}
    </div>
  );
}
