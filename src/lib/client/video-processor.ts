/**
 * Prepares a phone video for storage and eBay: always an H.264 MP4 under the
 * storage limit. iPhones record MOV (often HEVC), which eBay does not accept.
 * Everything happens on the device.
 */

export const MAX_VIDEO_SECONDS = 180;
const TARGET_BYTES = 45 * 1024 * 1024; // Leaves headroom under the 50 MB storage limit
const MAX_LONG_EDGE_PX = 1280;
const MAX_BITS_PER_SECOND = 5_000_000;
const AUDIO_BITS_PER_SECOND = 192_000;

export interface ProcessedVideo {
  id: string;
  file: File;
  previewUrl: string;
  originalName: string;
}

export async function processVideoFile(
  input: File,
  onProgress?: (fraction: number) => void
): Promise<ProcessedVideo> {
  // Loaded only when a video is picked, so the rest of the app stays small.
  const { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output } =
    await import('mediabunny');

  const source = new Input({ formats: ALL_FORMATS, source: new BlobSource(input) });
  try {
    const track = await source.getPrimaryVideoTrack().catch(() => null);
    if (!track) throw new Error('This file is not a video FlipDesk can read.');

    const seconds = await source.computeDuration();
    if (seconds > MAX_VIDEO_SECONDS) {
      throw new Error(`Keep videos under ${MAX_VIDEO_SECONDS / 60} minutes.`);
    }

    // Already H.264 and small enough: only the container changes, with no quality loss.
    const reencode = (await track.getCodec()) !== 'avc' || input.size > TARGET_BYTES;
    const [width, height] = await Promise.all([track.getDisplayWidth(), track.getDisplayHeight()]);
    const scale = Math.min(1, MAX_LONG_EDGE_PX / Math.max(width, height));
    const even = (n: number) => Math.max(2, Math.round((n * scale) / 2) * 2);
    const bitrate = Math.min(
      MAX_BITS_PER_SECOND,
      Math.floor((TARGET_BYTES * 8 * 0.9) / Math.max(1, seconds)) - AUDIO_BITS_PER_SECOND
    );

    const target = new BufferTarget();
    const conversion = await Conversion.init({
      input: source,
      output: new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target }),
      tracks: 'primary',
      video: reencode
        ? {
            codec: 'avc',
            width: even(width),
            height: even(height),
            fit: 'fill',
            bitrate,
            forceTranscode: true,
            allowTransformationMetadata: false,
          }
        : {},
      showWarnings: false,
    });
    if (!conversion.isValid || !conversion.utilizedTracks.some((t) => t.type === 'video')) {
      throw new Error(
        'This phone cannot convert that video. On iPhone, set Settings > Camera > Formats to "Most Compatible" and record it again.'
      );
    }
    if (onProgress) conversion.onProgress = (fraction) => onProgress(fraction);
    await conversion.execute();
    if (!target.buffer) throw new Error('The video could not be converted.');

    const baseName = input.name.replace(/\.[^.]+$/, '') || 'video';
    const file = new File([target.buffer], `${baseName}.mp4`, { type: 'video/mp4' });
    return {
      id: crypto.randomUUID(),
      file,
      previewUrl: URL.createObjectURL(file),
      originalName: input.name,
    };
  } finally {
    source.dispose();
  }
}
