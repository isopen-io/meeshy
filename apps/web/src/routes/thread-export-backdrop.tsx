import { useEffect, useRef, useState } from 'react';

import { BACKDROP_VEIL_DEFAULT } from '@/lib/export/message-card-layout';
import type { CardSource } from '@/lib/export/message-card-paint';

/**
 * **LE FOND CHOISI** (#18672, miroir de `MessageCardBackdropRow` d'iOS) — une
 * photo ou une vidéo de l'appareil se pose sous la carte, voilée de sa palette
 * pour que le texte reste lisible. Elle ne quitte jamais l'appareil : ses
 * pixels ne servent qu'à peindre. Ses commandes sont la facette « Fond »
 * (`thread-export-options.tsx`).
 */

export type ChosenBackdropState = {
  readonly id: number;
  readonly url: string;
  readonly kind: 'image' | 'video';
  readonly source: CardSource | null;
  /** La durée d'une vidéo choisie, en millisecondes — `null` : une photo, ou inconnue. */
  readonly durationMs: number | null;
};

const durationOf = (source: CardSource): number | null => {
  const seconds = 'duration' in source && typeof source.duration === 'number' ? source.duration : Number.NaN;
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null;
};

/** Les pixels d'un fond choisi : la photo décodée, ou la première image de la vidéo. */
export type BackdropLoader = (file: Blob, url: string, kind: 'image' | 'video') => Promise<CardSource | null>;

export const defaultBackdropLoader: BackdropLoader = async (file, url, kind) => {
  if (kind === 'video') return (await import('@/lib/export/message-card-media-load')).videoAt(url, document, 0);
  return typeof createImageBitmap === 'function' ? createImageBitmap(file) : null;
};

export type ChosenBackdropHandle = {
  readonly backdrop: ChosenBackdropState | null;
  readonly failed: boolean;
  readonly veil: number;
  readonly pick: (file: File) => void;
  readonly remove: () => void;
  readonly setVeil: (veil: number) => void;
};

export function useChosenBackdrop(params: {
  readonly load: BackdropLoader;
  readonly createObjectURL: (blob: Blob) => string;
  readonly revokeObjectURL: (url: string) => void;
}): ChosenBackdropHandle {
  const [backdrop, setBackdrop] = useState<ChosenBackdropState | null>(null);
  const [failed, setFailed] = useState(false);
  const [veil, setVeil] = useState(BACKDROP_VEIL_DEFAULT);
  const latest = useRef(0);
  const shown = useRef<string | null>(null);
  const release = (url: string | null) => {
    if (url !== null) params.revokeObjectURL(url);
  };
  useEffect(() => () => release(shown.current), []);

  const pick = (file: File) => {
    const kind = file.type.startsWith('video/') ? 'video' : file.type.startsWith('image/') ? 'image' : null;
    if (kind === null) {
      setFailed(true);
      return;
    }
    const id = latest.current + 1;
    latest.current = id;
    const url = params.createObjectURL(file);
    void params
      .load(file, url, kind)
      .catch(() => null)
      .then((source) => {
        if (latest.current !== id) {
          release(url);
          return;
        }
        if (source === null) {
          release(url);
          setFailed(true);
          return;
        }
        release(shown.current);
        shown.current = url;
        setFailed(false);
        setBackdrop({ id, url, kind, source, durationMs: kind === 'video' ? durationOf(source) : null });
      });
  };

  const remove = () => {
    latest.current += 1;
    release(shown.current);
    shown.current = null;
    setFailed(false);
    setBackdrop(null);
  };

  return { backdrop, failed, veil, pick, remove, setVeil };
}
