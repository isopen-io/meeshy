import { useEffect, useMemo, useRef } from 'react';

import { browserMediaLevelTaps, resumeMediaLevelContext } from '@/lib/media/loudness-level';

import type { TalkieLevelReading } from './talkie-header-law';
import { createSpectrumReading, primeSpectrumReading, retrySpectrumOnPlay } from './talkie-spectrum';

export type PrimedSpectrumReading = TalkieLevelReading & { readonly prime: () => void };

/**
 * Le niveau que le spectre lit à chaque image, sur l'élément qui JOUE (celui du mini-lecteur quand il porte la lecture).
 * `prime` se pose dans le geste lecture d'un spectre : il reprend le contexte audio partagé pendant le geste, puis retente l'analyseur.
 */
export function useSpectrumReading({ element, samples, active }: { readonly element: HTMLMediaElement | null; readonly samples: readonly number[]; readonly active: boolean }): PrimedSpectrumReading {
  const known = useRef(samples);
  known.current = samples;
  const reading = useMemo(
    () => createSpectrumReading({ element, samples: () => known.current, acquire: () => (element === null ? null : browserMediaLevelTaps.tap(element)) }),
    [element],
  );
  useEffect(() => {
    const unbind = retrySpectrumOnPlay(element, reading);
    return () => {
      unbind();
      reading.release();
    };
  }, [element, reading]);
  return useMemo(
    () => ({
      level: reading.level,
      prime: () => {
        if (active) void primeSpectrumReading({ reading, resume: resumeMediaLevelContext });
      },
    }),
    [reading, active],
  );
}
