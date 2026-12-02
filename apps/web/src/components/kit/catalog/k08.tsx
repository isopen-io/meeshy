import { useState, type CSSProperties, type ReactNode } from 'react';

import { MeeshyField, MeeshyFieldCounter, type MeeshyFieldProps, type MeeshyFieldWords } from '../meeshy-field';
import { kitCatalogEntry, kitCatalogState, type MeeshyKitCatalogState } from '../meeshy-kit-catalog';

import { Scene } from './k01';

export const entryK08 = kitCatalogEntry({
  key: 'K08',
  name: 'MeeshyField',
  states: [
    kitCatalogState({ id: 'recherche-vide', boardView: 'A16', backdrop: 'dark', isTouchable: true }),
    kitCatalogState({ id: 'recherche-texte', boardView: 'A18', backdrop: 'dark', isTouchable: true }),
    kitCatalogState({ id: 'occupe', backdrop: 'dark' }),
    kitCatalogState({ id: 'hashtag', boardView: 'A17', backdrop: 'dark', isTouchable: true }),
    kitCatalogState({ id: 'phrase-compteur', boardView: 'P5', backdrop: 'media', isTouchable: true }),
    kitCatalogState({ id: 'plafond', backdrop: 'media', isTouchable: true }),
    kitCatalogState({ id: 'paragraphe', boardView: 'O9', backdrop: 'media', isTouchable: true }),
    kitCatalogState({ id: 'temps', boardView: 'O10', backdrop: 'media', isTouchable: true }),
    kitCatalogState({ id: 'theme', backdrop: 'light', isTouchable: true }),
    kitCatalogState({ id: 'desactive', backdrop: 'media' }),
  ],
});

const WORDS: MeeshyFieldWords = {
  clear: 'Effacer',
  busy: 'En cours',
  limitReached: 'Limite de caractères atteinte',
  spokenCount: (count, limit) => `${count} caractères sur ${limit}`,
};

type Sample = {
  readonly field: Omit<MeeshyFieldProps, 'text' | 'onChange' | 'words'>;
  readonly initial: string;
  readonly width: number;
  readonly hostedLimit?: number;
};

const SEARCH_ICON = { icon: 'search' } as const;

const SAMPLES: Readonly<Record<string, Sample>> = {
  'recherche-vide': { field: { label: 'Rechercher', input: 'search', prompt: 'Rechercher', leading: SEARCH_ICON }, initial: '', width: 358 },
  'recherche-texte': { field: { label: 'Rechercher', input: 'search', leading: SEARCH_ICON }, initial: 'Marché', width: 358 },
  occupe: { field: { label: 'Rechercher', input: 'search', leading: SEARCH_ICON, isBusy: true }, initial: 'Marché', width: 358 },
  hashtag: { field: { label: 'Hashtag', input: 'token', prompt: 'Ajouter un hashtag', leading: { glyph: '#' } }, initial: 'vacances', width: 342 },
  'phrase-compteur': { field: { label: 'Titre', input: 'sentence', limit: 60, counter: 'inline' }, initial: 'Une journée à Lisbonne', width: 342 },
  plafond: { field: { label: 'Titre', input: 'sentence', limit: 60, counter: 'inline' }, initial: 'Une journée à Lisbonne, entre fado et pastéis de nata, à dix', width: 342 },
  paragraphe: { field: { label: 'Description', input: 'paragraph', caption: 'Description', limit: 1000, counter: 'hosted' }, initial: 'Un texte posé sur plusieurs lignes, comme une légende.', width: 342, hostedLimit: 1000 },
  temps: { field: { label: 'Début', input: 'numeric', caption: 'Début' }, initial: '0:02', width: 168 },
  theme: { field: { label: 'Nom', input: 'token', prompt: 'Nom', tone: 'theme' }, initial: 'Indigo', width: 342 },
  desactive: { field: { label: 'Rechercher', input: 'search', disabled: true, leading: SEARCH_ICON }, initial: 'Marché', width: 358 },
};

const TEMPS_FIN: Sample = { field: { label: 'Fin', input: 'numeric', caption: 'Fin' }, initial: '0:08', width: 168 };

const frame = (width: number): CSSProperties => ({ inlineSize: `${width / 16}rem`, maxInlineSize: '100%' });

function FieldSample({ sample }: { readonly sample: Sample }) {
  const [text, setText] = useState(sample.initial);
  return (
    <div style={frame(sample.width)}>
      <MeeshyField {...sample.field} text={text} onChange={setText} words={WORDS} />
      {sample.hostedLimit !== undefined ? <MeeshyFieldCounter count={text.length} limit={sample.hostedLimit} locale="fr" words={WORDS} /> : null}
    </div>
  );
}

export const contentK08 = (state: MeeshyKitCatalogState, _isPressed: boolean): ReactNode => {
  if (state.id === 'temps') {
    return (
      <Scene state={state}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.625rem' }}>
          <FieldSample sample={SAMPLES.temps ?? TEMPS_FIN} />
          <FieldSample sample={TEMPS_FIN} />
        </div>
      </Scene>
    );
  }
  const sample = SAMPLES[state.id];
  if (sample === undefined) return null;
  const control = <FieldSample sample={sample} />;
  if (state.id === 'theme') return control;
  return <Scene state={state}>{control}</Scene>;
};
