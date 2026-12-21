import { useEffect, useRef, useState } from 'react';

import { leasePreviewUrl, retirePreviewUrl } from '@/lib/send/attachment-preview-url';

/**
 * **LE RELAIS D'UNE IMAGE DE `blob:` À SON URL SERVIE** (#25136) — à l'écho, la
 * rangée passe de l'aperçu local à l'URL du serveur : sans relais, l'`<img>`
 * change de `src` et se recharge (un éclair). Ici la tuile GARDE l'aperçu local
 * (`held`) sous l'image servie jusqu'à ce que celle-ci soit peinte
 * (`settle`, au `load` suivi de `decode()`), puis le retire et le révoque.
 *
 * - Tant qu'il est monté, l'aperçu est sous BAIL (`leasePreviewUrl`) : le
 *   révoquer sous un élément qui le montre rendrait une image cassée.
 * - Le `settle` n'arrive qu'au `load` : une image servie qui échoue laisse
 *   l'aperçu en place, et le blob intact pour un réessai.
 * - Aucune animation : l'aperçu part d'un coup, sous l'image déjà peinte
 *   (« Réduire les animations » n'a rien à retrancher).
 */
const isBlobUrl = (url: string): boolean => /^blob:/i.test(url);

export type HeldPreview = { readonly held: string | null; readonly settle: () => void };

export function useHeldPreview(fileUrl: string): HeldPreview {
  const track = useRef<{ seen: string; held: string | null }>({ seen: fileUrl, held: null });
  const [, bump] = useState(0);
  if (track.current.seen !== fileUrl) {
    const previous = track.current;
    const handedOver = isBlobUrl(previous.seen) && !isBlobUrl(fileUrl) && fileUrl !== '';
    track.current = { seen: fileUrl, held: handedOver ? previous.seen : isBlobUrl(fileUrl) ? null : previous.held };
  }
  const { held } = track.current;
  const shownBlob = held ?? (isBlobUrl(fileUrl) ? fileUrl : null);
  useEffect(() => (shownBlob === null ? undefined : leasePreviewUrl(shownBlob)), [shownBlob]);
  const settle = (): void => {
    const url = track.current.held;
    if (url === null) return;
    track.current = { ...track.current, held: null };
    retirePreviewUrl(url);
    bump((n) => n + 1);
  };
  return { held, settle };
}

/** Le `load` d'une image servie vaut « peinte » une fois décodée — `decode()` absent, ou en échec, ne retient rien. */
export function paintedThen(settle: () => void): (event: { readonly currentTarget: HTMLImageElement }) => void {
  return (event) => {
    const image = event.currentTarget;
    if (typeof image.decode !== 'function') {
      settle();
      return;
    }
    image.decode().then(settle, settle);
  };
}
