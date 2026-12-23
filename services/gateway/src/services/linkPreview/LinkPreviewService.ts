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
const PREVIEW_SLOTS = { total: 8, perAccount: 3, maxWaiting: 200 } as const;
const TRANSCODE_SLOTS = { total: 2, perAccount: 2, maxWaiting: 8 } as const;

const isHtml = (contentType: string): boolean => contentType === 'text/html' || contentType === 'application/xhtml+xml';
const isImage = (contentType: string): boolean => contentType.startsWith('image/') && !contentType.includes('svg');

/** L'image d'une page lue en https se demande en https, même quand le site l'annonce en http. */
function imageTargetOf(raw: string, page: URL): URL | null {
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

  const loadImage = async (accountId: string, target: URL, signal: AbortSignal): Promise<PreviewImage | null> => {
    const fetched = await safeFetch({
      url: target,
      accept: 'image/jpeg, image/png, image/webp, image/gif',
      isAcceptedType: isImage,
      maxBytes: MAX_IMAGE_BYTES,
      overflow: 'refuse',
      signal,
    });
    return fetched === null ? null : transcodes.run(accountId, signal, () => encodePreviewImage(fetched.body, signal));
  };

  const load = async (accountId: string, url: URL, signal: AbortSignal): Promise<LinkPreview | null> => {
    const page = await safeFetch({
      url,
      accept: 'text/html, application/xhtml+xml',
      isAcceptedType: isHtml,
      maxBytes: MAX_HTML_BYTES,
      overflow: 'truncate',
      stopAfter: '</head',
      signal,
    });
    if (page === null) return null;
    const { imageUrl, ...texts } = extractPageMetadata(decodeHtml(page.body, page.contentType));
    const target = imageUrl === null ? null : imageTargetOf(imageUrl, page.url);
    const image = target === null ? null : await Promise.race([loadImage(accountId, target, signal), abandonedBy(signal)]).catch(() => null);
    return texts.title === null && texts.description === null && image === null ? null : { ...texts, image };
  };

  const loadAndRemember = async (accountId: string, url: URL): Promise<LinkPreview | null> => {
    const cached = await deps.cache.read(url);
    if (cached !== undefined) return cached;
    const signal = AbortSignal.timeout(deadlineMs);
    const outcome = await previews.run(accountId, signal, async () => ({ preview: await load(accountId, url, signal) }));
    if (outcome === null) return null;
    await deps.cache.write(url, outcome.preview);
    return outcome.preview;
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
