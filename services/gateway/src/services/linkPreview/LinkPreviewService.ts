import type { LinkPreviewCache } from './linkPreviewCache';
import { decodeHtml, extractPageMetadata } from './openGraph';
import { encodePreviewImage, type PreviewImage } from './previewImage';
import { createPreviewSlots } from './previewSlots';
import { webUrlOf } from './publicTarget';
import { abandonedBy, createSafeFetch, type SafeFetch } from './safeFetch';

export type LinkPreview = {
  readonly title: string | null;
  readonly description: string | null;
  readonly siteName: string | null;
  readonly image: PreviewImage | null;
};

export type LinkPreviewReader = {
  readonly preview: (accountId: string, url: URL) => Promise<LinkPreview | null>;
};

export type LinkPreviewServiceDeps = {
  readonly cache: LinkPreviewCache;
  readonly safeFetch?: SafeFetch;
  readonly deadlineMs?: number;
};

export const MAX_HTML_BYTES = 512 * 1024;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const DEADLINE_MS = 6_000;
const PREVIEW_SLOTS = { total: 8, perAccount: 2, maxWaiting: 200 } as const;
const TRANSCODE_SLOTS = { total: 2, perAccount: 1, maxWaiting: 8 } as const;

/** `settled` : le site a répondu. Une place refusée ou un délai dépassé ne dit rien de lui, et ne se retient pas. */
type Read<T> = { readonly value: T; readonly settled: boolean };

const isHtml = (contentType: string): boolean => contentType === 'text/html' || contentType === 'application/xhtml+xml';
const isImage = (contentType: string): boolean => contentType.startsWith('image/') && !contentType.includes('svg');

/** L'image d'une page lue en https se demande en https, même quand le site l'annonce en http. */
export function imageTargetOf(raw: string, page: URL): URL | null {
  const target = webUrlOf(raw, page.href);
  if (target !== null && page.protocol === 'https:' && target.protocol === 'http:') target.protocol = 'https:';
  return target;
}

export function createLinkPreviewService(deps: LinkPreviewServiceDeps): LinkPreviewReader {
  const safeFetch = deps.safeFetch ?? createSafeFetch();
  const deadlineMs = deps.deadlineMs ?? DEADLINE_MS;
  const previews = createPreviewSlots(PREVIEW_SLOTS);
  const transcodes = createPreviewSlots(TRANSCODE_SLOTS);
  const inFlight = new Map<string, Promise<LinkPreview | null>>();

  const loadImage = async (accountId: string, target: URL, signal: AbortSignal): Promise<Read<PreviewImage | null>> => {
    const fetched = await safeFetch({
      url: target,
      accept: 'image/jpeg, image/png, image/webp, image/gif',
      isAcceptedType: isImage,
      maxBytes: MAX_IMAGE_BYTES,
      overflow: 'refuse',
      signal,
    });
    if (fetched === null) return { value: null, settled: true };
    const encoded = await transcodes.run(accountId, signal, async () => ({ value: await encodePreviewImage(fetched.body, signal), settled: true }));
    return encoded ?? { value: null, settled: false };
  };

  const load = async (accountId: string, url: URL, signal: AbortSignal): Promise<Read<LinkPreview | null>> => {
    const page = await safeFetch({
      url,
      accept: 'text/html, application/xhtml+xml',
      isAcceptedType: isHtml,
      maxBytes: MAX_HTML_BYTES,
      overflow: 'truncate',
      stopAfter: '</head',
      signal,
    });
    if (page === null) return { value: null, settled: !signal.aborted };
    const { imageUrl, ...texts } = extractPageMetadata(decodeHtml(page.body, page.contentType));
    const target = imageUrl === null ? null : imageTargetOf(imageUrl, page.url);
    const unanswered = { value: null, settled: true } as const;
    const image = target === null ? unanswered : await Promise.race([loadImage(accountId, target, signal), abandonedBy(signal)]).catch(() => unanswered);
    const value = texts.title === null && texts.description === null && image.value === null ? null : { ...texts, image: image.value };
    return { value, settled: image.value !== null || (image.settled && !signal.aborted) };
  };

  const loadAndRemember = async (accountId: string, url: URL): Promise<LinkPreview | null> => {
    const cached = await deps.cache.read(url);
    if (cached !== undefined) return cached;
    const signal = AbortSignal.timeout(deadlineMs);
    const outcome = await previews.run(accountId, signal, () => load(accountId, url, signal));
    if (outcome === null) return null;
    if (outcome.settled) await deps.cache.write(url, outcome.value);
    return outcome.value;
  };

  return {
    preview: (accountId, url) => {
      const shared = inFlight.get(url.href);
      if (shared !== undefined) return shared;
      const loading = loadAndRemember(accountId, url)
        .catch(() => null)
        .finally(() => inFlight.delete(url.href));
      inFlight.set(url.href, loading);
      return loading;
    },
  };
}
