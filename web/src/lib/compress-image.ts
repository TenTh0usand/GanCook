export type CompressPreset = 'photo' | 'dish' | 'avatar';

export interface CompressOptions {
  maxSide?: number;
  maxBytes?: number;
  preset?: CompressPreset;
}

const PRESET_DEFAULTS: Record<CompressPreset, { maxSide: number; maxBytes: number }> = {
  photo: { maxSide: 2048, maxBytes: 2 * 1024 * 1024 },
  dish: { maxSide: 1280, maxBytes: 1.5 * 1024 * 1024 },
  avatar: { maxSide: 1280, maxBytes: 1 * 1024 * 1024 },
};

let webpSupportedCache: boolean | null = null;

function supportsWebpEncode(): boolean {
  if (webpSupportedCache !== null) return webpSupportedCache;
  try {
    const c = document.createElement('canvas');
    c.width = 2;
    c.height = 2;
    webpSupportedCache = c.toDataURL('image/webp').startsWith('data:image/webp');
  } catch {
    webpSupportedCache = false;
  }
  return webpSupportedCache;
}

async function yieldToMain(): Promise<void> {
  const sched = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (sched?.yield) {
    await sched.yield();
  }
}

async function decodeImage(file: File): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fall back to HTMLImageElement
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('IMAGE_DECODE_FAILED'));
      el.src = url;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => URL.revokeObjectURL(url),
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mime, quality);
  });
}

function stripExt(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(0, idx) : name || 'image';
}

/**
 * Detect whether a JPEG file is an Android Motion Photo (Pixel / Xiaomi / Samsung / OPPO)
 * carrying an embedded MP4 tail referenced by XMP `MicroVideoOffset` or `MotionPhoto`.
 * If true, Canvas re-encoding must be skipped so the server can extract both cover + video.
 */
export async function isAndroidMotionPhoto(file: File): Promise<boolean> {
  if (file.size < 64) return false;
  const lowerName = file.name.toLowerCase();
  const isJpegLike =
    file.type === 'image/jpeg' ||
    file.type === '' ||
    lowerName.endsWith('.jpg') ||
    lowerName.endsWith('.jpeg');
  if (!isJpegLike) return false;

  try {
    const headLen = Math.min(file.size, 256 * 1024);
    const buf = new Uint8Array(await file.slice(0, headLen).arrayBuffer());
    if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
      return false;
    }
    const text = new TextDecoder('latin1').decode(buf);
    return (
      text.includes('MicroVideoOffset') ||
      (text.includes('MotionPhoto') && (text.includes('video/mp4') || text.includes('Item:Length')))
    );
  } catch {
    return false;
  }
}

/**
 * Single unified client image compressor.
 * - <= 2MB, maxSide 2048px (photos) or 1280px (dishes & avatars)
 * - WebP with automatic JPEG fallback
 * - Preserves SVG files and Android Motion Photos (embedded MP4) untouched
 * - Accepts empty file.type from Mobile Chrome
 * - Never calls crypto.randomUUID() (plain HTTP LAN safe)
 */
export async function compressImage(
  file: File,
  options: CompressOptions = {},
): Promise<File> {
  const preset = options.preset ?? 'photo';
  const defaults = PRESET_DEFAULTS[preset];
  const maxSide = options.maxSide ?? defaults.maxSide;
  const maxBytes = options.maxBytes ?? defaults.maxBytes;

  // Keep SVG illustrations untouched
  if (
    file.type === 'image/svg+xml' ||
    file.name.toLowerCase().endsWith('.svg')
  ) {
    return file;
  }

  // Keep Android Motion Photos untouched so server-side zero-FFmpeg splitter extracts the MP4
  if (await isAndroidMotionPhoto(file)) {
    return file;
  }

  // Keep tiny animated GIFs untouched if already well under limit
  if (file.type === 'image/gif' && file.size <= maxBytes) {
    return file;
  }

  let decoded: Awaited<ReturnType<typeof decodeImage>>;
  try {
    decoded = await decodeImage(file);
  } catch {
    // If browser cannot decode (e.g. HEIC on desktop), let server validate/handle
    return file;
  }

  try {
    const { source, width, height } = decoded;
    if (!width || !height) return file;

    // Already small enough in both dimensions and bytes
    const longest = Math.max(width, height);
    if (
      longest <= maxSide &&
      file.size <= maxBytes &&
      (file.type === 'image/webp' || file.type === 'image/jpeg')
    ) {
      return file;
    }

    const useWebp = supportsWebpEncode();
    const mime = useWebp ? 'image/webp' : 'image/jpeg';
    const ext = useWebp ? 'webp' : 'jpg';

    let scale = longest > maxSide ? maxSide / longest : 1;
    const qualities = [0.86, 0.78, 0.7, 0.6, 0.5];
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;

    let bestBlob: Blob | null = null;

    for (let round = 0; round < 5; round++) {
      const targetW = Math.max(1, Math.round(width * scale));
      const targetH = Math.max(1, Math.round(height * scale));
      canvas.width = targetW;
      canvas.height = targetH;
      ctx.clearRect(0, 0, targetW, targetH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(source, 0, 0, targetW, targetH);

      for (const q of qualities) {
        const blob = await canvasToBlob(canvas, mime, q);
        if (!blob) continue;
        if (!bestBlob || blob.size < bestBlob.size) {
          bestBlob = blob;
        }
        if (blob.size <= maxBytes) {
          return new File([blob], `${stripExt(file.name)}.${ext}`, {
            type: mime,
            lastModified: Date.now(),
          });
        }
        await yieldToMain();
      }
      scale *= 0.8;
    }

    if (bestBlob && (bestBlob.size < file.size || longest > maxSide)) {
      return new File([bestBlob], `${stripExt(file.name)}.${ext}`, {
        type: mime,
        lastModified: Date.now(),
      });
    }
    return file;
  } finally {
    decoded.cleanup();
  }
}
