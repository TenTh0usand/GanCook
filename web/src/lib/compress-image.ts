export type CompressPreset = 'photo' | 'dish' | 'avatar';

export interface CompressOptions {
  maxSide?: number;
  maxBytes?: number;
  preset?: CompressPreset;
  /**
   * Preserve Android Motion Photos (embedded MP4 tail) untouched by skipping Canvas re-encoding.
   * Defaults to `true`. Set to `false` only when the caller explicitly requires static output (e.g. avatar crop).
   */
  preserveMotionPhoto?: boolean;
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

const IMAGE_ONLY_BMFF_BRANDS = new Set([
  'heic',
  'heix',
  'hevc',
  'hevx',
  'mif1',
  'msf1',
  'avif',
  'avis',
]);

function findPrimaryJpegEnd(buf: Uint8Array): number {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return -1;
  let pos = 2;
  let sawSos = false;

  while (pos + 1 < buf.length) {
    if (buf[pos] !== 0xff) break;
    while (pos < buf.length && buf[pos] === 0xff) pos++;
    if (pos >= buf.length) return -1;
    const marker = buf[pos++];
    if (marker === 0xd9) return pos;
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) {
      continue;
    }
    if (marker === 0xda) {
      if (pos + 2 > buf.length) return -1;
      const sosLen = (buf[pos] << 8) | buf[pos + 1];
      if (sosLen < 2 || pos + sosLen > buf.length) return -1;
      pos += sosLen;
      sawSos = true;
      break;
    }
    if (pos + 2 > buf.length) return -1;
    const segLen = (buf[pos] << 8) | buf[pos + 1];
    if (segLen < 2 || pos + segLen > buf.length) break;
    pos += segLen;
  }

  if (sawSos) {
    while (pos + 1 < buf.length) {
      if (buf[pos] === 0xff) {
        const next = buf[pos + 1];
        if (next === 0xd9) return pos + 2;
        if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
          pos += 2;
          continue;
        }
        if (next === 0xff) {
          pos += 1;
          continue;
        }
        if (
          next === 0xc4 ||
          next === 0xda ||
          next === 0xdb ||
          next === 0xdd ||
          next === 0xfe ||
          (next >= 0xe0 && next <= 0xef)
        ) {
          if (pos + 4 <= buf.length) {
            const segLen = (buf[pos + 2] << 8) | buf[pos + 3];
            if (segLen >= 2 && pos + 2 + segLen <= buf.length) {
              pos += 2 + segLen;
              continue;
            }
          }
        }
      }
      pos += 1;
    }
  }

  for (let i = 2; i + 1 < buf.length; i++) {
    if (buf[i] === 0xff && buf[i + 1] === 0xd9) return i + 2;
  }
  return -1;
}

function hasEmbeddedVideoFtypAfterEoi(buf: Uint8Array): boolean {
  const start = findPrimaryJpegEnd(buf);
  if (start < 32 || start + 12 > buf.length) return false;
  for (let i = start; i + 12 <= buf.length; i++) {
    if (
      buf[i + 4] === 0x66 && // f
      buf[i + 5] === 0x74 && // t
      buf[i + 6] === 0x79 && // y
      buf[i + 7] === 0x70 // p
    ) {
      const boxSize =
        ((buf[i] << 24) | (buf[i + 1] << 16) | (buf[i + 2] << 8) | buf[i + 3]) >>> 0;
      if (boxSize < 12 || boxSize > 64 || i + boxSize > buf.length) continue;
      const brand = String.fromCharCode(buf[i + 8], buf[i + 9], buf[i + 10], buf[i + 11]);
      if (IMAGE_ONLY_BMFF_BRANDS.has(brand)) continue;
      if (/^[A-Za-z0-9 _-]{4}$/.test(brand)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Returns true if the file is a HEIC/HEIF/AVIF container not decoded by the server `image` crate.
 */
export function isUnsupportedContainerImage(file: File): boolean {
  const type = file.type.toLowerCase();
  const ext = file.name.includes('.') ? file.name.split('.').pop()?.toLowerCase() ?? '' : '';
  return (
    /^(heic|heif|avif)$/.test(ext) ||
    type === 'image/heic' ||
    type === 'image/heif' ||
    type === 'image/avif'
  );
}

/**
 * Attempt to transcode a browser-decodable still (e.g. HEIC on Safari) to JPEG client-side.
 * Returns null when the current browser cannot decode it so the caller can show a zero-request error.
 */
export async function tryTranscodeStillToJpeg(file: File): Promise<File | null> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null;
  try {
    const bitmap = await createImageBitmap(file);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(bitmap, 0, 0);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((res) => resolve(res), 'image/jpeg', 0.92),
      );
      if (!blob || !blob.size) return null;
      const base = stripExt(file.name) || 'photo';
      return new File([blob], `${base}.jpg`, {
        type: 'image/jpeg',
        lastModified: file.lastModified || Date.now(),
      });
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}

/**
 * Detect whether a JPEG file is an Android Motion Photo (Pixel / Xiaomi / Samsung / Huawei / OPPO / vivo)
 * carrying an embedded MP4 tail (via XMP, vendor markers such as Samsung `MotionPhoto_Data`/`SEFT`
 * or Huawei `LIVE_`, or an ISO BMFF `ftyp` video box after primary JPEG EOI `FF D9`).
 * If true, Canvas re-encoding must be skipped so the server can extract both cover + video.
 */
export async function isAndroidMotionPhoto(file: File): Promise<boolean> {
  if (file.size < 128 || file.size > 35 * 1024 * 1024) return false;
  const lowerName = file.name.toLowerCase();
  const isJpegLike =
    file.type === 'image/jpeg' ||
    file.type === '' ||
    file.type === 'application/octet-stream' ||
    lowerName.endsWith('.jpg') ||
    lowerName.endsWith('.jpeg');
  if (!isJpegLike) return false;

  try {
    const decoder = new TextDecoder('latin1');
    const headLen = Math.min(file.size, 256 * 1024);
    const headBuf = new Uint8Array(await file.slice(0, headLen).arrayBuffer());
    if (headBuf.length < 4 || headBuf[0] !== 0xff || headBuf[1] !== 0xd8) {
      return false;
    }
    const headLower = decoder.decode(headBuf).toLowerCase();
    if (
      headLower.includes('microvideooffset') ||
      (headLower.includes('motionphoto') &&
        (headLower.includes('video/mp4') ||
          headLower.includes('video/quicktime') ||
          headLower.includes('item:length') ||
          headLower.includes('length=') ||
          headLower.includes('length>')))
    ) {
      return true;
    }

    // Fast tail 64KB scan for Samsung `MotionPhoto_Data`/`SEFT` and Huawei `LIVE_`/`hwlive`
    const tailStart = Math.max(0, file.size - 64 * 1024);
    const tailBuf =
      tailStart === 0
        ? headBuf
        : new Uint8Array(await file.slice(tailStart, file.size).arrayBuffer());
    const tailText = decoder.decode(tailBuf);
    if (
      tailText.includes('MotionPhoto_Data') ||
      tailText.includes('SEFT') ||
      tailText.includes('LIVE_') ||
      tailText.includes('hwlive')
    ) {
      // Confirm there is an actual embedded MP4 box after primary EOI to avoid false positives
      const fullBuf =
        file.size <= headBuf.length
          ? headBuf
          : new Uint8Array(await file.arrayBuffer());
      return hasEmbeddedVideoFtypAfterEoi(fullBuf);
    }

    // Fallback: inspect primary JPEG EOI -> trailing ISO BMFF `ftyp` video box
    // (covers Xiaomi Ultra HDR GainMap + MotionPhoto and vendor-padded Motion Photos)
    const fullBuf =
      file.size <= headBuf.length
        ? headBuf
        : new Uint8Array(await file.arrayBuffer());
    return hasEmbeddedVideoFtypAfterEoi(fullBuf);
  } catch {
    return false;
  }
}

/**
 * Single unified client image compressor.
 * - <= 2MB, maxSide 2048px (photos) or 1280px (dishes & avatars)
 * - WebP with automatic JPEG fallback
 * - Preserves SVG files and Android Motion Photos (embedded MP4) untouched by default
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
  const preserveMotionPhoto = options.preserveMotionPhoto ?? true;

  // Keep SVG illustrations untouched
  if (
    file.type === 'image/svg+xml' ||
    file.name.toLowerCase().endsWith('.svg')
  ) {
    return file;
  }

  // Keep Android Motion Photos untouched unless caller explicitly requests static output
  if (preserveMotionPhoto && (await isAndroidMotionPhoto(file))) {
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
