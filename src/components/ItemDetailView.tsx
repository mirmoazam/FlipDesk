'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  CircleDashed,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Pencil,
  Save,
  Share2,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  CONDITION_LABELS,
  PLATFORM_LABELS,
  STATUS_LABELS,
  type AmazonPhotoRef,
  type ClaimRow,
  type ItemCondition,
  type ItemRow,
  type ListingRow,
  type PhotoView,
  type ProductRow,
  type SourceRow,
  type VideoView,
} from '@/types/database';
import type { ListedDuplicate } from '@/lib/duplicates';
import { ItemMediaSection } from '@/components/ItemMediaSection';
import { DuplicateNotice, QuantityPanel } from '@/components/QuantityPanel';
import {
  EBAY_TITLE_MAX_CHARS,
  FACEBOOK_CONDITION_MAP,
  FIELD_LABELS,
  evaluateMarketplaceReadiness,
} from '@/lib/marketplace-fields';
import {
  EbayPushPanel,
  FacebookAssistantPanel,
} from '@/components/ListingActionsPanel';
import { PublishEverywherePanel } from '@/components/PublishEverywherePanel';
import { TakeDownPanel } from '@/components/TakeDownPanel';

interface ItemDetailPayload {
  item: ItemRow;
  photos: PhotoView[];
  videos: VideoView[];
  /** An already-listed item that is the same product, if any. */
  duplicateOf: ListedDuplicate | null;
  amazonPhotos: AmazonPhotoRef[];
  urlSources: SourceRow[];
  captureSources: SourceRow[];
  screenshotUrls: Record<string, string>;
  claims: ClaimRow[];
  product: ProductRow | null;
  listings: ListingRow[];
}

type ActiveTab = 'review' | 'listings' | 'sources';

const CONDITION_ORDER: ItemCondition[] = [
  'new',
  'open_box',
  'like_new',
  'good',
  'fair',
  'for_parts',
];

function CopyButton({
  text,
  label = 'Copy',
}: {
  text: string;
  label?: string;
}) {
  const [copied, setCopied] = useState(false);

  async function onCopy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <button
      type="button"
      onClick={() => void onCopy()}
      className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-50"
    >
      {copied ? (
        <>
          <Check className="h-3 w-3 text-emerald-600" />
          Copied
        </>
      ) : (
        <>
          <Copy className="h-3 w-3" />
          {label}
        </>
      )}
    </button>
  );
}

export function ItemDetailView({ id }: { id: string }) {
  const router = useRouter();
  const [data, setData] = useState<ItemDetailPayload | null>(null);
  // Remounts the posting panel after a take-down, so it stops showing old "Live" results.
  const [takeDowns, setTakeDowns] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('review');

  // Inspection override draft state
  const [draftLabel, setDraftLabel] = useState('');
  const [draftCondition, setDraftCondition] = useState<ItemCondition>('open_box');
  const [draftNotes, setDraftNotes] = useState('');
  const [draftMissing, setDraftMissing] = useState('');
  const [changingSold, setChangingSold] = useState(false);
  const [draftEstPrice, setDraftEstPrice] = useState('');
  const [draftSoldPrice, setDraftSoldPrice] = useState('');
  const [savingInspection, setSavingInspection] = useState(false);

  // Claim editing state
  const [busyClaimId, setBusyClaimId] = useState<string | null>(null);
  const [bulkApproving, setBulkApproving] = useState(false);
  const [editingClaimId, setEditingClaimId] = useState<string | null>(null);
  const [editingClaimValue, setEditingClaimValue] = useState('');

  // Listings state
  const [generatingListings, setGeneratingListings] = useState(false);
  const [savingListingId, setSavingListingId] = useState<string | null>(null);
  const [listingDrafts, setListingDrafts] = useState<
    Record<string, { title: string; description: string; price: string }>
  >({});

  // Photo export / queue / delete state
  const [sharingPhotos, setSharingPhotos] = useState(false);
  const [queuingSourceId, setQueuingSourceId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2500);
  }

  const syncFormFromPayload = useCallback((payload: ItemDetailPayload) => {
    setDraftLabel(payload.item.label ?? '');
    setDraftCondition(payload.item.condition);
    setDraftNotes(payload.item.notes ?? '');
    setDraftMissing(payload.item.missing_items ?? '');
    setDraftEstPrice(
      payload.item.estimated_price_cad !== null && payload.item.estimated_price_cad !== undefined
        ? String(payload.item.estimated_price_cad)
        : ''
    );
    setDraftSoldPrice(
      payload.item.sold_price_cad !== null && payload.item.sold_price_cad !== undefined
        ? String(payload.item.sold_price_cad)
        : ''
    );

    const drafts: Record<
      string,
      { title: string; description: string; price: string }
    > = {};
    for (const l of payload.listings) {
      drafts[l.id] = {
        title: l.title,
        description: l.description,
        price: l.price_estimate_cad !== null ? String(l.price_estimate_cad) : '',
      };
    }
    setListingDrafts(drafts);
  }, []);

  const fetchDetail = useCallback(async () => {
    const res = await fetch(`/api/items/${encodeURIComponent(id)}`, { cache: 'no-store' });
    const json = (await res.json().catch(() => ({}))) as Partial<ItemDetailPayload> & {
      error?: string;
    };
    if (!res.ok || !json.item) {
      throw new Error(json.error ?? 'Item not found.');
    }
    const normalized: ItemDetailPayload = {
      item: json.item,
      photos: json.photos ?? [],
      videos: json.videos ?? [],
      duplicateOf: json.duplicateOf ?? null,
      amazonPhotos: json.amazonPhotos ?? [],
      urlSources: json.urlSources ?? [],
      captureSources: json.captureSources ?? [],
      screenshotUrls: json.screenshotUrls ?? {},
      claims: json.claims ?? [],
      product: json.product ?? null,
      listings: json.listings ?? [],
    };
    setData(normalized);
    syncFormFromPayload(normalized);
  }, [id, syncFormFromPayload]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    fetchDetail()
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load item.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchDetail]);

  const sourceById = useMemo(() => {
    const map = new Map<string, SourceRow>();
    if (!data) return map;
    for (const s of [...data.captureSources, ...data.urlSources]) {
      map.set(s.id, s);
    }
    return map;
  }, [data]);

  const conflictsByField = useMemo(() => {
    const map = new Map<string, ClaimRow[]>();
    if (!data) return map;
    for (const c of data.claims) {
      if (c.status !== 'conflict') continue;
      const list = map.get(c.field) ?? [];
      list.push(c);
      map.set(c.field, list);
    }
    return map;
  }, [data]);

  async function handleSaveInspection() {
    if (!data) return;
    setSavingInspection(true);
    setError(null);
    try {
      const estNum = draftEstPrice.trim() ? Number.parseFloat(draftEstPrice.trim()) : null;
      const soldNum = draftSoldPrice.trim() ? Number.parseFloat(draftSoldPrice.trim()) : null;
      if (draftEstPrice.trim() && (estNum === null || !Number.isFinite(estNum) || estNum < 0)) {
        setError('Estimated price (CAD) must be a valid non-negative number.');
        return;
      }
      if (draftSoldPrice.trim() && (soldNum === null || !Number.isFinite(soldNum) || soldNum < 0)) {
        setError('Sold price (CAD) must be a valid non-negative number.');
        return;
      }

      const res = await fetch(`/api/items/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: draftLabel.trim() || null,
          condition: draftCondition,
          notes: draftNotes,
          missing_items: draftMissing,
          estimated_price_cad: estNum,
          sold_price_cad: soldNum,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error ?? 'Failed to save inspection overrides.');
        return;
      }
      await fetchDetail();
      showToast('Inspection saved (overrides condition & accessories)');
    } catch {
      setError('Network error while saving inspection.');
    } finally {
      setSavingInspection(false);
    }
  }

  async function setSold(sold: boolean) {
    if (!data || changingSold) return;
    const isPosted = data.listings.some((l) => l.status === 'posted');
    const onSites = data.listings.some((l) => l.status === 'posted' && l.platform !== 'facebook');
    let soldPrice = data.item.sold_price_cad;

    if (sold) {
      const typed = window.prompt(
        `Mark as sold${onSites ? ' and close it on eBay and FrugalXPress now' : ''}?\n\nSold price in CAD (or leave blank and add it later):`,
        soldPrice !== null ? String(soldPrice) : ''
      );
      if (typed === null) return;
      const clean = typed.replace(/[$,\s]/g, '');
      soldPrice = clean ? Number(clean) : null;
      if (soldPrice !== null && !(Number.isFinite(soldPrice) && soldPrice >= 0)) {
        setError('Not marked sold: the price must be a number, like 110.');
        return;
      }
    } else if (!window.confirm('Undo sold? Closed listings stay closed until you publish again.')) {
      return;
    }

    setChangingSold(true);
    setError(null);
    try {
      const res = await fetch(`/api/items/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          sold
            ? { status: 'sold', sold_price_cad: soldPrice }
            : { status: isPosted ? 'listed' : 'ready', sold_price_cad: null }
        ),
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(json.error ?? 'Could not change the status.');
      }
      // The sales check closes whatever is still live for a sold item.
      let closeProblem: string | null = null;
      if (sold && onSites) {
        const check = await fetch('/api/sync', { method: 'POST' }).catch(() => null);
        const json = (await check?.json().catch(() => null)) as {
          last?: { payload?: { problems?: Array<{ id: string; message: string }> } };
        } | null;
        closeProblem = check?.ok
          ? (json?.last?.payload?.problems?.find((p) => p.id === id)?.message ?? null)
          : 'The other listings could not be closed yet. The hourly check will try again.';
      }
      await fetchDetail();
      if (closeProblem) setError(`Marked sold. ${closeProblem}`);
      else showToast(sold ? 'Marked as sold' : 'No longer marked as sold');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change the status.');
    } finally {
      setChangingSold(false);
    }
  }

  async function handleClaimAction(
    claimId: string,
    status: 'approved' | 'rejected' | 'pending',
    opts?: { value?: string; rejectOtherConflicts?: boolean }
  ) {
    setBusyClaimId(claimId);
    setError(null);
    try {
      const res = await fetch(`/api/items/${encodeURIComponent(id)}/claims`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_claim',
          claim_id: claimId,
          status,
          value: opts?.value,
          reject_other_conflicts: Boolean(opts?.rejectOtherConflicts),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error ?? 'Failed to update claim.');
        return;
      }
      setEditingClaimId(null);
      await fetchDetail();
    } catch {
      setError('Network error updating claim.');
    } finally {
      setBusyClaimId(null);
    }
  }

  async function handleApproveAllNonConflicting() {
    setBulkApproving(true);
    setError(null);
    try {
      const res = await fetch(`/api/items/${encodeURIComponent(id)}/claims`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve_all_non_conflicting' }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; approved_count?: number };
      if (!res.ok) {
        setError(json.error ?? 'Bulk approve failed.');
        return;
      }
      await fetchDetail();
      showToast(`Approved non-conflicting facts (${json.approved_count ?? 0} total approved)`);
    } catch {
      setError('Network error during bulk approve.');
    } finally {
      setBulkApproving(false);
    }
  }

  async function handleGenerateListings() {
    setGeneratingListings(true);
    setError(null);
    try {
      const res = await fetch(`/api/items/${encodeURIComponent(id)}/listings`, {
        method: 'POST',
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        approved_claims_used?: number;
        warning?: string | null;
      };
      if (!res.ok) {
        setError(json.error ?? 'Failed to generate listings.');
        return;
      }
      await fetchDetail();
      setActiveTab('listings');
      if (json.warning) setError(json.warning);
      showToast(`Generated listings from ${json.approved_claims_used ?? 0} approved fact(s)`);
    } catch {
      setError('Network error generating listings.');
    } finally {
      setGeneratingListings(false);
    }
  }

  async function handleSaveListing(listing: ListingRow) {
    const draft = listingDrafts[listing.id];
    if (!draft) return;

    if (listing.platform === 'ebay' && draft.title.length > EBAY_TITLE_MAX_CHARS) {
      setError(`eBay title must be ${EBAY_TITLE_MAX_CHARS} characters or fewer.`);
      return;
    }

    setSavingListingId(listing.id);
    setError(null);
    try {
      const priceNum = draft.price.trim() ? Number.parseFloat(draft.price.trim()) : null;
      const res = await fetch(`/api/items/${encodeURIComponent(id)}/listings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          listing_id: listing.id,
          title: draft.title,
          description: draft.description,
          price_estimate_cad: Number.isFinite(priceNum) ? priceNum : null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error ?? 'Failed to save listing.');
        return;
      }
      await fetchDetail();
      showToast(`${PLATFORM_LABELS[listing.platform]} listing saved`);
    } catch {
      setError('Network error saving listing.');
    } finally {
      setSavingListingId(null);
    }
  }

  async function handleShareOrDownloadPhotos() {
    if (!data) return;
    const usingUserPhotos = data.photos.length > 0;
    const sourcesToExport = usingUserPhotos
      ? data.photos.map((p, i) => ({
          url: p.signedUrl,
          name: `flipdesk-${i + 1}.jpg`,
        }))
      : data.amazonPhotos.map((ap, i) => ({
          url: `/api/items/${encodeURIComponent(id)}/photos/proxy?source_id=${encodeURIComponent(ap.id)}`,
          name: `flipdesk-amazon-${i + 1}.jpg`,
        }));

    if (sourcesToExport.length === 0) {
      setError('No user photos or Amazon reference photos are available to share.');
      return;
    }

    setSharingPhotos(true);
    setError(null);
    try {
      const files: File[] = [];
      for (const entry of sourcesToExport) {
        const res = await fetch(entry.url);
        if (!res.ok) continue;
        const blob = await res.blob();
        const ext = blob.type.includes('png') ? 'png' : blob.type.includes('webp') ? 'webp' : 'jpg';
        const fileName = entry.name.replace(/\.jpg$/, `.${ext}`);
        files.push(new File([blob], fileName, { type: blob.type || 'image/jpeg' }));
      }

      if (files.length === 0) {
        setError('Could not load photos for sharing.');
        return;
      }

      // Use native Web Share API (saves directly to iPhone Photos / AirDrop) when supported
      if (typeof navigator !== 'undefined' && navigator.share && navigator.canShare?.({ files })) {
        await navigator.share({
          files,
          title: data.item.label || 'FlipDesk Photos',
        });
        showToast('Opened Share Sheet');
        return;
      }

      // Desktop / fallback: trigger downloads
      for (const file of files) {
        const blobUrl = URL.createObjectURL(file);
        const link = document.createElement('a');
        link.href = blobUrl;
        link.download = file.name;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
      }
      showToast(`Downloaded ${files.length} photo${files.length === 1 ? '' : 's'}`);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      setError('Could not share/download photos.');
    } finally {
      setSharingPhotos(false);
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
      await fetchDetail();
      showToast('Queued for local Playwright worker');
    } catch {
      setError('Network error while queuing URL.');
    } finally {
      setQueuingSourceId(null);
    }
  }

  async function handleDelete() {
    if (deleting) return;
    const live = data?.listings.some((l) => l.status === 'posted')
      ? ' Its listings will STAY LIVE on the selling sites. To remove those, cancel and use "Delete listing" in the Listings tab first.'
      : '';
    const confirmed = window.confirm(
      `Delete this item and its private photos permanently from FlipDesk?${live}`
    );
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

  if (!data) {
    return (
      <div className="space-y-4">
        <Link
          href="/"
          className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"
        >
          <ChevronLeft className="h-4 w-4" />
          Back to dashboard
        </Link>
        <div className="flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error ?? 'Item not found.'}</span>
        </div>
      </div>
    );
  }

  const { item, photos, videos, duplicateOf, amazonPhotos, urlSources, captureSources, screenshotUrls, claims, listings } = data;
  const title = item.label || 'Untitled item';
  const approvedCount = claims.filter((c) => c.status === 'approved').length;
  const pendingCount = claims.filter((c) => c.status === 'pending').length;
  const conflictCount = claims.filter((c) => c.status === 'conflict').length;
  const readiness = evaluateMarketplaceReadiness(item, claims, photos.length);
  const usingAmazonFallback = photos.length === 0 && amazonPhotos.length > 0;

  return (
    <div className="space-y-4 pb-safe">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <Link
            href="/"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
            aria-label="Back to dashboard"
          >
            <ChevronLeft className="h-4 w-4" />
          </Link>
          <div className="min-w-0">
            <h1 className="truncate text-lg font-bold tracking-tight text-slate-900">{title}</h1>
            <p className="text-xs text-slate-500">
              {STATUS_LABELS[item.status]} · {CONDITION_LABELS[item.condition]} · {item.currency}
              {item.sold_price_cad !== null ? ` · Sold $${item.sold_price_cad.toFixed(2)}` : ''}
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

      {/* Inline error / toast */}
      {error && (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
        >
          <span className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            {error}
          </span>
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss error">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      {toast && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {toast}
        </div>
      )}

      {item.merged_into && (
        <p className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700">
          Counted in{' '}
          <Link href={`/items/${item.merged_into}`} className="font-semibold underline">
            another listing’s quantity
          </Link>
          , so it is not posted separately.
        </p>
      )}
      {duplicateOf && (
        <DuplicateNotice
          key={duplicateOf.id}
          itemId={item.id}
          itemQuantity={item.quantity ?? 1}
          duplicate={duplicateOf}
          onUpdated={fetchDetail}
          onError={(msg) => setError(msg)}
        />
      )}

      {/* Tabs */}
      <div className="grid grid-cols-3 gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
        {(
          [
            ['review', `Review (${claims.length})`],
            ['listings', `Listings (${listings.length})`],
            ['sources', `Photos (${(photos.length || amazonPhotos.length) + videos.length})`],
          ] as Array<[ActiveTab, string]>
        ).map(([tab, label]) => (
          <button
            key={tab}
            type="button"
            onClick={() => setActiveTab(tab)}
            className={`rounded-lg py-2 text-xs font-semibold transition ${
              activeTab === tab
                ? 'bg-brand-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: REVIEW & INSPECTION OVERRIDES */}
      {activeTab === 'review' && (
        <div className="space-y-4">
          {/* Editable Inspection Override Card */}
          <section className="space-y-3 rounded-2xl border border-brand-200 bg-white p-4 shadow-sm">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                  <ShieldCheck className="h-4 w-4 text-brand-600" />
                  Your Inspection (Overrides Everything)
                </h2>
                <p className="text-[11px] text-slate-500">
                  Your notes always win for condition &amp; included/missing accessories.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleSaveInspection()}
                disabled={savingInspection}
                className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {savingInspection ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                Save
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Item Label
                </label>
                <input
                  type="text"
                  value={draftLabel}
                  onChange={(e) => setDraftLabel(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-brand-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Condition (Override)
                </label>
                <select
                  value={draftCondition}
                  onChange={(e) => setDraftCondition(e.target.value as ItemCondition)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-brand-600 focus:outline-none"
                >
                  {CONDITION_ORDER.map((c) => (
                    <option key={c} value={c}>
                      {CONDITION_LABELS[c]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <p className="mb-1 text-[11px] font-medium text-slate-600">Status (updates by itself)</p>
                <div className="flex items-center justify-between gap-2 py-1">
                  <span className="text-sm font-semibold text-slate-900">{STATUS_LABELS[item.status]}</span>
                  <button
                    type="button"
                    onClick={() => void setSold(item.status !== 'sold')}
                    disabled={changingSold}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-50"
                  >
                    {changingSold && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {item.status === 'sold' ? 'Undo sold' : 'Mark as sold'}
                  </button>
                </div>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Suggested Price Estimate (CAD)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="Optional estimate"
                  value={draftEstPrice}
                  onChange={(e) => setDraftEstPrice(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-brand-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Sold Price (CAD)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder={item.status === 'sold' ? 'Enter sold CAD' : 'When sold'}
                  value={draftSoldPrice}
                  onChange={(e) => setDraftSoldPrice(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-brand-600 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Inspection Notes
                </label>
                <textarea
                  rows={2}
                  value={draftNotes}
                  onChange={(e) => setDraftNotes(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-brand-600 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Missing / Not Included Items (blank = all parts included)
                </label>
                <input
                  type="text"
                  value={draftMissing}
                  onChange={(e) => setDraftMissing(e.target.value)}
                  placeholder="e.g., No box, missing USB cable"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-brand-600 focus:outline-none"
                />
              </div>
            </div>
          </section>

          {/* eBay & Marketplace Readiness */}
          <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                eBay &amp; Marketplace Readiness
              </h2>
              {conflictCount > 0 && (
                <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-semibold text-red-800">
                  {conflictCount} conflict{conflictCount === 1 ? '' : 's'}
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
                  <ul className="mt-2 space-y-1 text-[11px]">
                    {platform.checks.map((chk) => (
                      <li key={chk.id} className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-slate-700">
                          {chk.satisfied ? (
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                          ) : (
                            <CircleDashed
                              className={`h-3.5 w-3.5 shrink-0 ${
                                chk.importance === 'core' ? 'text-amber-500' : 'text-slate-300'
                              }`}
                            />
                          )}
                          {chk.label}
                        </span>
                        {!chk.satisfied && (
                          <span
                            className={`text-[10px] ${
                              chk.importance === 'core' ? 'font-medium text-amber-700' : 'text-slate-400'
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

          {/* Conflict Resolution Panel */}
          {conflictsByField.size > 0 && (
            <section className="space-y-3 rounded-2xl border border-red-200 bg-red-50/70 p-4">
              <div className="flex items-center gap-2 text-sm font-bold text-red-900">
                <AlertTriangle className="h-4 w-4 text-red-600" />
                Conflicts Detected — Choose Which Fact Wins
              </div>
              {Array.from(conflictsByField.entries()).map(([field, items]) => (
                <div key={field} className="space-y-2 rounded-xl border border-red-200 bg-white p-3">
                  <p className="text-xs font-bold uppercase tracking-wide text-red-800">
                    {FIELD_LABELS[field] || field}
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {items.map((claim) => {
                      const src = sourceById.get(claim.source_id);
                      return (
                        <div
                          key={claim.id}
                          className="flex flex-col justify-between rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs"
                        >
                          <div>
                            <p className="font-semibold text-slate-900">{claim.value}</p>
                            <p className="mt-0.5 text-[10px] text-slate-500">
                              Source: {src?.type ?? 'unknown'}
                            </p>
                            <blockquote className="mt-1 border-l-2 border-red-300 pl-2 text-[10px] italic text-slate-600">
                              “{claim.evidence_quote}”
                            </blockquote>
                          </div>
                          <button
                            type="button"
                            disabled={busyClaimId === claim.id}
                            onClick={() =>
                              void handleClaimAction(claim.id, 'approved', {
                                rejectOtherConflicts: true,
                              })
                            }
                            className="mt-2 rounded-lg bg-brand-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
                          >
                            Use This &amp; Reject Others
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </section>
          )}

          {/* Claims Review List */}
          <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Review Extracted Claims ({claims.length})
                </h2>
                <p className="text-[11px] text-slate-500">
                  {approvedCount} approved · {pendingCount} pending · {conflictCount} conflict
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {pendingCount > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleApproveAllNonConflicting()}
                    disabled={bulkApproving}
                    className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {bulkApproving ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Check className="h-3.5 w-3.5" />
                    )}
                    Approve Pending ({pendingCount})
                  </button>
                )}
                <Link
                  href={`/capture/source?item_id=${encodeURIComponent(item.id)}${
                    item.source_url ? `&url=${encodeURIComponent(item.source_url)}` : ''
                  }`}
                  className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Add Source
                </Link>
              </div>
            </div>

            {claims.length === 0 ? (
              <p className="rounded-xl bg-slate-50 px-3 py-6 text-center text-xs text-slate-500">
                No claims yet. Add a source or queue the product link for the local worker.
              </p>
            ) : (
              <ul className="space-y-2">
                {claims.map((claim) => {
                  const src = sourceById.get(claim.source_id);
                  const isEditing = editingClaimId === claim.id;
                  const isBusy = busyClaimId === claim.id;
                  const overridesField =
                    claim.field === 'condition_note' || claim.field === 'missing_items';

                  return (
                    <li
                      key={claim.id}
                      className={`rounded-xl border p-3 text-xs ${
                        claim.status === 'conflict'
                          ? 'border-red-200 bg-red-50/40'
                          : claim.status === 'approved'
                            ? 'border-emerald-200 bg-emerald-50/40'
                            : claim.status === 'rejected'
                              ? 'border-slate-200 bg-slate-50 opacity-65'
                              : 'border-slate-200 bg-slate-50'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold uppercase tracking-wide text-slate-600">
                            {FIELD_LABELS[claim.field] || claim.field}
                          </span>
                          <span className="rounded bg-white px-1.5 py-0.5 text-[10px] text-slate-500 ring-1 ring-slate-200">
                            {src?.type ?? 'source'}
                          </span>
                          {claim.overridden_by_user && (
                            <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                              edited
                            </span>
                          )}
                          {overridesField && (
                            <span className="rounded bg-brand-50 px-1.5 py-0.5 text-[10px] font-medium text-brand-700">
                              your inspection wins
                            </span>
                          )}
                        </div>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            claim.status === 'conflict'
                              ? 'bg-red-100 text-red-800'
                              : claim.status === 'approved'
                                ? 'bg-emerald-100 text-emerald-800'
                                : claim.status === 'rejected'
                                  ? 'bg-slate-200 text-slate-600'
                                  : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {claim.status}
                        </span>
                      </div>

                      {isEditing ? (
                        <div className="mt-2 flex gap-2">
                          <input
                            type="text"
                            value={editingClaimValue}
                            onChange={(e) => setEditingClaimValue(e.target.value)}
                            className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-brand-600 focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={isBusy || !editingClaimValue.trim()}
                            onClick={() =>
                              void handleClaimAction(claim.id, 'approved', {
                                value: editingClaimValue.trim(),
                              })
                            }
                            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                          >
                            Save &amp; Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingClaimId(null)}
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-600"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <p className="mt-1 text-sm font-medium text-slate-900">{claim.value}</p>
                      )}

                      <blockquote className="mt-1.5 border-l-2 border-brand-400 pl-2 text-[11px] italic text-slate-600">
                        “{claim.evidence_quote}”
                      </blockquote>

                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {claim.status !== 'approved' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleClaimAction(claim.id, 'approved')}
                            className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                          >
                            <Check className="h-3 w-3" />
                            Approve
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setEditingClaimId(claim.id);
                            setEditingClaimValue(claim.value);
                          }}
                          className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                        >
                          <Pencil className="h-3 w-3" />
                          Edit
                        </button>
                        {claim.status !== 'rejected' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleClaimAction(claim.id, 'rejected')}
                            className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-white px-2.5 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                          >
                            <X className="h-3 w-3" />
                            Reject
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            <div className="border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => void handleGenerateListings()}
                disabled={generatingListings || approvedCount === 0}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {generatingListings ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Generating from approved facts…
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    Generate eBay &amp; Marketplace Listings ({approvedCount} approved)
                  </>
                )}
              </button>
              {approvedCount === 0 && (
                <p className="mt-1.5 text-center text-[11px] text-slate-500">
                  Approve at least one claim first — listings only use approved facts.
                </p>
              )}
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: LISTINGS & SAVE/SHARE PHOTOS */}
      {activeTab === 'listings' && (
        <div className="space-y-4">
          {/* Action header */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
            <div className="text-xs text-slate-600">
              Built strictly from <strong>{approvedCount} approved fact{approvedCount === 1 ? '' : 's'}</strong> +
              your inspection overrides.
            </div>
            <button
              type="button"
              onClick={() => void handleGenerateListings()}
              disabled={generatingListings || approvedCount === 0}
              className="inline-flex items-center gap-1.5 rounded-full bg-brand-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
            >
              {generatingListings ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {listings.length > 0 ? 'Regenerate Drafts' : 'Generate Listings'}
            </button>
          </div>

          {/* Save / Share Photos Bar */}
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Listing Photos</h2>
                {photos.length > 0 ? (
                  <p className="text-xs text-emerald-700">
                    Using your {photos.length} uploaded photo{photos.length === 1 ? '' : 's'}
                  </p>
                ) : usingAmazonFallback ? (
                  <p className="text-xs text-amber-700">
                    No personal photos uploaded — falling back to {amazonPhotos.length} Amazon
                    reference photo{amazonPhotos.length === 1 ? '' : 's'}
                  </p>
                ) : (
                  <p className="text-xs text-slate-500">No photos available yet.</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => void handleShareOrDownloadPhotos()}
                disabled={sharingPhotos || (photos.length === 0 && amazonPhotos.length === 0)}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 shadow-sm hover:bg-slate-50 disabled:opacity-50"
              >
                {sharingPhotos ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : typeof navigator !== 'undefined' && 'share' in navigator ? (
                  <Share2 className="h-3.5 w-3.5" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                Save / Share Photos
              </button>
            </div>
          </section>

          {!item.merged_into && (
            <QuantityPanel
              itemId={item.id}
              quantity={item.quantity ?? 1}
              isSold={item.status === 'sold'}
              onUpdated={fetchDetail}
              onError={(msg) => setError(msg)}
            />
          )}

          {listings.length > 0 && !item.merged_into && (
            <PublishEverywherePanel
              key={takeDowns}
              itemId={item.id}
              isSold={item.status === 'sold'}
              hasVideo={videos.length > 0}
              hasDuplicate={duplicateOf !== null}
              listings={listings}
              drafts={listingDrafts}
              onUpdated={fetchDetail}
              onError={(msg) => setError(msg)}
            />
          )}

          <TakeDownPanel
            itemId={item.id}
            listings={listings}
            onUpdated={async () => {
              await fetchDetail();
              setTakeDowns((n) => n + 1);
            }}
            onError={(msg) => setError(msg)}
          />

          {listings.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center text-sm text-slate-500">
              No listings generated yet. Approve your claims in the <strong>Review</strong> tab,
              then click <strong>Generate Listings</strong>.
            </div>
          ) : (
            listings.map((listing) => {
              const isEbay = listing.platform === 'ebay';
              const draft = listingDrafts[listing.id] ?? {
                title: listing.title,
                description: listing.description,
                price: listing.price_estimate_cad !== null ? String(listing.price_estimate_cad) : '',
              };
              // "_" keys are internal offer/product IDs, not buyer-facing specifics.
              const buyerSpecifics = Object.entries(listing.item_specifics).filter(
                ([k]) => !k.startsWith('_')
              );
              const specificsText = buyerSpecifics
                .map(([k, v]) => `${k}: ${v}`)
                .join('\n');
              const fullCopyText = [
                draft.title,
                draft.price ? `Suggested Price (Estimate): $${draft.price} CAD` : '',
                '',
                isEbay && specificsText ? `Item Specifics:\n${specificsText}\n` : '',
                draft.description,
              ]
                .filter((x) => x !== undefined)
                .join('\n');

              const titleOverLimit = isEbay && draft.title.length > EBAY_TITLE_MAX_CHARS;

              return (
                <section
                  key={listing.id}
                  id={`listing-${listing.platform}`}
                  className="scroll-mt-20 space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">
                        {PLATFORM_LABELS[listing.platform]} Listing
                      </h2>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-800">
                          Price is an Estimate (CAD)
                        </span>
                        {isEbay && (
                          <span
                            className={`font-medium ${
                              titleOverLimit ? 'text-red-600' : 'text-slate-500'
                            }`}
                          >
                            {draft.title.length}/{EBAY_TITLE_MAX_CHARS} chars
                          </span>
                        )}
                      </div>
                    </div>
                    <CopyButton text={fullCopyText} label="Copy Full" />
                  </div>

                  {/* Title */}
                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <label className="text-xs font-semibold text-slate-700">Title</label>
                      <CopyButton text={draft.title} label="Copy Title" />
                    </div>
                    <input
                      type="text"
                      value={draft.title}
                      onChange={(e) =>
                        setListingDrafts((prev) => ({
                          ...prev,
                          [listing.id]: { ...draft, title: e.target.value },
                        }))
                      }
                      className={`w-full rounded-xl border px-3 py-2 text-sm text-slate-900 focus:outline-none ${
                        titleOverLimit
                          ? 'border-red-400 bg-red-50'
                          : 'border-slate-300 focus:border-brand-600'
                      }`}
                    />
                  </div>

                  {/* Suggested Estimate Price & Status */}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        Suggested Price — <span className="text-amber-700">Estimate (CAD)</span>
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="Optional estimate"
                        value={draft.price}
                        onChange={(e) =>
                          setListingDrafts((prev) => ({
                            ...prev,
                            [listing.id]: { ...draft, price: e.target.value },
                          }))
                        }
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-brand-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <p className="mb-1 text-xs font-semibold text-slate-700">Status</p>
                      <p className="py-2 text-sm text-slate-900">
                        {{ draft: 'Not posted', posted: 'Posted', sold: 'Sold' }[listing.status]}
                      </p>
                    </div>
                  </div>

                  {/* eBay Item Specifics */}
                  {isEbay && buyerSpecifics.length > 0 && (
                    <div>
                      <div className="mb-1 flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-700">Item Specifics</span>
                        <CopyButton text={specificsText} label="Copy Specifics" />
                      </div>
                      <dl className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs">
                        {buyerSpecifics.map(([k, v]) => (
                          <div key={k} className="flex justify-between gap-3 py-1.5">
                            <dt className="font-medium text-slate-500">{k}</dt>
                            <dd className="text-right font-medium text-slate-900">{v}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  )}

                  {/* Description */}
                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <label className="text-xs font-semibold text-slate-700">Description</label>
                      <CopyButton text={draft.description} label="Copy Desc" />
                    </div>
                    <textarea
                      rows={8}
                      value={draft.description}
                      onChange={(e) =>
                        setListingDrafts((prev) => ({
                          ...prev,
                          [listing.id]: { ...draft, description: e.target.value },
                        }))
                      }
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs leading-relaxed text-slate-900 focus:border-brand-600 focus:outline-none"
                    />
                  </div>

                  <button
                    type="button"
                    disabled={savingListingId === listing.id || titleOverLimit}
                    onClick={() => void handleSaveListing(listing)}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {savingListingId === listing.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                    Save text in FlipDesk only
                  </button>

                  {listing.platform === 'website' &&
                    listing.external_url && (
                      <a
                        href={listing.external_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-block text-xs font-semibold text-brand-700 hover:underline"
                      >
                        View on {PLATFORM_LABELS.website}
                      </a>
                    )}
                  {isEbay && (
                    <EbayPushPanel
                      itemId={item.id}
                      listing={listing}
                      draftTitle={draft.title}
                      draftPrice={draft.price}
                      onUpdated={fetchDetail}
                      onError={(msg) => setError(msg)}
                      onToast={showToast}
                    />
                  )}
                  {listing.platform === 'facebook' && (
                    <FacebookAssistantPanel
                      itemId={item.id}
                      listing={listing}
                      draftTitle={draft.title}
                      draftPrice={draft.price}
                      draftDescription={draft.description}
                      conditionLabel={FACEBOOK_CONDITION_MAP[item.condition]}
                      onSharePhotos={handleShareOrDownloadPhotos}
                      onUpdated={fetchDetail}
                      onError={(msg) => setError(msg)}
                      onToast={showToast}
                    />
                  )}
                </section>
              );
            })
          )}
        </div>
      )}

      {/* TAB 3: PHOTOS & SOURCES */}
      {activeTab === 'sources' && (
        <div className="space-y-4">
          <ItemMediaSection
            itemId={item.id}
            title={title}
            photos={photos}
            videos={videos}
            hasAmazonFallback={amazonPhotos.length > 0}
            onUpdated={fetchDetail}
            onError={(msg) => setError(msg)}
          />

          {amazonPhotos.length > 0 && (
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900">
                  Amazon Reference Photos ({amazonPhotos.length})
                </h2>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    usingAmazonFallback
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {usingAmazonFallback ? 'Active fallback' : 'Backup only'}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {amazonPhotos.map((ap, idx) => (
                  <a
                    key={ap.id}
                    href={ap.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="aspect-square overflow-hidden rounded-lg border border-slate-200 bg-slate-50"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={ap.url}
                      alt={`Amazon reference ${idx + 1}`}
                      className="h-full w-full object-contain"
                    />
                  </a>
                ))}
              </div>
            </section>
          )}

          {urlSources.length > 0 && (
            <section className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <h2 className="text-sm font-semibold text-slate-900">Linked Product URLs</h2>
              {urlSources.map((src) => (
                <div
                  key={src.id}
                  className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs"
                >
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
              ))}
            </section>
          )}

          {captureSources.length > 0 && (
            <section className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <h2 className="text-sm font-semibold text-slate-900">
                Captured Sources ({captureSources.length})
              </h2>
              {captureSources.map((src) => (
                <div
                  key={src.id}
                  className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-800">
                      {src.page_title || src.type}
                    </span>
                    <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 ring-1 ring-slate-200">
                      {src.type} · {src.capture_status}
                    </span>
                  </div>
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
                        className="max-h-44 w-full bg-white object-contain"
                      />
                    </a>
                  )}
                </div>
              ))}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
