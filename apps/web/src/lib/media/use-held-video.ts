import { useEffect, useRef, useState, type RefObject } from 'react';

import { leasePreviewUrl, retirePreviewUrl } from '@/lib/send/attachment-preview-url';

import { isLocalMediaSrc } from './local-media';

/**
 * **LA VIDÉO ENVOYÉE GARDE SON LECTEUR À L'ÉCHO** (#25951) — la pièce passe de
 * `pending-N` / `blob:` à l'id et à l'adresse du serveur. Changer la source
 * recréerait l'élément, arrêterait une lecture commencée et relirait par le
 * réseau un fichier que l'appareil a déjà. La tuile garde donc, tant qu'elle
 * est montée, ce qui définit son lecteur : la source locale, l'affiche, et
 * l'identité (`useMediaPlayback` relie l'élément quand elle change).
 *
 * - `useHeldPreview` ne convient pas : il superpose une image servie et la
 *   relaie une fois peinte ; une vidéo en cours ne se relaie pas.
 * - L'aperçu est sous BAIL et RETIRÉ dès l'écho : il est révoqué au démontage.
 *   Une pièce jamais confirmée n'est pas retirée, son réessai s'en sert.
 * - Un aperçu que le navigateur ne lit pas (HEVC : erreur, ou son sans image)
 *   cède à la version servie, à l'écho ou plus tard (`release`).
 */
export type HeldVideo = { readonly src: string; readonly playerId: string; readonly poster: string | undefined };

type Tracked = { readonly id: string; readonly fileUrl: string; readonly poster: string | undefined; readonly held: HeldVideo | null };

const HAVE_METADATA = 1;

const showsPicture = (element: HTMLMediaElement | null): boolean =>
  element !== null && !element.error && !(element.readyState >= HAVE_METADATA && (element as HTMLVideoElement).videoWidth === 0);

function heldAfter(previous: Tracked, next: Omit<Tracked, 'held'>, element: HTMLMediaElement | null): HeldVideo | null {
  if (next.fileUrl === '' || isLocalMediaSrc(next.fileUrl)) return null;
  if (previous.id === next.id && !isLocalMediaSrc(previous.fileUrl)) return previous.held;
  if (!isLocalMediaSrc(previous.fileUrl) || !showsPicture(element)) return null;
  return { src: previous.fileUrl, playerId: previous.id, poster: previous.poster };
}

export function useHeldVideo(params: Omit<Tracked, 'held'> & { readonly element: RefObject<HTMLMediaElement | null> }): {
  readonly held: HeldVideo | null;
  readonly release: () => void;
} {
  const { id, fileUrl, poster, element } = params;
  const [, redraw] = useState(0);
  const track = useRef<Tracked>({ id, fileUrl, poster, held: null });
  const { current } = track;
  if (current.id !== id || current.fileUrl !== fileUrl || current.poster !== poster) {
    track.current = { id, fileUrl, poster, held: heldAfter(current, { id, fileUrl, poster }, element.current) };
  }
  const { held } = track.current;
  const heldSrc = held?.src ?? null;
  const local = heldSrc ?? (isLocalMediaSrc(fileUrl) ? fileUrl : null);
  useEffect(() => (local === null ? undefined : leasePreviewUrl(local)), [local]);
  useEffect(() => {
    if (heldSrc !== null) retirePreviewUrl(heldSrc);
  }, [heldSrc]);
  const release = (): void => {
    if (track.current.held === null) return;
    track.current = { ...track.current, held: null };
    redraw((n) => n + 1);
  };
  return { held, release };
}
