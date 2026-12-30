import { useEffect, useMemo, useState } from 'react';

import { attachmentSrc } from '@/lib/api/media-url';
import { loadSoundById, type MySoundsDeps } from '@/lib/api/my-sounds';
import { reasonForStatus, type ProtectedMediaUnavailableReason } from '@/lib/api/protected-media';

import type { BackgroundTrack, LibraryBackgroundSound } from './background-sound';

/**
 * LE SON DE BIBLIOTHÈQUE D'UN DOCUMENT, RÉSOLU EN PISTE (#6924) —
 * `GET /sounds/:id`, puis la MÊME piste qu'un son embarqué : même horloge,
 * même volume, mêmes bornes, même muet. `reason` dit pourquoi rien ne jouera,
 * dans le vocabulaire du transport protégé, pour que l'hôte retire un bouton
 * muet devenu sans effet.
 */
export type LibraryTrack = {
  readonly track: BackgroundTrack | null;
  readonly reason: ProtectedMediaUnavailableReason | null;
};

const SILENT: LibraryTrack = { track: null, reason: null };

type Resolution =
  | { readonly soundId: string; readonly fileUrl: string }
  | { readonly soundId: string; readonly reason: ProtectedMediaUnavailableReason };

export function useLibraryTrack(sound: LibraryBackgroundSound | null, deps: MySoundsDeps): LibraryTrack {
  const [resolution, setResolution] = useState<Resolution | null>(null);
  const soundId = sound?.soundId ?? null;

  useEffect(() => {
    if (soundId === null) return;
    const controller = new AbortController();
    void loadSoundById(deps, soundId, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (!result.ok) {
          setResolution({ soundId, reason: result.status === 0 ? 'offline' : reasonForStatus(result.status) });
          return;
        }
        const fileUrl = result.data?.fileUrl ?? null;
        setResolution(fileUrl === null ? { soundId, reason: 'missing' } : { soundId, fileUrl });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [soundId, deps]);

  return useMemo(() => {
    if (sound === null || resolution === null || resolution.soundId !== sound.soundId) return SILENT;
    if ('reason' in resolution) return { track: null, reason: resolution.reason };
    return {
      track: {
        src: attachmentSrc(resolution.fileUrl),
        volume: sound.volume,
        startOffsetMs: 0,
        loop: false,
        ...(sound.bounds === undefined ? {} : { bounds: sound.bounds }),
      },
      reason: null,
    };
  }, [sound, resolution]);
}
