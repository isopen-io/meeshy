import type { CSSProperties, ReactNode } from 'react';

import { MeeshyGlassScope } from '../meeshy-glass-tone';
import { kitCatalogEntry, kitCatalogState, type MeeshyKitCatalogState } from '../meeshy-kit-catalog';
import { MeeshyLabeledSlider, MeeshySliderTrack, type MeeshyLabeledSliderProps } from '../meeshy-labeled-slider';

import { Scene } from './k01';

export const entryK05 = kitCatalogEntry({
  key: 'K05',
  name: 'MeeshyLabeledSlider',
  states: [
    kitCatalogState({ id: 'valeur', boardView: 'A2', backdrop: 'dark', isTouchable: true }),
    kitCatalogState({ id: 'sans-valeur', boardView: 'O5', backdrop: 'media', isTouchable: true }),
    kitCatalogState({ id: 'borne-basse', boardView: 'O5', backdrop: 'media', isTouchable: true }),
    kitCatalogState({ id: 'neutre', boardView: 'A13', backdrop: 'media', isTouchable: true }),
    kitCatalogState({ id: 'teinte', backdrop: 'media', isTouchable: true }),
    kitCatalogState({ id: 'theme', backdrop: 'light', isTouchable: true }),
    kitCatalogState({ id: 'desactive', backdrop: 'dark' }),
    kitCatalogState({ id: 'piste-seule', backdrop: 'media' }),
    kitCatalogState({ id: 'grille', boardView: 'O5', backdrop: 'media' }),
  ],
});

const SAMPLES: Readonly<Record<string, MeeshyLabeledSliderProps>> = {
  valeur: { label: 'Taille', valueText: '40 pt', value: 40, min: 8, max: 80, step: 1, onChange: () => undefined },
  'sans-valeur': { label: 'Flou', valueText: '12', value: 12, min: 0, max: 100, showsValue: false, onChange: () => undefined },
  'borne-basse': { label: 'Flou', valueText: '0', value: 0, min: 0, max: 100, onChange: () => undefined },
  neutre: { label: 'Décalage', valueText: '0', value: 0, min: -50, max: 50, step: 1, neutral: 0, resetLabel: 'Réinitialiser', onChange: () => undefined },
  teinte: { label: 'Opacité', valueText: '70 %', value: 70, min: 0, max: 100, tint: 'var(--ios-indigo-500)', onChange: () => undefined },
  theme: { label: 'Luminosité', valueText: '60 %', value: 60, min: 0, max: 100, onChange: () => undefined },
  desactive: { label: 'Épaisseur', valueText: '2 pt', value: 2, min: 1, max: 12, step: 1, disabled: true, onChange: () => undefined },
};

const FRAME: CSSProperties = { inlineSize: '320px', maxInlineSize: '100%' };

const GRID: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(2, 162px)', columnGap: '12px', rowGap: '18px' };

const SHORT_SAMPLES: readonly MeeshyLabeledSliderProps[] = [
  { label: 'Flou', valueText: '0', value: 0, min: 0, max: 100, showsValue: false, onChange: () => undefined },
  { label: 'Ombre', valueText: '20', value: 20, min: 0, max: 100, showsValue: false, onChange: () => undefined },
  { label: 'Grain', valueText: '35', value: 35, min: 0, max: 100, showsValue: false, onChange: () => undefined },
  { label: 'Vignette', valueText: '50', value: 50, min: 0, max: 100, showsValue: false, onChange: () => undefined },
];

const pressedOf = (state: MeeshyKitCatalogState, isPressed: boolean): boolean => isPressed && state.isTouchable;

export const contentK05 = (state: MeeshyKitCatalogState, isPressed: boolean): ReactNode => {
  if (state.id === 'piste-seule') {
    return (
      <Scene state={state}>
        <div style={FRAME}>
          <MeeshySliderTrack label="Volume" valueText="70 %" value={70} min={0} max={100} onChange={() => undefined} />
        </div>
      </Scene>
    );
  }
  if (state.id === 'grille') {
    return (
      <Scene state={state}>
        <div style={GRID}>
          {SHORT_SAMPLES.map((sample) => (
            <MeeshyLabeledSlider key={sample.label} {...sample} />
          ))}
        </div>
      </Scene>
    );
  }
  const sample = SAMPLES[state.id];
  if (sample === undefined) return null;
  const slider = (
    <div style={FRAME}>
      <MeeshyLabeledSlider {...sample} pressed={pressedOf(state, isPressed)} />
    </div>
  );
  if (state.id === 'theme') {
    return <MeeshyGlassScope tone="theme">{slider}</MeeshyGlassScope>;
  }
  return <Scene state={state}>{slider}</Scene>;
};
