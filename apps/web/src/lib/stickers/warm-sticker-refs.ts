import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';
import { readStickerRef, type StickerRef } from '@meeshy/shared/types/sticker-ref';

import { currentDeviceLocale } from '../api/client';
import { apiDeps } from '../api/deps';
import { sessionStore } from '../api/session';
import type { SocketClient } from '../net/socket';
import { packAssetUrl } from '../packs/pack-asset-url';
import { resolveReaderLanguages } from '../reader';
import { sharedStickerRevisions, type StickerRevisionStore } from '../sticker-store/revisions';
import { packStickerArtOf } from './sticker-ref-art';
import { stickerAssetOrigin, stickerFilmOf, type StickerFilm } from './sticker-ref-film';

/**
 * **LE STICKER D'UN MESSAGE QUI ARRIVE SE LIT D'AVANCE** (#26350).
 *
 * Un sticker par référence ne porte aucune image : sa rangée lit un manifeste,
 * puis un film ou une image. Lus au moment où le message ARRIVE, ils sont en
 * mémoire quand la rangée paraît — elle se peint alors à son premier rendu,
 * sans attente (`sticker-ref-view.tsx`).
 *
 * Seule une référence de PACK se lit d'avance : son manifeste est public et
 * immuable. L'adresse signée d'un sticker de bibliothèque est courte et liée
 * au lecteur — elle se demande quand on regarde, pas avant. Un échec ne se
 * retient pas : la rangée relira elle-même.
 */
type PackRef = Extract<StickerRef, { readonly kind: 'pack' }>;

export type StickerRefWarmerDeps = {
  readonly revisions: StickerRevisionStore;
  readonly film: (asset: Parameters<typeof stickerFilmOf>[0]) => StickerFilm;
  /** Demande une image par son nom d'actif (`<sha16>.webp`) : le cache HTTP la garde pour la rangée. */
  readonly image: (src: string) => void;
  /** Le nombre de références dont la lecture est retenue ; au-delà, la plus ancienne se relira. */
  readonly capacity?: number;
};

export type StickerRefWarmer = (ref: StickerRef, prism: readonly string[]) => void;

export function createStickerRefWarmer(deps: StickerRefWarmerDeps): StickerRefWarmer {
  const capacity = Math.max(1, deps.capacity ?? 96);
  const read = new Set<string>();

  const note = (key: string): void => {
    read.add(key);
    [...read].slice(0, Math.max(0, read.size - capacity)).forEach((old) => read.delete(old));
  };

  const readAhead = async (ref: PackRef, prism: readonly string[]): Promise<boolean> => {
    const revision = await deps.revisions.load(ref.pack, ref.rev);
    if (revision === null) return false;
    const art = packStickerArtOf({ revision, ref, prism });
    if (art === null) return false;
    if (art.format !== 'lottie') {
      deps.image(art.asset.src);
      return true;
    }
    return (await deps.film(art.asset).load()) !== null;
  };

  return (ref, prism) => {
    if (ref.kind !== 'pack') return;
    const key = `${ref.pack}@${ref.rev}/${ref.key}|${ref.lang ?? ''}|${prism.join(',')}`;
    if (read.has(key)) return;
    note(key);
    void readAhead(ref, prism).then(
      (done) => (done ? undefined : void read.delete(key)),
      () => void read.delete(key),
    );
  };
}

/** La référence qu'une charge `message:new` porte à sa racine, lue par la loi partagée. */
export function stickerRefOfIncoming(payload: unknown): StickerRef | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const sticker = (payload as { readonly sticker?: unknown }).sticker;
  if (typeof sticker !== 'object' || sticker === null) return null;
  return readStickerRef((sticker as { readonly ref?: unknown }).ref);
}

const requestImage = (src: string): void => {
  if (typeof Image === 'undefined') return;
  const image = new Image();
  image.decoding = 'async';
  image.src = packAssetUrl(src, stickerAssetOrigin());
};

/** Le préchauffage de l'application : une instance, sur les magasins partagés. */
export const sharedStickerRefWarmer: StickerRefWarmer = createStickerRefWarmer({
  revisions: sharedStickerRevisions,
  film: (asset) => stickerFilmOf(asset),
  image: requestImage,
});

const readerLanguagesNow = (): readonly string[] =>
  resolveReaderLanguages({ source: apiDeps.source, session: sessionStore.getState().session, deviceLocale: currentDeviceLocale() });

/** `message:new` — le sticker qu'il porte par référence se lit dès son arrivée, que son fil soit ouvert ou non. */
export function bindStickerRefWarmUp(params: {
  readonly socket: SocketClient;
  readonly warm?: StickerRefWarmer;
  readonly prism?: () => readonly string[];
}): () => void {
  const { socket, warm = sharedStickerRefWarmer, prism = readerLanguagesNow } = params;
  const onMessage = (payload: unknown): void => {
    const ref = stickerRefOfIncoming(payload);
    if (ref !== null) warm(ref, prism());
  };
  socket.on(SERVER_EVENTS.MESSAGE_NEW, onMessage);
  return () => socket.off(SERVER_EVENTS.MESSAGE_NEW, onMessage);
}
