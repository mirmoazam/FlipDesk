'use client';

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  Camera,
  ImagePlus,
  Video,
  X,
  ArrowLeft,
  ArrowRight,
  Link2,
  Loader2,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import {
  CONDITION_LABELS,
  type ItemCondition,
} from '@/types/database';
import {
  formatBytes,
  processImageFile,
  type ProcessedPhoto,
} from '@/lib/client/image-processor';
import { uploadItemMedia } from '@/lib/client/media-upload';
import { processVideoFile, type ProcessedVideo } from '@/lib/client/video-processor';
import { MAX_VIDEOS_PER_ITEM } from '@/lib/validation';

const MAX_PHOTOS = 12;

const CONDITION_ORDER: ItemCondition[] = [
  'new',
  'open_box',
  'like_new',
  'good',
  'fair',
  'for_parts',
];

export function CaptureForm() {
  const router = useRouter();
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  const videoCameraRef = useRef<HTMLInputElement>(null);
  const videoLibraryRef = useRef<HTMLInputElement>(null);
  // Set once the item exists, so retrying a failed video never creates a second item.
  const savedItemId = useRef<string | null>(null);

  const [photos, setPhotos] = useState<ProcessedPhoto[]>([]);
  const [videos, setVideos] = useState<ProcessedVideo[]>([]);
  const [videoStatus, setVideoStatus] = useState<string | null>(null);
  const [quantity, setQuantity] = useState('1');
  const [processingCount, setProcessingCount] = useState(0);
  const [label, setLabel] = useState('');
  const [condition, setCondition] = useState<ItemCondition>('open_box');
  const [notes, setNotes] = useState('');
  const [missingItems, setMissingItems] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  // Clean up object URLs on unmount to avoid memory leaks on iPhone Safari
  const photosRef = useRef<ProcessedPhoto[]>([]);
  photosRef.current = photos;
  const videosRef = useRef<ProcessedVideo[]>([]);
  videosRef.current = videos;
  useEffect(() => {
    return () => {
      for (const p of photosRef.current) {
        URL.revokeObjectURL(p.previewUrl);
      }
      for (const v of videosRef.current) URL.revokeObjectURL(v.previewUrl);
    };
  }, []);

  async function handleFilesSelected(e: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (selected.length === 0) return;

    const remainingSlots = MAX_PHOTOS - photos.length;
    if (remainingSlots <= 0) {
      setError(`Maximum of ${MAX_PHOTOS} photos reached.`);
      return;
    }

    const batch = selected.slice(0, remainingSlots);
    setError(null);
    setProcessingCount((c) => c + batch.length);

    const processed: ProcessedPhoto[] = [];
    const failedNames: string[] = [];

    for (const file of batch) {
      try {
        const result = await processImageFile(file);
        processed.push(result);
      } catch {
        failedNames.push(file.name || 'image');
      } finally {
        setProcessingCount((c) => Math.max(0, c - 1));
      }
    }

    if (processed.length > 0) {
      setPhotos((prev) => [...prev, ...processed]);
    }
    if (failedNames.length > 0) {
      setError(
        `Could not process: ${failedNames.join(', ')}. Try taking the photo again or using JPEG/PNG.`
      );
    }
  }

  async function handleVideoSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setVideoStatus('Preparing video…');
    try {
      const video = await processVideoFile(file, (f) =>
        setVideoStatus(`Converting video… ${Math.round(f * 100)}%`)
      );
      setVideos((prev) => [...prev, video]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read that video.');
    } finally {
      setVideoStatus(null);
    }
  }

  function removeVideo(id: string) {
    const target = videos.find((v) => v.id === id);
    if (target) URL.revokeObjectURL(target.previewUrl);
    setVideos((prev) => prev.filter((v) => v.id !== id));
  }

  /** Uploads the remaining videos, then opens the item. */
  async function finishSaving(itemId: string) {
    for (const [i, video] of videos.entries()) {
      const name = videos.length > 1 ? `video ${i + 1} of ${videos.length}` : 'video';
      try {
        await uploadItemMedia(itemId, 'video', video, (f) =>
          setVideoStatus(`Uploading ${name}… ${Math.round(f * 100)}%`)
        );
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'Upload failed.';
        setError(
          `Your item is saved, but a video was not uploaded: ${reason} Tap Save to try again, or remove the video to continue without it.`
        );
        return;
      } finally {
        setVideoStatus(null);
      }
      // Dropped from the list so a retry only sends what is left.
      setVideos((prev) => prev.filter((v) => v.id !== video.id));
    }
    setSavedNotice(true);
    router.push(`/items/${itemId}`);
    router.refresh();
  }

  function removePhoto(id: string) {
    setPhotos((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  }

  function movePhoto(index: number, direction: -1 | 1) {
    const nextIndex = index + direction;
    setPhotos((prev) => {
      if (nextIndex < 0 || nextIndex >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(nextIndex, 0, item);
      return copy;
    });
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting || processingCount > 0 || videoStatus) return;

    if (photos.length === 0 && videos.length === 0 && !sourceUrl.trim() && !notes.trim()) {
      setError('Add at least one photo, video, link, or note before saving.');
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      if (savedItemId.current) {
        await finishSaving(savedItemId.current);
        return;
      }

      const formData = new FormData();
      formData.append('label', label.trim());
      formData.append('condition', condition);
      formData.append('notes', notes.trim());
      formData.append('missing_items', missingItems.trim());
      formData.append('source_url', sourceUrl.trim());
      formData.append('quantity', quantity || '1');
      if (videos.length > 0) formData.append('has_videos', '1');

      const meta = photos.map((p) => ({
        originalName: p.originalName,
        width: p.width,
        height: p.height,
        convertedFromHeic: p.convertedFromHeic,
      }));
      formData.append('photo_meta', JSON.stringify(meta));

      for (const p of photos) {
        formData.append('photos', p.file, p.file.name);
      }

      const res = await fetch('/api/items', {
        method: 'POST',
        body: formData,
      });

      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        item?: { id: string };
      };

      if (!res.ok || !data.item) {
        setError(data.error ?? 'Failed to save item.');
        return;
      }

      savedItemId.current = data.item.id;
      await finishSaving(data.item.id);
    } catch {
      setError('Network error while uploading. Check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  }

  const totalCompressedBytes = photos.reduce((acc, p) => acc + p.sizeBytes, 0);

  return (
    <form onSubmit={handleSubmit} className="space-y-6 pb-safe">
      {/* Photo Capture Section */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Photos &amp; Videos</h2>
            <p className="text-xs text-slate-500">
              HEIC auto-converted, rotation fixed &amp; compressed
            </p>
          </div>
          <span className="text-xs font-medium text-slate-500">
            {photos.length}/{MAX_PHOTOS}
            {photos.length > 0 ? ` · ${formatBytes(totalCompressedBytes)}` : ''}
          </span>
        </div>

        {/* Hidden file inputs: camera capture vs library picker */}
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*,.heic,.heif,.avif"
          capture="environment"
          onChange={handleFilesSelected}
          className="hidden"
        />
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*,.heic,.heif,.avif"
          multiple
          onChange={handleFilesSelected}
          className="hidden"
        />

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => cameraInputRef.current?.click()}
            disabled={photos.length >= MAX_PHOTOS || submitting}
            className="flex items-center justify-center gap-2 rounded-xl bg-brand-600 px-3 py-3 text-sm font-semibold text-white shadow-sm transition active:scale-[0.98] hover:bg-brand-700 disabled:opacity-50"
          >
            <Camera className="h-4 w-4" />
            Take Photo
          </button>
          <button
            type="button"
            onClick={() => galleryInputRef.current?.click()}
            disabled={photos.length >= MAX_PHOTOS || submitting}
            className="flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-3 text-sm font-semibold text-slate-700 transition active:scale-[0.98] hover:bg-slate-50 disabled:opacity-50"
          >
            <ImagePlus className="h-4 w-4" />
            Choose Photos
          </button>
        </div>

        <input
          ref={videoCameraRef}
          type="file"
          accept="video/*"
          capture="environment"
          aria-label="Record video file"
          onChange={handleVideoSelected}
          className="hidden"
        />
        <input
          ref={videoLibraryRef}
          type="file"
          accept="video/*"
          aria-label="Choose video file"
          onChange={handleVideoSelected}
          className="hidden"
        />
        <div className="mt-2.5 grid grid-cols-2 gap-2.5">
          {(
            [
              ['Record Video', videoCameraRef, Video],
              ['Choose Video', videoLibraryRef, ImagePlus],
            ] as const
          ).map(([text, ref, Icon]) => (
            <button
              key={text}
              type="button"
              onClick={() => ref.current?.click()}
              disabled={videos.length >= MAX_VIDEOS_PER_ITEM || submitting || videoStatus !== null}
              className="flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-3 text-sm font-semibold text-slate-700 transition active:scale-[0.98] hover:bg-slate-50 disabled:opacity-50"
            >
              <Icon className="h-4 w-4" />
              {text}
            </button>
          ))}
        </div>

        {videoStatus && (
          <div
            role="status"
            className="mt-3 flex items-center gap-2 rounded-xl bg-brand-50 px-3 py-2 text-xs font-medium text-brand-800"
          >
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
            {videoStatus} Keep this page open.
          </div>
        )}

        {videos.map((video, idx) => (
          <div key={video.id} className="relative mt-3 overflow-hidden rounded-xl bg-black">
            <video
              src={`${video.previewUrl}#t=0.1`}
              controls
              playsInline
              preload="metadata"
              aria-label={`Item video ${idx + 1}`}
              className="max-h-72 w-full"
            />
            <span className="absolute left-1.5 top-1.5 rounded-md bg-slate-900/75 px-1.5 py-0.5 text-[10px] font-semibold text-white">
              {formatBytes(video.file.size)}
            </span>
            <button
              type="button"
              onClick={() => removeVideo(video.id)}
              disabled={submitting}
              aria-label={`Remove video ${idx + 1}`}
              className="absolute right-1.5 top-1.5 flex h-8 w-8 items-center justify-center rounded-full bg-slate-900/75 text-white hover:bg-red-600"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ))}

        {processingCount > 0 && (
          <div className="mt-3 flex items-center gap-2 rounded-xl bg-brand-50 px-3 py-2 text-xs font-medium text-brand-800">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Processing {processingCount} photo{processingCount === 1 ? '' : 's'}…
          </div>
        )}

        {photos.length > 0 && (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {photos.map((photo, idx) => (
              <div
                key={photo.id}
                className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50"
              >
                <div className="relative aspect-square bg-slate-100">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photo.previewUrl}
                    alt={`Item photo ${idx + 1}`}
                    className="h-full w-full object-cover"
                  />
                  {idx === 0 && (
                    <span className="absolute left-1.5 top-1.5 rounded-md bg-slate-900/75 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                      Cover
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => removePhoto(photo.id)}
                    aria-label={`Remove photo ${idx + 1}`}
                    className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-slate-900/75 text-white transition hover:bg-red-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="flex items-center justify-between px-2 py-1.5 text-[10px] text-slate-600">
                  <span className="truncate">
                    {formatBytes(photo.sizeBytes)}
                    {photo.convertedFromHeic ? ' · HEIC→JPG' : ''}
                  </span>
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => movePhoto(idx, -1)}
                      disabled={idx === 0}
                      aria-label="Move photo left"
                      className="rounded p-0.5 hover:bg-slate-200 disabled:opacity-30"
                    >
                      <ArrowLeft className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => movePhoto(idx, 1)}
                      disabled={idx === photos.length - 1}
                      aria-label="Move photo right"
                      className="rounded p-0.5 hover:bg-slate-200 disabled:opacity-30"
                    >
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Item Details Section */}
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div>
          <label htmlFor="item-label" className="mb-1.5 block text-sm font-semibold text-slate-900">
            Quick Label <span className="font-normal text-slate-400">(optional)</span>
          </label>
          <input
            id="item-label"
            type="text"
            maxLength={120}
            placeholder="e.g., Sony WH-1000XM4 Black"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200"
          />
        </div>

        <div>
          <span className="mb-2 block text-sm font-semibold text-slate-900">Condition</span>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {CONDITION_ORDER.map((cond) => {
              const selected = condition === cond;
              return (
                <button
                  key={cond}
                  type="button"
                  onClick={() => setCondition(cond)}
                  className={`rounded-xl border px-3 py-2.5 text-left text-xs font-semibold transition ${
                    selected
                      ? 'border-brand-600 bg-brand-50 text-brand-800 ring-1 ring-brand-600'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {CONDITION_LABELS[cond]}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label htmlFor="item-quantity" className="mb-1.5 block text-sm font-semibold text-slate-900">
            Quantity
          </label>
          <input
            id="item-quantity"
            type="number"
            inputMode="numeric"
            min={1}
            max={100}
            step={1}
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            className="w-28 rounded-xl border border-slate-300 px-3.5 py-2.5 text-base text-slate-900 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200"
          />
        </div>

        <div>
          <label htmlFor="item-notes" className="mb-1.5 block text-sm font-semibold text-slate-900">
            Inspection Notes
          </label>
          <textarea
            id="item-notes"
            rows={3}
            maxLength={4000}
            placeholder="Scratches, testing status, cosmetic wear, powers on, serial/model tag seen…"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200"
          />
        </div>

        <div>
          <label
            htmlFor="missing-items"
            className="mb-1.5 block text-sm font-semibold text-slate-900"
          >
            Missing Items{' '}
            <span className="font-normal text-slate-400">(leave blank if all parts are included)</span>
          </label>
          <input
            id="missing-items"
            type="text"
            maxLength={2000}
            placeholder="e.g., No original box, missing USB-C cable / manual"
            value={missingItems}
            onChange={(e) => setMissingItems(e.target.value)}
            className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200"
          />
        </div>

        <div>
          <label htmlFor="source-url" className="mb-1.5 block text-sm font-semibold text-slate-900">
            Product Link <span className="font-normal text-slate-400">(optional)</span>
          </label>
          <div className="relative">
            <Link2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              id="source-url"
              type="url"
              inputMode="url"
              placeholder="https://www.amazon.ca/dp/..."
              value={sourceUrl}
              onChange={(e) => setSourceUrl(e.target.value)}
              className="w-full rounded-xl border border-slate-300 py-2.5 pl-10 pr-3.5 text-base text-slate-900 placeholder:text-slate-400 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200"
            />
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Saved as a pending source link for extraction in upcoming phases.
          </p>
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

      {savedNotice && (
        <div className="flex items-center gap-2 rounded-xl border border-brand-200 bg-brand-50 px-3.5 py-3 text-sm font-medium text-brand-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          Saved! Opening item…
        </div>
      )}

      <button
        type="submit"
        disabled={submitting || processingCount > 0 || videoStatus !== null}
        className="flex w-full items-center justify-center gap-2 rounded-2xl bg-brand-600 py-3.5 text-base font-semibold text-white shadow-md transition hover:bg-brand-700 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
      >
        {submitting ? (
          <>
            <Loader2 className="h-5 w-5 animate-spin" />
            Uploading &amp; Saving…
          </>
        ) : (
          'Save Captured Item'
        )}
      </button>
    </form>
  );
}
