export interface ProcessedPhoto {
  id: string;
  file: File;
  previewUrl: string;
  originalName: string;
  originalSizeBytes: number;
  sizeBytes: number;
  width: number;
  height: number;
  convertedFromHeic: boolean;
}

const MAX_LONG_EDGE_PX = 1600;
const INITIAL_JPEG_QUALITY = 0.78;
const TARGET_MAX_BYTES = 450_000;

function isHeicFile(file: File): boolean {
  const type = (file.type || '').toLowerCase();
  const name = file.name.toLowerCase();
  return (
    type === 'image/heic' ||
    type === 'image/heif' ||
    type === 'image/heic-sequence' ||
    type === 'image/heif-sequence' ||
    name.endsWith('.heic') ||
    name.endsWith('.heif')
  );
}

/**
 * Reads JPEG EXIF Orientation tag (0x0112) as fallback when createImageBitmap
 * with imageOrientation: 'from-image' is unavailable.
 */
async function readExifOrientation(blob: Blob): Promise<number> {
  try {
    const buffer = await blob.slice(0, 128 * 1024).arrayBuffer();
    const view = new DataView(buffer);
    if (view.byteLength < 4 || view.getUint16(0, false) !== 0xffd8) {
      return 1;
    }

    let offset = 2;
    while (offset + 4 < view.byteLength) {
      const marker = view.getUint16(offset, false);
      offset += 2;
      if (marker === 0xffe1) {
        // APP1 EXIF segment
        if (offset + 10 > view.byteLength) return 1;
        const exifHeader = view.getUint32(offset + 2, false);
        if (exifHeader !== 0x45786966) return 1; // "Exif"

        const tiffStart = offset + 8;
        const littleEndian = view.getUint16(tiffStart, false) === 0x4949;
        const ifdOffset = view.getUint32(tiffStart + 4, littleEndian);
        const dirStart = tiffStart + ifdOffset;
        if (dirStart + 2 > view.byteLength) return 1;

        const entries = view.getUint16(dirStart, littleEndian);
        for (let i = 0; i < entries; i += 1) {
          const entryOffset = dirStart + 2 + i * 12;
          if (entryOffset + 12 > view.byteLength) break;
          const tag = view.getUint16(entryOffset, littleEndian);
          if (tag === 0x0112) {
            return view.getUint16(entryOffset + 8, littleEndian);
          }
        }
        return 1;
      }

      if ((marker & 0xff00) !== 0xff00) break;
      const segLength = view.getUint16(offset, false);
      if (segLength < 2) break;
      offset += segLength;
    }
  } catch {
    return 1;
  }
  return 1;
}

function loadHtmlImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image.'));
    img.src = url;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Image compression failed.'));
          return;
        }
        resolve(blob);
      },
      'image/jpeg',
      quality
    );
  });
}

function computeTargetDimensions(width: number, height: number): { width: number; height: number } {
  const maxDim = Math.max(width, height);
  if (maxDim <= MAX_LONG_EDGE_PX) {
    return { width, height };
  }
  const scale = MAX_LONG_EDGE_PX / maxDim;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function drawOrientedFallback(
  canvas: HTMLCanvasElement,
  img: HTMLImageElement,
  orientation: number,
  targetW: number,
  targetH: number
) {
  const swap = orientation >= 5 && orientation <= 8;
  canvas.width = swap ? targetH : targetW;
  canvas.height = swap ? targetW : targetH;

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  ctx.save();
  switch (orientation) {
    case 2:
      ctx.transform(-1, 0, 0, 1, targetW, 0);
      break;
    case 3:
      ctx.transform(-1, 0, 0, -1, targetW, targetH);
      break;
    case 4:
      ctx.transform(1, 0, 0, -1, 0, targetH);
      break;
    case 5:
      ctx.transform(0, 1, 1, 0, 0, 0);
      break;
    case 6:
      ctx.transform(0, 1, -1, 0, targetH, 0);
      break;
    case 7:
      ctx.transform(0, -1, -1, 0, targetH, targetW);
      break;
    case 8:
      ctx.transform(0, -1, 1, 0, 0, targetW);
      break;
    default:
      break;
  }

  ctx.drawImage(img, 0, 0, targetW, targetH);
  ctx.restore();
}

/**
 * Converts iPhone HEIC/HEIF photos to JPEG, fixes EXIF rotation so images are
 * upright everywhere, resizes to max 1600px long edge, and compresses to JPEG.
 */
export async function processImageFile(inputFile: File): Promise<ProcessedPhoto> {
  let workingBlob: Blob = inputFile;
  let convertedFromHeic = false;

  if (isHeicFile(inputFile)) {
    const heic2anyModule = await import('heic2any');
    const heic2any = heic2anyModule.default;
    const converted = await heic2any({
      blob: inputFile,
      toType: 'image/jpeg',
      quality: 0.9,
    });
    workingBlob = Array.isArray(converted) ? converted[0] : converted;
    convertedFromHeic = true;
  }

  const canvas = document.createElement('canvas');
  let outputWidth = 0;
  let outputHeight = 0;

  let decodedWithBitmap = false;
  if (typeof createImageBitmap === 'function') {
    try {
      // imageOrientation: 'from-image' bakes EXIF rotation into bitmap pixels
      // without double-rotating on iOS Safari and Chromium.
      const bitmap = await createImageBitmap(workingBlob, {
        imageOrientation: 'from-image',
      });
      const dims = computeTargetDimensions(bitmap.width, bitmap.height);
      canvas.width = dims.width;
      canvas.height = dims.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context unavailable.');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, dims.width, dims.height);
      ctx.drawImage(bitmap, 0, 0, dims.width, dims.height);
      bitmap.close();
      outputWidth = dims.width;
      outputHeight = dims.height;
      decodedWithBitmap = true;
    } catch {
      decodedWithBitmap = false;
    }
  }

  if (!decodedWithBitmap) {
    const objectUrl = URL.createObjectURL(workingBlob);
    try {
      const [img, orientation] = await Promise.all([
        loadHtmlImage(objectUrl),
        convertedFromHeic ? Promise.resolve(1) : readExifOrientation(workingBlob),
      ]);
      const dims = computeTargetDimensions(img.naturalWidth || img.width, img.naturalHeight || img.height);
      drawOrientedFallback(canvas, img, orientation, dims.width, dims.height);
      outputWidth = canvas.width;
      outputHeight = canvas.height;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  let quality = INITIAL_JPEG_QUALITY;
  let compressedBlob = await canvasToBlob(canvas, quality);

  while (compressedBlob.size > TARGET_MAX_BYTES && quality > 0.52) {
    quality = Math.max(0.5, quality - 0.1);
    compressedBlob = await canvasToBlob(canvas, quality);
  }

  const baseName = inputFile.name.replace(/\.(heic|heif|avif|png|webp|jpeg|jpg)$/i, '') || 'photo';
  const file = new File([compressedBlob], `${baseName}.jpg`, {
    type: 'image/jpeg',
    lastModified: Date.now(),
  });

  return {
    id: crypto.randomUUID(),
    file,
    previewUrl: URL.createObjectURL(file),
    originalName: inputFile.name,
    originalSizeBytes: inputFile.size,
    sizeBytes: file.size,
    width: outputWidth,
    height: outputHeight,
    convertedFromHeic,
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
