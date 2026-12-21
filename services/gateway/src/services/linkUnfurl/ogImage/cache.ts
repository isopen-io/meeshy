/**
 * L'IMAGE D'APERÇU COMPOSÉE UNE FOIS, PUIS GARDÉE (#21169).
 *
 * Composer coûte du temps de calcul (texte, flou, PNG) ; un robot d'aperçu
 * redemande la même image à chaque partage. Le PNG se garde donc dans le
 * stockage des médias (`MediaObjectStore` : le disque, doublé du seau S3 quand
 * il est configuré — une passerelle sans état le relit d'où qu'elle tourne),
 * sous une clé qui nomme TOUT ce que l'image montre :
 *
 *   og-images/<postId>/<version>-<format>.png
 *
 * où `version` est l'empreinte de la recette (`OG_IMAGE_RECIPE`) et de la carte
 * entière (auteur — nom, avatar, humeur, décoration —, type, texte servi, média,
 * graine). Une édition, une traduction, un nouvel avatar, une humeur posée ou
 * échue, une décoration changée ou une recette changée donnent une autre
 * clé : rien n'est jamais invalidé, rien n'est jamais servi périmé. L'empreinte
 * voyage aussi dans l'adresse `og:image` (`?v=`), pour que les caches des
 * messageries se renouvellent avec elle.
 *
 * Un même PNG demandé deux fois pendant sa composition n'est composé qu'une
 * fois (lectures en vol). Un stockage qui tombe, en lecture comme en écriture,
 * ne fait échouer aucune réponse : l'image se compose et se sert sans être
 * gardée.
 *
 * La clé n'est pas un secret, mais elle ne se devine pas sans connaître ce que
 * l'image montre. La porte qui décide si un contenu se montre reste la route
 * (`isServableToAnonymous`), relue à chaque requête.
 */

import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import type { MediaObjectStore } from '../../storage/objects/MediaObjectStore';
import type { OgCard, OgFormat } from './faces';

/** À monter dès que le dessin change : toutes les clés changent avec elle. 2 : la zone auteur montre l'avatar, l'humeur et la décoration (#22628) ; 3 : les cadres illustrés et animés à leur première image (#22637). */
export const OG_IMAGE_RECIPE = 3;

const IN_FLIGHT_MAX = 256;

export function ogCardVersion(card: OgCard): string {
  return createHash('sha256').update(JSON.stringify({ recipe: OG_IMAGE_RECIPE, card })).digest('hex').slice(0, 16);
}

export function ogImageStorageKey(params: { readonly postId: string; readonly version: string; readonly format: OgFormat }): string {
  return `og-images/${params.postId}/${params.version}-${params.format}.png`;
}

export type OgImageComposer = (card: OgCard, format: OgFormat) => Promise<Buffer>;

export type OgImageCache = {
  /** Le PNG de cette carte, de ce format : gardé s'il l'est, composé (puis gardé) sinon. */
  readonly get: (params: { readonly postId: string; readonly card: OgCard; readonly format: OgFormat }) => Promise<Buffer>;
};

/** Le même cache pour toute carte : une clé de stockage tirée de la carte et de sa version, le reste est commun (#19396). */
export type KeyedPngCache<Card> = {
  readonly get: (params: { readonly card: Card; readonly version: string }) => Promise<Buffer>;
};

async function bufferOf(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks);
}

export function createKeyedPngCache<Card>(deps: {
  readonly store: () => MediaObjectStore | null;
  readonly compose: (card: Card) => Promise<Buffer>;
  readonly keyOf: (card: Card, version: string) => string;
  readonly onStoreError?: (error: unknown) => void;
}): KeyedPngCache<Card> {
  const inFlight = new Map<string, Promise<Buffer>>();
  const report = (error: unknown): null => {
    deps.onStoreError?.(error);
    return null;
  };

  const kept = async (key: string): Promise<Buffer | null> => {
    const store = deps.store();
    if (store === null) return null;
    const stream = await store.read(key).catch(report);
    return stream === null ? null : bufferOf(stream).catch(report);
  };

  const keep = async (key: string, png: Buffer): Promise<void> => {
    const store = deps.store();
    if (store === null) return;
    await store.write(key, { body: png, size: png.length, contentType: 'image/png' }).catch(report);
  };

  const produce = async (key: string, card: Card): Promise<Buffer> => {
    const found = await kept(key);
    if (found !== null && found.length > 0) return found;
    const png = await deps.compose(card);
    await keep(key, png);
    return png;
  };

  return {
    get: ({ card, version }) => {
      const key = deps.keyOf(card, version);
      const running = inFlight.get(key);
      if (running !== undefined) return running;
      const promise = produce(key, card);
      if (inFlight.size < IN_FLIGHT_MAX) {
        inFlight.set(key, promise);
        const release = (): void => {
          if (inFlight.get(key) === promise) inFlight.delete(key);
        };
        promise.then(release, release);
      }
      return promise;
    }
  };
}

type PublicationRequest = { readonly card: OgCard; readonly format: OgFormat };

export function createOgImageCache(deps: {
  readonly store: () => MediaObjectStore | null;
  readonly compose: OgImageComposer;
  readonly onStoreError?: (error: unknown) => void;
}): OgImageCache {
  const keyed = createKeyedPngCache<PublicationRequest & { readonly postId: string }>({
    store: deps.store,
    compose: ({ card, format }) => deps.compose(card, format),
    keyOf: ({ postId, format }, version) => ogImageStorageKey({ postId, version, format }),
    onStoreError: deps.onStoreError
  });
  return { get: (params) => keyed.get({ card: params, version: ogCardVersion(params.card) }) };
}
