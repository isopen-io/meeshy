import type { CSSProperties, ReactNode } from 'react';

import { MeeshySegmented, type MeeshySegmentedOption, type MeeshySegmentedTone } from '../meeshy-segmented';
import { kitCatalogEntry, kitCatalogState, type MeeshyKitCatalogState } from '../meeshy-kit-catalog';

import { Scene } from './k01';

export const entryK03 = kitCatalogEntry({
  key: 'K03',
  name: 'MeeshySegmented',
  states: [
    kitCatalogState({ id: 'deux', boardView: 'S2', backdrop: 'media', isTouchable: true }),
    kitCatalogState({ id: 'deux-second', boardView: 'A3', backdrop: 'media', isTouchable: true }),
    kitCatalogState({ id: 'trois-long', boardView: 'A10', backdrop: 'media', isTouchable: true }),
    kitCatalogState({ id: 'trois-milieu', boardView: 'A14', backdrop: 'dark', isTouchable: true }),
    kitCatalogState({ id: 'quatre', boardView: 'A2', backdrop: 'dark', isTouchable: true }),
    kitCatalogState({ id: 'theme', backdrop: 'light', isTouchable: true }),
    kitCatalogState({ id: 'desactive', backdrop: 'dark' }),
  ],
});

type Sample = {
  readonly titles: readonly string[];
  readonly selected: number;
  readonly role?: 'choice' | 'tabs';
  readonly tone?: MeeshySegmentedTone;
  readonly disabled?: boolean;
};

const SAMPLES: Readonly<Record<string, Sample>> = {
  deux: { titles: ['Ajuster', 'Remplir'], selected: 0 },
  'deux-second': { titles: ['Texte', 'Contour'], selected: 1, role: 'tabs' },
  'trois-long': { titles: ['Filtres', 'Cadres', 'Effets de visage'], selected: 0, role: 'tabs' },
  'trois-milieu': { titles: ['Sur la scène', 'Fond de la scène', 'Pièce du post'], selected: 1 },
  quatre: { titles: ['Fin', 'Normal', 'Semi-gras', 'Gras'], selected: 3 },
  theme: { titles: ['Clair', 'Sombre'], selected: 0, tone: 'theme' },
  desactive: { titles: ['Ajuster', 'Remplir'], selected: 0, disabled: true },
};

const optionsOf = (titles: readonly string[]): readonly MeeshySegmentedOption<number>[] => titles.map((title, index) => ({ id: index, title }));

const FRAME: CSSProperties = { inlineSize: '320px', maxInlineSize: '100%' };

export const contentK03 = (state: MeeshyKitCatalogState, isPressed: boolean): ReactNode => {
  const sample = SAMPLES[state.id];
  if (sample === undefined) return null;
  const options = optionsOf(sample.titles);
  const control = (
    <div style={FRAME}>
      <MeeshySegmented
        label="Choix"
        value={sample.selected}
        options={options}
        role={sample.role ?? 'choice'}
        tone={sample.tone ?? 'media'}
        disabled={sample.disabled ?? false}
        pressed={isPressed ? options.find((option) => option.id !== sample.selected)?.id : undefined}
        onChange={() => undefined}
      />
    </div>
  );
  if (state.id === 'theme') return control;
  return <Scene state={state}>{control}</Scene>;
};
