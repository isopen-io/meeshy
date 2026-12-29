import type { ProviderMediaRef } from '@meeshy/shared/types/sticker-ref';

import { gifSource } from '@/lib/api/gif-source';
import type { GifMedia } from '@/lib/api/gifs';
import type { KlipyClient } from '@/lib/api/klipy';
import { onReaderChange } from '@/lib/api/on-reader-change';

/**
 * **UN GIF REÇU PAR SA RÉFÉRENCE** (#26642, miroir `KlipyRefResolver.swift`) — le lecteur demande lui-même le rendu au
 * fournisseur, puis l'image se charge depuis son CDN : Meeshy ne copie ni ne réhéberge rien. Les références montrées en
 * même temps partent en UNE requête. Ce qui est résolu reste en mémoire ; un média que KLIPY ne sert plus est retenu cinq
 * minutes ; un échec passager n'est pas retenu.
 */
const BATCH_MS = 60;
const MISSING_MS = 5 * 60_000;
const CAPACITY = 256;

export type ProviderMediaStore = {
  readonly peek: (reference: ProviderMediaRef) => GifMedia | null | undefined;
  readonly load: (reference: ProviderMediaRef) => Promise<GifMedia | null>;
  readonly clear: () => void;
};

export function createProviderMediaStore(options: { readonly klipy: () => Promise<Pick<KlipyClient, 'items'> | null>; readonly now?: () => number; readonly batchMs?: number }): ProviderMediaStore {
  const now = options.now ?? Date.now;
  const found = new Map<string, GifMedia>();
  const missingSince = new Map<string, number>();
  let waiting: Map<string, ((media: GifMedia | null) => void)[]> | null = null;
  let generation = 0;

  const peek = ({ slug }: ProviderMediaRef): GifMedia | null | undefined => {
    const known = found.get(slug);
    if (known !== undefined) return known;
    const since = missingSince.get(slug);
    return since !== undefined && now() - since < MISSING_MS ? null : undefined;
  };

  const flush = async (): Promise<void> => {
    const asked = waiting ?? new Map<string, ((media: GifMedia | null) => void)[]>();
    waiting = null;
    const started = generation;
    const served = await options
      .klipy()
      .then((client) => client?.items([...asked.keys()]) ?? null)
      .catch(() => null);
    const bySlug = new Map(served?.map(({ id, preview }) => [id, preview] as const));
    asked.forEach((answers, slug) => {
      const media = bySlug.get(slug) ?? null;
      if (started === generation && served !== null) {
        if (media === null) missingSince.set(slug, now());
        else found.set(slug, media);
      }
      answers.forEach((answer) => answer(media));
    });
    [...found.keys()].slice(0, Math.max(0, found.size - CAPACITY)).forEach((slug) => found.delete(slug));
  };

  return {
    peek,
    load: (reference) => {
      const known = peek(reference);
      if (known !== undefined) return Promise.resolve(known);
      /* Les stickers de KLIPY vivent sous un autre chemin, que le web n'envoie pas encore : leur carte titrée reste. */
      if (reference.provider !== 'klipy' || reference.media !== 'gif') return Promise.resolve(null);
      return new Promise((resolve) => {
        if (waiting === null) {
          waiting = new Map();
          setTimeout(() => void flush(), options.batchMs ?? BATCH_MS);
        }
        waiting.set(reference.slug, [...(waiting.get(reference.slug) ?? []), resolve]);
      });
    },
    clear: () => {
      generation += 1;
      found.clear();
      missingSince.clear();
    },
  };
}

/** Le magasin de l'application, vidé à la déconnexion et à la bascule de compte. */
export const sharedProviderMedia: ProviderMediaStore = createProviderMediaStore({ klipy: gifSource.klipy });

onReaderChange(sharedProviderMedia.clear);
