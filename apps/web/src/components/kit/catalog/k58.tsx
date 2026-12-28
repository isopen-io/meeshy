import type { CSSProperties, ReactNode } from 'react';

import { resolveTranslationSheet, type TranslationSheetInput } from '@meeshy/shared/utils/translation-sheet';

import { spokenLanguageName } from '@/lib/view/language-name';
import { useTranslationSheetWords } from '@/lib/view/translation-sheet-words';

import { MeeshyAnchoredSheetFace } from '../meeshy-anchored-sheet';
import { kitCatalogEntry, kitCatalogState, type MeeshyKitCatalogState } from '../meeshy-kit-catalog';
import { MeeshyTranslationSheetContent } from '../meeshy-translation-sheet';
import { Scene } from './k01';

/** LA FEUILLE DE TRADUCTION AU CATALOGUE (K58, #26313) — chaque état rendu par la loi partagée, jamais dessiné à la main. */
export const entryK58 = kitCatalogEntry({
  key: 'K58',
  name: 'MeeshyTranslationSheet',
  states: [
    kitCatalogState({ id: 'offre', backdrop: 'light', isTouchable: true }),
    kitCatalogState({ id: 'prete', backdrop: 'light', isTouchable: true }),
    kitCatalogState({ id: 'en-cours', backdrop: 'light' }),
    kitCatalogState({ id: 'echec', backdrop: 'light', isTouchable: true }),
    kitCatalogState({ id: 'partielle', backdrop: 'light', isTouchable: true }),
    kitCatalogState({ id: 'voix', backdrop: 'light', isTouchable: true }),
    kitCatalogState({ id: 'appareil', backdrop: 'light' }),
    kitCatalogState({ id: 'hors-ligne', backdrop: 'light' }),
    kitCatalogState({ id: 'chiffre', backdrop: 'light' }),
    kitCatalogState({ id: 'reglage-conversation', backdrop: 'light', isTouchable: true }),
    kitCatalogState({ id: 'reglage-compte', backdrop: 'light', isTouchable: true }),
    kitCatalogState({ id: 'chargement', backdrop: 'light' }),
    kitCatalogState({ id: 'sur-media', backdrop: 'media', isTouchable: true }),
  ],
});

type Request = TranslationSheetInput['requests'][number];
type Stage = Request['stages'][number];
const stage = (over: Partial<Stage>): Stage => ({ kind: 'text', state: 'running', ...over });
const request = (over: Partial<Request>): Request => ({ targetLanguage: 'fr', state: 'running', stages: [stage({})], failure: null, ...over });

const BASE: TranslationSheetInput = {
  originalLanguage: 'es',
  displayedLanguage: null,
  availableLanguages: [],
  requests: [],
  interfaceLanguage: 'fr',
  profileLanguages: ['fr', 'en'],
  supportedLanguages: ['fr', 'en', 'es', 'de', 'ar', 'pt', 'it'],
  engine: { use: 'meeshy' },
  transcript: 'none',
};
const READY = { availableLanguages: ['fr', 'en'], displayedLanguage: 'fr' } as const;

const SAMPLES: Readonly<Record<string, Partial<TranslationSheetInput>>> = {
  offre: {},
  prete: READY,
  'en-cours': { requests: [request({ stages: [stage({ progress: 0.42 })] }), request({ targetLanguage: 'en', stages: [stage({ kind: 'voice' })] })] },
  echec: { requests: [request({ state: 'failed', failure: 'timeout', stages: [stage({ state: 'failed', failure: 'timeout' })] })] },
  partielle: { ...READY, requests: [request({ state: 'partial', failure: 'unavailable', stages: [stage({ state: 'ready' }), stage({ kind: 'voice', state: 'failed', failure: 'unavailable' })] })] },
  voix: { transcript: 'absent' },
  appareil: { engine: { use: 'device', asksDownload: false, keepsResult: true } },
  'hors-ligne': { ...READY, engine: { use: 'none', reason: 'offline' } },
  chiffre: { engine: { use: 'none', reason: 'encrypted' } },
  'reglage-conversation': { setting: { scope: 'conversation', hasAccount: true, conversationDisplay: 'inherit', accountDisplay: 'original' } },
  'reglage-compte': { ...READY, setting: { scope: 'account', hasAccount: true, accountDisplay: 'translated' } },
  'sur-media': { ...READY, setting: { scope: 'account', hasAccount: true, accountDisplay: 'translated' } },
};

const noop = (): void => {};

const Sample = ({ state }: { readonly state: MeeshyKitCatalogState }) => {
  const words = useTranslationSheetWords('fr');
  if (words === null) return null;
  const sample = SAMPLES[state.id];
  return (
    <MeeshyAnchoredSheetFace title={words.title} closeLabel={words.close} surface={state.backdrop === 'media' ? 'dark' : 'theme'}>
      <MeeshyTranslationSheetContent
        sheet={sample === undefined ? null : resolveTranslationSheet({ ...BASE, ...sample })}
        words={words}
        languageName={spokenLanguageName}
        onDisplay={noop}
        onRequest={noop}
        onReport={noop}
        onSettingChange={noop}
        tone={state.backdrop === 'media' ? 'deep' : 'theme'}
        {...(state.id === 'voix' ? { onTranscribe: noop, onCorrectSpokenLanguage: noop } : {})}
      />
    </MeeshyAnchoredSheetFace>
  );
};

export const contentK58 = (state: MeeshyKitCatalogState): ReactNode => (
  <Scene state={state}>
    <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', width: 340, maxWidth: '100%', minHeight: 320, '--kit-sheet-available': '900px' } as CSSProperties}>
      <Sample state={state} />
    </div>
  </Scene>
);
