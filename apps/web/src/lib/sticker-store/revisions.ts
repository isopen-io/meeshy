import * as stickerPacksEndpoints from '@meeshy/shared/api/endpoints/sticker-packs';
import { readStickerPackRevision, type StickerPackRevision } from '@meeshy/shared/types/sticker-pack-revision';

import { apiConfig } from '@/lib/api/config';

/**
 * LES MANIFESTES DE VERSION D'UN PACK DE STICKERS (#23217, #23218).
 *
 * Un sticker voyage par sa référence `{ pack, rev, key }` ; le dessin se lit
 * dans le manifeste de la paire `(pack, rev)`, IMMUABLE (décision #23141 § 3).
 * La passerelle le sert public, `immutable`, un an : le cache HTTP du
 * navigateur le garde, et ce magasin en garde la LECTURE en mémoire pour que
 * le deuxième rendu d'un même sticker soit synchrone (`peek`), sans attente.
 *
 * - un manifeste ne se sert que s'il est lu par la loi partagée
 *   (`readStickerPackRevision`) ET qu'il est bien celui de la paire demandée ;
 * - deux lectures simultanées font un téléchargement ;
 * - un échec se retente après `retryAfterMs`, jamais en boucle ;
 * - la mémoire est bornée (`capacity`), le moins récemment lu sort le premier.
 */
export type RevisionFetcher = (url: string) => Promise<Response>;

export type StickerRevisionStore = {
  readonly peek: (pack: string, rev: number) => StickerPackRevision | undefined;
  readonly load: (pack: string, rev: number) => Promise<StickerPackRevision | null>;
};

export type StickerRevisionStoreOptions = {
  readonly origin: string | (() => string);
  readonly fetcher?: RevisionFetcher;
  readonly capacity?: number;
  readonly retryAfterMs?: number;
  readonly now?: () => number;
};

const keyOf = (pack: string, rev: number): string => `${pack}@${rev}`;

const defaultFetcher: RevisionFetcher = (url) => fetch(url, { mode: 'cors', credentials: 'omit' });

export function createStickerRevisionStore(options: StickerRevisionStoreOptions): StickerRevisionStore {
  const capacity = Math.max(1, options.capacity ?? 64);
  const retryAfterMs = options.retryAfterMs ?? 30_000;
  const now = options.now ?? Date.now;
  const fetcher = options.fetcher ?? defaultFetcher;
  const originOf = typeof options.origin === 'function' ? options.origin : () => options.origin as string;

  const kept = new Map<string, StickerPackRevision>();
  const pending = new Map<string, Promise<StickerPackRevision | null>>();
  const failedAt = new Map<string, number>();

  const touch = (key: string): StickerPackRevision | undefined => {
    const revision = kept.get(key);
    if (revision === undefined) return undefined;
    kept.delete(key);
    kept.set(key, revision);
    return revision;
  };

  const keep = (key: string, revision: StickerPackRevision): void => {
    kept.delete(key);
    kept.set(key, revision);
    [...kept.keys()].slice(0, Math.max(0, kept.size - capacity)).forEach((old) => kept.delete(old));
  };

  const download = async (pack: string, rev: number): Promise<StickerPackRevision | null> => {
    try {
      const url = new URL(stickerPacksEndpoints.bySlugRevisionsByRev(pack, String(rev)), originOf()).href;
      const response = await fetcher(url);
      if (!response.ok) return null;
      const reading = readStickerPackRevision(await response.json());
      if (!reading.ok) return null;
      return reading.revision.pack === pack && reading.revision.rev === rev ? reading.revision : null;
    } catch {
      return null;
    }
  };

  const load = (pack: string, rev: number): Promise<StickerPackRevision | null> => {
    const key = keyOf(pack, rev);
    const known = touch(key);
    if (known !== undefined) return Promise.resolve(known);
    const inFlight = pending.get(key);
    if (inFlight !== undefined) return inFlight;
    const failed = failedAt.get(key);
    if (failed !== undefined && now() - failed <= retryAfterMs) return Promise.resolve(null);
    const started = download(pack, rev).then((revision) => {
      pending.delete(key);
      if (revision === null) failedAt.set(key, now());
      else {
        failedAt.delete(key);
        keep(key, revision);
      }
      return revision;
    });
    pending.set(key, started);
    return started;
  };

  return { peek: (pack, rev) => touch(keyOf(pack, rev)), load };
}

const apiOrigin = (): string => {
  try {
    return new URL(apiConfig.base === '' ? location.href : apiConfig.base, location.href).origin;
  } catch {
    return '';
  }
};

/** Le magasin de l'application : une instance, partagée par toutes les vues de sticker. */
export const sharedStickerRevisions: StickerRevisionStore = createStickerRevisionStore({ origin: apiOrigin });
