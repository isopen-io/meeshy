import { createHash } from 'node:crypto';
import { z } from 'zod';

import type { CacheStore } from '../CacheStore';
import type { LinkPreview } from './LinkPreviewService';

export type LinkPreviewCache = {
  /** `undefined` : rien en cache ; `null` : un site déjà trouvé muet. */
  readonly read: (url: URL) => Promise<LinkPreview | null | undefined>;
  readonly write: (url: URL, preview: LinkPreview | null) => Promise<void>;
};

export const PREVIEW_TTL_SECONDS = 600;
export const SILENT_TTL_SECONDS = 120;
export const MAX_CACHED_BYTES_PER_WINDOW = 64 * 1024 * 1024;

const cachedPreview = z.object({
  preview: z
    .object({
      title: z.string().nullable(),
      description: z.string().nullable(),
      siteName: z.string().nullable(),
      image: z.object({ data: z.string(), width: z.number(), height: z.number() }).nullable(),
    })
    .nullable(),
});

export const linkPreviewCacheKey = (url: URL): string => `link-preview:v1:${createHash('sha256').update(url.href).digest('hex')}`;

/**
 * Un cache court partagé entre lecteurs. La clé est une empreinte : l'adresse
 * vient d'un message et ne s'écrit nulle part. Le volume écrit par fenêtre est
 * borné, car ces entrées chasseraient de Redis les autres clés à échéance ; et
 * sans Redis rien n'est écrit, pour ne pas garder d'images dans le processus.
 */
export function createLinkPreviewCache(store: CacheStore, now: () => number = Date.now): LinkPreviewCache {
  let windowStart = now();
  let writtenBytes = 0;

  const mayWrite = (bytes: number): boolean => {
    if (now() - windowStart >= PREVIEW_TTL_SECONDS * 1000) {
      windowStart = now();
      writtenBytes = 0;
    }
    if (writtenBytes + bytes > MAX_CACHED_BYTES_PER_WINDOW) return false;
    writtenBytes += bytes;
    return true;
  };

  return {
    read: async (url) => {
      try {
        const raw = await store.get(linkPreviewCacheKey(url));
        if (raw === null) return undefined;
        const parsed = cachedPreview.safeParse(JSON.parse(raw));
        return parsed.success ? (parsed.data.preview as LinkPreview | null) : undefined;
      } catch {
        return undefined;
      }
    },
    write: async (url, preview) => {
      const value = JSON.stringify({ preview });
      if (!store.isAvailable() || !mayWrite(value.length)) return;
      await store.set(linkPreviewCacheKey(url), value, preview === null ? SILENT_TTL_SECONDS : PREVIEW_TTL_SECONDS).catch(() => undefined);
    },
  };
}
