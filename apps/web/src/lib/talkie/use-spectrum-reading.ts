import { useEffect, useMemo, useRef } from 'react';

import { browserMediaLevelTaps } from '@/lib/media/loudness-level';

import type { TalkieLevelReading } from './talkie-header-law';
import { createSpectrumReading } from './talkie-spectrum';

/** Le niveau que le spectre lit à chaque image, sur l'élément qui JOUE (celui du mini-lecteur quand il porte la lecture). */
export function useSpectrumReading({ element, samples }: { readonly element: HTMLMediaElement | null; readonly samples: readonly number[] }): TalkieLevelReading {
  const known = useRef(samples);
  known.current = samples;
  const reading = useMemo(
    () => createSpectrumReading({ element, samples: () => known.current, acquire: () => (element === null ? null : browserMediaLevelTaps.tap(element)) }),
    [element],
  );
  useEffect(() => () => reading.release(), [reading]);
  return reading;
}
