import type { CSSProperties, ReactNode } from 'react';

import { kitCatalogEntry, kitCatalogState, type MeeshyKitCatalogState } from '../meeshy-kit-catalog';
import { MeeshyColorDots, type MeeshyColorDot, type MeeshyColorDotFill } from '../meeshy-color-dots';

import { Scene } from './k01';

export const entryK07 = kitCatalogEntry({
  key: 'K07',
  name: 'MeeshyColorDots',
  states: [
    kitCatalogState({ id: 'texte', boardView: 'A3', backdrop: 'dark', isTouchable: true }),
    kitCatalogState({ id: 'dessin', boardView: 'A13', backdrop: 'media', isTouchable: true }),
    kitCatalogState({ id: 'fond', boardView: 'S1', backdrop: 'media', isTouchable: true }),
    kitCatalogState({ id: 'sans-courante', backdrop: 'dark' }),
    kitCatalogState({ id: 'degrade', backdrop: 'dark', isTouchable: true }),
    kitCatalogState({ id: 'presse', backdrop: 'dark' }),
    kitCatalogState({ id: 'theme', backdrop: 'light', isTouchable: true }),
    kitCatalogState({ id: 'desactive', backdrop: 'dark' }),
  ],
});

const TOKEN_FILLS: readonly string[] = [
  'var(--ios-error)',
  'var(--ios-warning)',
  'var(--ios-success)',
  'var(--ios-info)',
  'var(--ios-purple-500)',
  'var(--ios-indigo-500)',
  'var(--ios-pinned)',
  'var(--ios-ink)',
];

const dotsOf = (count: number, fills: readonly MeeshyColorDotFill[]): readonly MeeshyColorDot[] =>
  Array.from({ length: count }, (_, index) => ({ id: `c${index}`, fill: fills[index % fills.length] ?? { solid: 'var(--ios-ink)' }, name: undefined }));

const solids = (count: number): readonly MeeshyColorDotFill[] => TOKEN_FILLS.slice(0, count).map((solid) => ({ solid }));

const FRAME: CSSProperties = { inlineSize: '340px', maxInlineSize: '100%' };

type Sample = {
  readonly dots: readonly MeeshyColorDot[];
  readonly selection: string | null;
  readonly size: 28 | 32;
  readonly layout: 'wrap' | 'row';
  readonly tone?: 'media' | 'theme';
  readonly disabled?: boolean;
  readonly trailing?: ReactNode;
  readonly pressed?: string | null;
};

const SAMPLES: Readonly<Record<string, Sample>> = {
  texte: { dots: dotsOf(14, solids(8)), selection: 'c2', size: 32, layout: 'wrap' },
  dessin: { dots: dotsOf(9, solids(8)), selection: 'c0', size: 28, layout: 'row' },
  fond: { dots: dotsOf(17, solids(8)), selection: 'c7', size: 28, layout: 'wrap', trailing: <span>Aléatoire</span> },
  'sans-courante': { dots: dotsOf(5, solids(5)), selection: null, size: 28, layout: 'wrap' },
  degrade: { dots: [{ id: 'g', fill: { gradient: ['var(--ios-error)', 'var(--ios-purple-500)'] } }, { id: 'h', fill: 'hollow' }, ...dotsOf(2, solids(2))], selection: 'g', size: 28, layout: 'wrap' },
  presse: { dots: dotsOf(5, solids(5)), selection: 'c0', size: 28, layout: 'wrap', pressed: 'c3' },
  theme: { dots: dotsOf(6, solids(6)), selection: 'c1', size: 28, layout: 'wrap', tone: 'theme' },
  desactive: { dots: dotsOf(5, solids(5)), selection: 'c1', size: 28, layout: 'wrap', disabled: true },
};

export const contentK07 = (state: MeeshyKitCatalogState, _isPressed: boolean): ReactNode => {
  const sample = SAMPLES[state.id];
  if (sample === undefined) return null;
  const control = (
    <div style={FRAME}>
      <MeeshyColorDots
        dots={sample.dots}
        selection={sample.selection}
        label="Couleur"
        onSelect={() => undefined}
        size={sample.size}
        layout={sample.layout}
        tone={sample.tone ?? 'media'}
        disabled={sample.disabled ?? false}
        pressedDot={sample.pressed}
        trailing={sample.trailing}
      />
    </div>
  );
  if (state.id === 'theme') return control;
  return <Scene state={state}>{control}</Scene>;
};
