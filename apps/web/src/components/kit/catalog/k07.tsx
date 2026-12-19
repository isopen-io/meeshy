import { useState, type CSSProperties, type ReactNode } from 'react';

import { MeeshyColorDots, type MeeshyColorDot, type MeeshyColorDotSize, type MeeshyColorDotsLayout } from '../meeshy-color-dots';
import { MeeshyGlassButton } from '../meeshy-glass-button';
import type { MeeshyGlassTone } from '../meeshy-glass-tone';
import { kitCatalogEntry, kitCatalogState, type MeeshyKitCatalogState } from '../meeshy-kit-catalog';

import { Scene } from './k01';

export const entryK07 = kitCatalogEntry({
  key: 'K07',
  name: 'MeeshyColorDots',
  states: [
    kitCatalogState({ id: 'texte', boardView: 'A3', backdrop: 'dark', isTouchable: true }),
    kitCatalogState({ id: 'dessin', boardView: 'A13', backdrop: 'media', isTouchable: true }),
    kitCatalogState({ id: 'fond', boardView: 'S1', backdrop: 'media', isTouchable: true }),
    kitCatalogState({ id: 'sans-courante', backdrop: 'media' }),
    kitCatalogState({ id: 'degrade', backdrop: 'media', isTouchable: true }),
    kitCatalogState({ id: 'theme', backdrop: 'light', isTouchable: true }),
    kitCatalogState({ id: 'desactive', backdrop: 'media' }),
  ],
});

const solid = (id: string, token: string, name?: string): MeeshyColorDot => ({ id, fill: { solid: `var(${token})` }, name });

const DRAWING: readonly MeeshyColorDot[] = [
  solid('blanc', '--ios-on-media', 'Blanc'),
  solid('indigo', '--ios-indigo-500', 'Indigo'),
  solid('corail', '--ios-error', 'Corail'),
  solid('safran', '--ios-warning', 'Safran'),
  solid('emeraude', '--ios-success', 'Émeraude'),
  solid('ciel', '--ios-info', 'Ciel'),
  solid('amethyste', '--ios-purple-500', 'Améthyste'),
  solid('orange', '--ios-state-ephemeral', 'Orange'),
  solid('nuit', '--ios-indigo-950', 'Nuit'),
];

const TEXT: readonly MeeshyColorDot[] = [
  ...DRAWING,
  solid('bleu', '--ios-pinned', 'Bleu'),
  solid('lavande', '--ios-indigo-300', 'Lavande'),
  solid('pervenche', '--ios-indigo-400', 'Pervenche'),
  solid('rouge', '--ios-error-strong', 'Rouge'),
  solid('argent', '--ios-meesh-silver', 'Argent'),
];

const BACKGROUND: readonly MeeshyColorDot[] = [...TEXT, solid('violet', '--ios-purple-600'), solid('gris', '--ios-neutral-500'), solid('succes', '--ios-success-deep')];

const SPECIAL: readonly MeeshyColorDot[] = [
  { id: 'aucun', fill: 'hollow', name: 'Aucun' },
  { id: 'auto', fill: { solid: 'var(--ios-indigo-950)' }, name: 'Automatique', glyph: 'A' },
  { id: 'marque', fill: { gradient: ['var(--ios-indigo-500)', 'var(--ios-purple-500)'] }, name: 'Dégradé Meeshy' },
  { id: 'aube', fill: { gradient: ['var(--ios-error)', 'var(--ios-warning)'] }, name: 'Aube' },
];

const SHUFFLE = 'M2 4.5h2.5l6 7H14M2 11.5h2.5l1.8-2.1M9.7 6.6l.8-1.1H14M12 3.5l2 2-2 2M12 9.5l2 2-2 2';

function ShuffleGlyph() {
  return (
    <svg aria-hidden="true" width="1em" height="1em" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d={SHUFFLE} />
    </svg>
  );
}

type Sample = {
  readonly dots: readonly MeeshyColorDot[];
  readonly label: string;
  readonly width: number;
  readonly size?: MeeshyColorDotSize;
  readonly layout?: MeeshyColorDotsLayout;
  readonly tone?: MeeshyGlassTone;
  readonly ringless?: boolean;
  readonly disabled?: boolean;
  readonly shuffles?: boolean;
};

const SAMPLES: Readonly<Record<string, Sample>> = {
  texte: { dots: TEXT, label: 'Couleur du texte', width: 358, size: 32 },
  dessin: { dots: DRAWING, label: 'Couleur du trait', width: 338, layout: 'row' },
  fond: { dots: BACKGROUND, label: 'Arrière-plan', width: 342, shuffles: true },
  'sans-courante': { dots: DRAWING, label: 'Couleur du trait', width: 342, ringless: true },
  degrade: { dots: SPECIAL, label: 'Arrière-plan', width: 342 },
  theme: { dots: DRAWING, label: 'Couleur d’accent', width: 342, tone: 'theme' },
  desactive: { dots: DRAWING, label: 'Couleur du trait', width: 342, disabled: true },
};

const WORDS = { position: (position: string, total: string) => `Couleur ${position} sur ${total}` } as const;

const frame = (width: number): CSSProperties => ({ inlineSize: `${width / 16}rem`, maxInlineSize: '100%' });

function ColorDotsSample({ sample, isPressed }: { readonly sample: Sample; readonly isPressed: boolean }) {
  const [selection, setSelection] = useState<string | null>(sample.ringless === true ? null : (sample.dots[0]?.id ?? null));
  const shuffle = () => setSelection(sample.dots[Math.floor(Math.random() * sample.dots.length)]?.id ?? null);
  return (
    <div style={frame(sample.width)}>
      <MeeshyColorDots
        dots={sample.dots}
        selection={selection}
        label={sample.label}
        onSelect={setSelection}
        size={sample.size}
        layout={sample.layout}
        tone={sample.tone}
        disabled={sample.disabled}
        pressedDot={isPressed ? sample.dots[1]?.id : null}
        words={WORDS}
        locale="fr"
        trailing={sample.shuffles === true ? <MeeshyGlassButton label="Aléatoire" glyph={<ShuffleGlyph />} size={36} onPress={shuffle} /> : null}
      />
    </div>
  );
}

export const contentK07 = (state: MeeshyKitCatalogState, isPressed: boolean): ReactNode => {
  const sample = SAMPLES[state.id];
  if (sample === undefined) return null;
  const control = <ColorDotsSample sample={sample} isPressed={isPressed} />;
  if (state.id === 'theme') return control;
  return <Scene state={state}>{control}</Scene>;
};
