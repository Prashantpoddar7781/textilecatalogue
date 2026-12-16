import { TextileDesign } from '../types';
import { API_BASE_URL } from './api';

export function isUsableImageSrc(value?: string | null): boolean {
  if (!value) return false;
  return value.startsWith('http') || value.startsWith('data:') || value.startsWith('blob:');
}

export function designThumbSrc(design: Pick<TextileDesign, 'id' | 'image'> & { imageThumb?: string }): string {
  if (isUsableImageSrc(design.imageThumb)) return design.imageThumb as string;
  if (isUsableImageSrc(design.image)) return design.image;
  return `${API_BASE_URL}/designs/${design.id}/media/thumb`;
}

export function designFullSrc(design: Pick<TextileDesign, 'id' | 'image'> & { imageFull?: string; imageThumb?: string }): string {
  if (isUsableImageSrc(design.imageFull) && design.imageFull !== design.imageThumb) {
    return design.imageFull as string;
  }
  const image = design.image || '';
  if (image.startsWith('data:')) return image;
  if (image.startsWith('http') && image !== design.imageThumb) return image;
  if (design.id) return `${API_BASE_URL}/designs/${design.id}/media/full?proxy=1`;
  return image.startsWith('http') ? image : '';
}

const shareObjectUrls = new Map<string, Promise<string>>();
const retainedShareUrls = new Set<string>();

export function isRetainedShareUrl(url: string) {
  return retainedShareUrls.has(url);
}

export interface ShareImageLoadOptions {
  /** Ask the API to fit the photo to this longest edge before it reaches the phone. */
  maxEdge?: number;
  /** Do not fall through to the full-size photo when the given image fails. */
  thumbOnly?: boolean;
}

function shareImageKey(src: string, designId: string | undefined, opts?: ShareImageLoadOptions) {
  return `${designId || ''}|${src}|${opts?.maxEdge || 0}|${opts?.thumbOnly ? 't' : 'f'}`;
}

function withMaxEdge(url: string, maxEdge?: number) {
  if (!maxEdge) return url;
  return `${url}${url.includes('?') ? '&' : '?'}max=${maxEdge}`;
}

/**
 * Load an image into a canvas-safe HTMLImageElement.
 * Uses a same-origin blob URL so Android WebView WhatsApp share is not blocked by R2 CORS/cache.
 */
export async function loadImageForCanvas(src: string, designId?: string, opts?: ShareImageLoadOptions): Promise<HTMLImageElement> {
  const objectUrl = await fetchShareImageObjectUrl(src, designId, opts);
  try {
    return await decodeImageElement(objectUrl);
  } catch (error) {
    if (objectUrl.startsWith('blob:')) {
      retainedShareUrls.delete(objectUrl);
      URL.revokeObjectURL(objectUrl);
      shareObjectUrls.delete(shareImageKey(src, designId, opts));
    }
    throw error;
  }
}

async function fetchShareImageObjectUrl(src: string, designId?: string, opts?: ShareImageLoadOptions): Promise<string> {
  if (src.startsWith('data:') || src.startsWith('blob:')) return src;
  const key = shareImageKey(src, designId, opts);
  const cached = shareObjectUrls.get(key);
  if (cached) return cached;
  const pending = fetchShareImageUncached(src, designId, opts).then((url) => {
    if (url.startsWith('blob:')) retainedShareUrls.add(url);
    return url;
  });
  shareObjectUrls.set(key, pending);
  try {
    return await pending;
  } catch (error) {
    shareObjectUrls.delete(key);
    throw error;
  }
}

async function fetchShareImageUncached(src: string, designId?: string, opts?: ShareImageLoadOptions): Promise<string> {
  if (src.startsWith('data:') || src.startsWith('blob:')) return src;
  if (!src && !designId) throw new Error('Missing image source');

  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('auth_token') : null;
  const headers: HeadersInit = token ? { Authorization: `Bearer ${token}` } : {};
  const maxEdge = opts?.maxEdge;

  const candidates: string[] = [];
  if (/^https?:\/\//i.test(src)) {
    const alreadyProxied = /\/designs\/(?:media-proxy|[^/]+\/media\/(?:full|thumb))/i.test(src);
    const proxied = alreadyProxied
      ? src
      : `${API_BASE_URL}/designs/media-proxy?url=${encodeURIComponent(src)}`;
    candidates.push(withMaxEdge(proxied, maxEdge));
  }
  if (designId && !opts?.thumbOnly) {
    candidates.push(withMaxEdge(`${API_BASE_URL}/designs/${designId}/media/full?proxy=1`, maxEdge));
  }
  if (!maxEdge) candidates.push(src);

  let lastError: Error | null = null;
  for (const url of candidates) {
    try {
      const response = await fetch(url, {
        headers,
        mode: 'cors',
        cache: 'default',
        credentials: 'omit'
      });
      if (!response.ok) {
        lastError = new Error(`Image fetch failed (${response.status})`);
        continue;
      }
      const blob = await response.blob();
      if (!blob || blob.size < 32) {
        lastError = new Error('Empty image response');
        continue;
      }
      return URL.createObjectURL(blob);
    } catch (error: any) {
      lastError = error instanceof Error ? error : new Error(String(error?.message || error));
    }
  }
  throw lastError || new Error('Could not load image for sharing');
}

function decodeImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    // blob:/data: URLs must not set crossOrigin or some WebViews fail to decode.
    if (/^https?:\/\//i.test(src)) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image source failed to load'));
    img.src = src;
  });
}

/** JPEG data URL, letterboxed to a 3:4 card, ready to embed in the order-form PDF. */
export async function imageSrcToJpegDataUrl(
  src?: string | null,
  designId?: string | null,
  opts?: ShareImageLoadOptions
): Promise<string | null> {
  const raw = String(src || '');
  if (!raw && !designId) return null;
  let objectUrl = '';
  try {
    objectUrl = await fetchShareImageObjectUrl(raw, designId || undefined, {
      maxEdge: opts?.maxEdge,
      thumbOnly: opts?.thumbOnly ?? Boolean(raw)
    });
    const img = await decodeImageElement(objectUrl);
    const boxW = 360;
    const boxH = 480;
    const canvas = document.createElement('canvas');
    canvas.width = boxW;
    canvas.height = boxH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return raw.startsWith('data:image') ? raw : null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, boxW, boxH);
    const width = img.naturalWidth || img.width || 1;
    const height = img.naturalHeight || img.height || 1;
    const scale = Math.min(boxW / width, boxH / height);
    const dw = width * scale;
    const dh = height * scale;
    ctx.drawImage(img, (boxW - dw) / 2, (boxH - dh) / 2, dw, dh);
    return canvas.toDataURL('image/jpeg', 0.85);
  } catch {
    return raw.startsWith('data:image') ? raw : null;
  } finally {
    if (objectUrl.startsWith('blob:') && !retainedShareUrls.has(objectUrl)) URL.revokeObjectURL(objectUrl);
  }
}
