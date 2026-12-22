import { useEffect, useState } from 'react';

import { createGaugeMemory } from '@/lib/view/gauge-memory';
import { progressPercent } from '@/lib/view/progression';

import { GAME_BRAND } from './game-surface';

import '@/styles/game.css';

/**
 * LA JAUGE D'UN CONCEPT — elle se remplit DEPUIS SA VALEUR PRÉCÉDENTE (#9563,
 * amendement n° 2) : à la première ouverture elle monte de zéro, après un geste
 * elle avance de l'ancienne valeur à la nouvelle, et au retour arrière — même
 * valeur — elle ne rejoue rien. La valeur précédente est gardée par `gaugeKey`
 * le temps de la visite, dans une table bornée (`gauge-memory.ts`, #25516) ; `prefers-reduced-motion` la pose sans transition
 * (`[data-game-gauge-fill]`, `styles/game.css`).
 *
 * `role="progressbar"` avec ses trois valeurs, comme `ProgressBar` : la jauge
 * EST une information, et `aria-valuenow` dit la valeur vraie dès le premier
 * rendu, pas celle que l'œil voit monter.
 */
const previousGauge = createGaugeMemory();

export function ConceptGauge({ gaugeKey, progress, label, tint = GAME_BRAND }: { readonly gaugeKey: string; readonly progress: number; readonly label: string; readonly tint?: string }) {
  const percent = progressPercent(progress);
  const [shown, setShown] = useState(() => previousGauge.recall(gaugeKey) ?? 0);
  useEffect(() => {
    previousGauge.remember(gaugeKey, percent);
    setShown(percent);
  }, [gaugeKey, percent]);
  return (
    <span
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-label={label}
      className="block h-1.5 w-full overflow-hidden rounded-chip"
      style={{ backgroundColor: 'color-mix(in srgb, var(--color-ios-ink-3) 28%, transparent)' }}
    >
      <span data-game-gauge-fill="" className="block h-full w-full rounded-chip" style={{ ['--gauge-shown' as string]: `${shown}%`, backgroundColor: tint }} />
    </span>
  );
}
