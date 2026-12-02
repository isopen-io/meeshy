import type { CSSProperties, ReactNode } from 'react';

import { MeeshySegmented, type MeeshySegmentedOption, type MeeshySegmentedTone } from '../meeshy-segmented';
import { kitCatalogEntry, kitCatalogState, type MeeshyKitCatalogState } from '../meeshy-kit-catalog';

import { Scene } from './k01';

export const entryK03 = kitCatalogEntry({
  key: 'K03',
  name: 'MeeshySegmented',
  states: [
    kitCatalogState({ id: 'deux', boardView: 'S2', backdrop: 'media', isTouchable: true }),
    kitCatalogState({ id: 'deux-second', boardView: 'A3', backdrop: 'dark', isTouchable: true }),
    kitCatalogState({ id: 'trois', boardView: 'A10', backdrop: 'media', isTouchable: true }),
    kitCatalogState({ id: 'trois-libelle', boardView: 'A13', backdrop: 'dark', isTouchable: true }),
    kitCatalogState({ id: 'trois-feuille', boardView: 'A14', backdrop: 'light', isTouchable: true }),
    kitCatalogState({ id: 'quatre', boardView: 'A2', backdrop: 'media', isTouchable: true }),
    kitCatalogState({ id: 'theme', backdrop: 'light', isTouchable: true }),
    kitCatalogState({ id: 'rtl', backdrop: 'dark', isTouchable: true }),
    kitCatalogState({ id: 'desactive', backdrop: 'media' }),
  ],
});

type Sample = {
  readonly label: string;
  readonly role?: 'choice' | 'tabs';
  readonly tone?: MeeshySegmentedTone;
  readonly options: readonly MeeshySegmentedOption<string>[];
  readonly value: string;
  readonly pressed: string;
  readonly disabled?: boolean;
  readonly dir?: 'rtl';
};

const SAMPLES: Readonly<Record<string, Sample>> = {
  deux: {
    label: 'Ajuster',
    options: [
      { id: 'fit', title: 'Ajuster' },
      { id: 'fill', title: 'Remplir' },
    ],
    value: 'fit',
    pressed: 'fill',
  },
  'deux-second': {
    label: 'Contour',
    role: 'tabs',
    options: [
      { id: 'none', title: 'Aucun' },
      { id: 'outline', title: 'Contour' },
    ],
    value: 'outline',
    pressed: 'none',
  },
  trois: {
    label: 'Effets de visage',
    role: 'tabs',
    options: [
      { id: 'soft', title: 'Doux' },
      { id: 'sharp', title: 'Net' },
      { id: 'glow', title: 'Halo lumineux' },
    ],
    value: 'soft',
    pressed: 'glow',
  },
  'trois-libelle': {
    label: 'Courbe',
    options: [
      { id: 'low', title: 'Bas' },
      { id: 'mid', title: 'Milieu' },
      { id: 'high', title: 'Haut' },
    ],
    value: 'mid',
    pressed: 'high',
  },
  'trois-feuille': {
    label: 'Fond de la scène',
    options: [
      { id: 'color', title: 'Couleur' },
      { id: 'photo', title: 'Photo' },
      { id: 'video', title: 'Vidéo' },
    ],
    value: 'photo',
    pressed: 'video',
  },
  quatre: {
    label: 'Gras',
    options: [
      { id: 'w1', title: 'Fin' },
      { id: 'w2', title: 'Léger' },
      { id: 'w3', title: 'Normal' },
      { id: 'w4', title: 'Gras' },
    ],
    value: 'w4',
    pressed: 'w1',
  },
  theme: {
    label: 'Mode',
    tone: 'theme',
    options: [
      { id: 'clair', title: 'Clair' },
      { id: 'sombre', title: 'Sombre' },
    ],
    value: 'clair',
    pressed: 'sombre',
  },
  rtl: {
    label: 'Sens',
    dir: 'rtl',
    options: [
      { id: 'un', title: 'Un' },
      { id: 'deux', title: 'Deux' },
      { id: 'trois', title: 'Trois' },
    ],
    value: 'un',
    pressed: 'trois',
  },
  desactive: {
    label: 'Indisponible',
    disabled: true,
    options: [
      { id: 'a', title: 'Alpha' },
      { id: 'b', title: 'Bravo' },
    ],
    value: 'a',
    pressed: 'b',
  },
};

const FRAME: CSSProperties = { inlineSize: '320px', maxInlineSize: '100%' };

export const contentK03 = (state: MeeshyKitCatalogState, isPressed: boolean): ReactNode => {
  const sample = SAMPLES[state.id];
  if (sample === undefined) return null;
  const control = (
    <div style={FRAME} dir={sample.dir}>
      <MeeshySegmented
        label={sample.label}
        value={sample.value}
        options={sample.options}
        role={sample.role ?? 'choice'}
        tone={sample.tone ?? 'media'}
        disabled={sample.disabled ?? false}
        pressed={isPressed ? sample.pressed : undefined}
        onChange={() => undefined}
      />
    </div>
  );
  if (state.id === 'theme' || state.id === 'trois-feuille') return control;
  return <Scene state={state}>{control}</Scene>;
};
