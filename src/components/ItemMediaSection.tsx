'use client';

import { useRef, useState, type ChangeEvent } from 'react';
import { Camera, ImageOff, ImagePlus, Loader2, Share2, Trash2, Video } from 'lucide-react';
import { formatBytes, processImageFile } from '@/lib/client/image-processor';
import { uploadItemMedia } from '@/lib/client/media-upload';
import { processVideoFile } from '@/lib/client/video-processor';
import type { PhotoView, VideoView } from '@/types/database';

interface ItemMediaSectionProps {
  itemId: string;
  title: string;
  photos: PhotoView[];
  videos: VideoView[];
  hasAmazonFallback: boolean;
  onUpdated: () => Promise<void>;
  onError: (msg: string) => void;
}

const IMAGE_TYPES = 'image/*,.heic,.heif,.avif';
const BUTTON =
  'flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50';

/** An item's own photos and videos: add from the camera or library, remove, share. */
export function ItemMediaSection({
  itemId,
  title,
  photos,
  videos,
  hasAmazonFallback,
  onUpdated,
  onError,
}: ItemMediaSectionProps) {
  const takePhoto = useRef<HTMLInputElement>(null);
  const pickPhoto = useRef<HTMLInputElement>(null);
  const takeVideo = useRef<HTMLInputElement>(null);
  const pickVideo = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [readyVideo, setReadyVideo] = useState<{ id: string; file: File } | null>(null);

  async function addFiles(e: ChangeEvent<HTMLInputElement>, kind: 'photo' | 'video') {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    const failures: string[] = [];
    for (const [i, file] of files.entries()) {
      const name = files.length > 1 ? `${kind} ${i + 1} of ${files.length}` : kind;
      const percent = (step: string) => (f: number) =>
        setBusy(`${step} ${name}… ${Math.round(f * 100)}%`);
      setBusy(`Preparing ${name}…`);
      try {
        const media =
          kind === 'photo'
            ? await processImageFile(file)
            : await processVideoFile(file, percent('Converting'));
        URL.revokeObjectURL(media.previewUrl);
        await uploadItemMedia(itemId, kind, media, percent('Uploading'));
      } catch (err) {
        failures.push(err instanceof Error ? err.message : `Could not add ${name}.`);
      }
    }
    await onUpdated().catch(() => undefined);
    if (failures.length > 0) onError([...new Set(failures)].join(' '));
    setBusy(null);
  }

  async function remove(id: string, kind: 'photo' | 'video') {
    if (!window.confirm(`Remove this ${kind} from FlipDesk? This cannot be undone.`)) return;
    setBusy(`Removing ${kind}…`);
    try {
      const res = await fetch(
        `/api/items/${encodeURIComponent(itemId)}/media?source_id=${encodeURIComponent(id)}`,
        { method: 'DELETE' }
      );
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? `Could not remove the ${kind}.`);
      await onUpdated();
    } catch (err) {
      onError(err instanceof Error ? err.message : `Could not remove the ${kind}.`);
    } finally {
      setBusy(null);
    }
  }

  async function shareVideo(video: VideoView) {
    let file = readyVideo?.id === video.id ? readyVideo.file : null;
    try {
      if (!file) {
        setBusy('Loading video…');
        const res = await fetch(video.signedUrl);
        if (!res.ok) throw new Error('Could not load the video. Refresh the page and try again.');
        file = new File([await res.blob()], 'flipdesk-video.mp4', { type: 'video/mp4' });
        setReadyVideo({ id: video.id, file });
      }
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] });
      } else {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(file);
        link.download = file.name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 2000);
      }
    } catch (err) {
      // iOS allows sharing only right after a tap; the loaded file is ready for the next one.
      const name = err instanceof Error ? err.name : '';
      if (name !== 'AbortError' && name !== 'NotAllowedError') {
        onError(err instanceof Error ? err.message : 'Could not share the video.');
      }
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <h2 className="text-sm font-semibold text-slate-900">
        Your Private Photos ({photos.length}) &amp; Videos ({videos.length})
      </h2>

      <input ref={takePhoto} type="file" accept={IMAGE_TYPES} capture="environment" aria-label="Take photo file" onChange={(e) => void addFiles(e, 'photo')} className="hidden" />
      <input ref={pickPhoto} type="file" accept={IMAGE_TYPES} multiple aria-label="Choose photo files" onChange={(e) => void addFiles(e, 'photo')} className="hidden" />
      <input ref={takeVideo} type="file" accept="video/*" capture="environment" aria-label="Record video file" onChange={(e) => void addFiles(e, 'video')} className="hidden" />
      <input ref={pickVideo} type="file" accept="video/*" aria-label="Choose video file" onChange={(e) => void addFiles(e, 'video')} className="hidden" />
      <div className="grid grid-cols-2 gap-2">
        <button type="button" disabled={busy !== null} onClick={() => takePhoto.current?.click()} className={BUTTON}>
          <Camera className="h-4 w-4" /> Take Photo
        </button>
        <button type="button" disabled={busy !== null} onClick={() => pickPhoto.current?.click()} className={BUTTON}>
          <ImagePlus className="h-4 w-4" /> Choose Photos
        </button>
        <button type="button" disabled={busy !== null} onClick={() => takeVideo.current?.click()} className={BUTTON}>
          <Video className="h-4 w-4" /> Record Video
        </button>
        <button type="button" disabled={busy !== null} onClick={() => pickVideo.current?.click()} className={BUTTON}>
          <ImagePlus className="h-4 w-4" /> Choose Video
        </button>
      </div>

      {busy && (
        <p role="status" className="flex items-center gap-2 rounded-xl bg-brand-50 px-3 py-2 text-xs font-medium text-brand-800">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
          {busy} Keep this page open.
        </p>
      )}

      {photos.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl bg-slate-50 py-8 text-xs text-slate-400">
          <ImageOff className="mb-1.5 h-5 w-5" />
          No personal photos uploaded
          {hasAmazonFallback && (
            <span className="mt-1 text-amber-700">
              Amazon reference photos will be used as fallback in Listings.
            </span>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {photos.map((photo, idx) => (
            <div key={photo.id} className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
              <a href={photo.signedUrl} target="_blank" rel="noopener noreferrer" className="block aspect-square bg-slate-100">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photo.signedUrl} alt={`${title} photo ${idx + 1}`} className="h-full w-full object-cover" />
              </a>
              <div className="flex items-center justify-between px-2 py-1 text-[10px] text-slate-500">
                <span>
                  {idx === 0 ? 'Cover' : `Photo ${idx + 1}`}
                  {typeof photo.metadata.sizeBytes === 'number' && ` · ${formatBytes(photo.metadata.sizeBytes)}`}
                </span>
                <button type="button" disabled={busy !== null} onClick={() => void remove(photo.id, 'photo')} aria-label={`Remove photo ${idx + 1}`} className="rounded p-1.5 text-red-600 hover:bg-red-50 disabled:opacity-50">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {videos.map((video, idx) => (
        <div key={video.id} className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
          <video src={`${video.signedUrl}#t=0.1`} controls playsInline preload="metadata" aria-label={`${title} video ${idx + 1}`} className="max-h-80 w-full bg-black" />
          <div className="flex items-center justify-between gap-2 px-2 py-1 text-[11px] text-slate-600">
            <span>
              Video {idx + 1}
              {idx === 0 && ' · used on eBay'}
              {video.sizeBytes !== null && ` · ${formatBytes(video.sizeBytes)}`}
            </span>
            <span className="flex items-center gap-1">
              <button type="button" disabled={busy !== null} onClick={() => void shareVideo(video)} className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white px-2.5 py-1 font-semibold disabled:opacity-50">
                <Share2 className="h-3 w-3" />
                {readyVideo?.id === video.id ? 'Ready: tap to share' : 'Save / Share'}
              </button>
              <button type="button" disabled={busy !== null} onClick={() => void remove(video.id, 'video')} aria-label={`Remove video ${idx + 1}`} className="rounded p-1.5 text-red-600 hover:bg-red-50 disabled:opacity-50">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </span>
          </div>
        </div>
      ))}
    </section>
  );
}
