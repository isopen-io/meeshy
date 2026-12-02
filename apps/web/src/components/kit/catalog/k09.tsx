import type { CSSProperties, ReactNode } from 'react';

import { MeeshyProgressRing } from '../meeshy-progress-ring';
import { kitCatalogEntry, kitCatalogState, type MeeshyKitCatalogState } from '../meeshy-kit-catalog';

import { Scene } from './k01';

export const entryK09 = kitCatalogEntry({
  key: 'K09',
  name: 'MeeshyProgressRing',
  states: [
    kitCatalogState({ id: 'publication', boardView: 'P1', backdrop: 'dark' }),
    kitCatalogState({ id: 'vignette', boardView: 'A7', backdrop: 'media' }),
    kitCatalogState({ id: 'declencheur', boardView: 'A9', backdrop: 'media' }),
    kitCatalogState({ id: 'indetermine', backdrop: 'dark' }),
    kitCatalogState({ id: 'fige', backdrop: 'dark' }),
    kitCatalogState({ id: 'ligne', backdrop: 'light' }),
    kitCatalogState({ id: 'theme', backdrop: 'light' }),
  ],
});

const STOP: CSSProperties = { display: 'block', inlineSize: '2rem', blockSize: '2rem', borderRadius: 'var(--ios-radius-sm)', background: 'var(--ios-error)' };

const SAMPLE_STYLE: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 'var(--ios-space-md)' };

export const contentK09 = (state: MeeshyKitCatalogState): ReactNode => {
  const sample = SAMPLES[state.id];
  if (sample === undefined) return null;
  return (
    <Scene state={state}>
      <div style={SAMPLE_STYLE}>{sample}</div>
    </Scene>
  );
};

const SAMPLES: Readonly<Record<string, ReactNode>> = {
  publication: <MeeshyProgressRing progress={0.62} label="Publication" diameter={44} />,
  vignette: <MeeshyProgressRing progress={0.6} label="Envoi de la vignette" diameter={22} scrim />,
  declencheur: (
    <MeeshyProgressRing progress={0.6} label="Enregistrement" diameter={102} tint={{ solid: 'var(--ios-error)' }}>
      <span style={STOP} />
    </MeeshyProgressRing>
  ),
  indetermine: <MeeshyProgressRing progress={null} label="Envoi en cours" diameter={44} />,
  fige: <MeeshyProgressRing progress={0.4} label="Téléchargement" diameter={44} sweeps />,
  ligne: <MeeshyProgressRing progress={0.5} label="Chargement" diameter={14} tone="theme" />,
  theme: <MeeshyProgressRing progress={0.5} label="Progression" diameter={44} tone="theme" />,
};
