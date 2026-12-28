import { beforeAll, describe, expect, test } from 'bun:test';

import type { TranslationAction } from '@meeshy/shared/utils/translation-display';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from '@/lib/inline-interface-language-bootstrap.js';

import { translationMarkFlag, translationMarkOf, translationMarkTap } from './translation-mark-words';

type Shown = Exclude<TranslationAction, { readonly action: 'none' }>;
type Translate = Extract<TranslationAction, { readonly action: 'translate' }>;

const into = (state: Translate['state'], extra: Partial<Pick<Translate, 'stage' | 'progress'>> = {}): Shown => ({ action: 'translate', language: 'fr', state, ...extra });
const ORIGINAL: Shown = { action: 'show-original' };

beforeAll(async () => {
  await Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map(loadInterfaceCatalog));
});

describe('ce que la marque dit, état par état (#26426, loi 4)', () => {
  test('à un geste : « Voir en français », que la version soit prête ou à demander', () => {
    for (const state of ['ready', 'request'] as const) {
      const mark = translationMarkOf('fr', into(state));
      expect(mark.words.showTranslation).toBe('Voir en français');
      expect(mark.status).toBeUndefined();
      expect(mark.isShowingOriginal).toBe(true);
    }
  });

  test('en cours : « Traduction en cours… », avec la mesure du moteur quand il en donne une', () => {
    expect(translationMarkOf('fr', into('pending'))).toMatchObject({ status: 'pending', words: { showTranslation: 'Traduction en cours…' } });
    expect(translationMarkOf('fr', into('pending')).progress).toBeUndefined();
    expect(translationMarkOf('fr', into('pending', { stage: 'text', progress: 0.4 }))).toMatchObject({ status: 'pending', progress: 0.4, words: { showTranslation: 'Traduction en cours…' } });
  });

  test('un vocal nomme son étape : « Transcription… », puis « Traduction de la voix… »', () => {
    expect(translationMarkOf('fr', into('pending', { stage: 'transcription' })).words.showTranslation).toBe('Transcription…');
    expect(translationMarkOf('fr', into('pending', { stage: 'voice' })).words.showTranslation).toBe('Traduction de la voix…');
  });

  test('en attente du réseau, à retenter, indisponible : chacun son mot', () => {
    expect(translationMarkOf('fr', into('waiting'))).toMatchObject({ status: 'waiting', words: { showTranslation: 'En attente du réseau' } });
    expect(translationMarkOf('fr', into('failed'))).toMatchObject({ status: 'failed', words: { showTranslation: 'Réessayer' } });
    expect(translationMarkOf('fr', into('unavailable'))).toMatchObject({ status: 'unavailable', words: { showTranslation: 'Indisponible en français' } });
  });

  test('traduit : « Voir l’original », sans état', () => {
    const mark = translationMarkOf('fr', ORIGINAL);
    expect(mark.words.showOriginal).toBe('Voir l’original');
    expect(mark.isShowingOriginal).toBe(false);
    expect(mark.status).toBeUndefined();
  });

  test('dans les sept langues, aucun état ne porte le mot d’un autre', () => {
    const STATES: readonly Shown[] = [into('request'), into('pending'), into('pending', { stage: 'transcription' }), into('pending', { stage: 'voice' }), into('waiting'), into('failed'), into('unavailable')];
    for (const language of SUPPORTED_INTERFACE_LANGUAGES) {
      const said = STATES.map((action) => translationMarkOf(language, action).words.showTranslation);
      expect(new Set(said).size).toBe(STATES.length);
      for (const word of said) expect(word.trim()).not.toBe('');
    }
  });
});

describe('ce que la marque dit d’un geste, et dans quelle langue (#26430, loi 8)', () => {
  test('la langue promise est nommée, le retour aussi', () => {
    expect(translationMarkOf('fr', into('request')).words).toMatchObject({ saidTranslation: 'Traduit en français', saidOriginal: 'Original affiché' });
  });

  test('une autre langue choisie dans la feuille est celle qui se nomme', () => {
    expect(translationMarkOf('fr', ORIGINAL, 'de')).toMatchObject({ chosen: 'de', words: { saidTranslation: 'Traduit en allemand' } });
    expect(translationMarkOf('fr', into('request'), 'es').words.saidTranslation).toBe('Traduit en français');
  });

  test('dans les sept langues, le résultat a ses mots et la marque dit leur langue', () => {
    for (const language of SUPPORTED_INTERFACE_LANGUAGES) {
      const mark = translationMarkOf(language, into('pending'));
      expect(mark.lang).toBe(language);
      const { saidTranslation, saidOriginal, translated, showTranslation } = mark.words;
      expect(new Set([saidTranslation, saidOriginal, translated, showTranslation]).size).toBe(4);
      expect(saidTranslation).not.toContain('{language}');
    }
  });
});

describe('sous un vocal, la version s’écoute (#26429, loi 7)', () => {
  test('« Écouter en français », puis « Écouter l’original »', () => {
    for (const state of ['ready', 'request'] as const) expect(translationMarkOf('fr', into(state), undefined, true).words.showTranslation).toBe('Écouter en français');
    expect(translationMarkOf('fr', ORIGINAL, 'fr', true).words.showOriginal).toBe('Écouter l’original');
  });

  test('ce qui court, attend ou échoue garde son mot', () => {
    for (const state of ['pending', 'waiting', 'failed', 'unavailable'] as const) {
      expect(translationMarkOf('fr', into(state), undefined, true).words.showTranslation).toBe(translationMarkOf('fr', into(state)).words.showTranslation);
    }
  });

  test('les sept langues disent « écouter » autrement que « voir »', () => {
    for (const language of SUPPORTED_INTERFACE_LANGUAGES) {
      expect(translationMarkOf(language, into('ready'), undefined, true).words.showTranslation).not.toBe(translationMarkOf(language, into('ready')).words.showTranslation);
      expect(translationMarkOf(language, ORIGINAL, 'fr', true).words.showOriginal).not.toBe(translationMarkOf(language, ORIGINAL, 'fr').words.showOriginal);
    }
  });
});

describe('dans une conversation, le drapeau de la langue que le toucher donne (#26779)', () => {
  test('la langue proposée, dans tous les états', () => {
    for (const state of ['ready', 'request', 'pending', 'waiting', 'failed', 'unavailable'] as const) expect(translationMarkFlag(into(state), 'en')).toBe('🇫🇷');
  });

  test('traduit : la langue d’origine du message, sans sa région', () => {
    expect([translationMarkFlag(ORIGINAL, 'en'), translationMarkFlag(ORIGINAL, 'es-MX'), translationMarkFlag(ORIGINAL, 'ES')]).toEqual(['🇬🇧', '🇪🇸', '🇪🇸']);
  });

  test('une langue sans drapeau connu se montre par son code court ; une langue inconnue n’en invente aucun', () => {
    expect([translationMarkFlag(ORIGINAL, 'xx'), translationMarkFlag(ORIGINAL, 'xx-Latn')]).toEqual(['XX', 'XX']);
    expect([translationMarkFlag(ORIGINAL, ''), translationMarkFlag(ORIGINAL, '  ')]).toEqual([undefined, undefined]);
  });
});

describe('ce que fait un toucher, état par état (#26426, loi 4)', () => {
  test('à un geste et après un échec à retenter : on montre la langue, donc on la demande si elle manque', () => {
    for (const state of ['ready', 'request', 'failed'] as const) expect(translationMarkTap(into(state))).toEqual({ does: 'show', language: 'fr' });
  });

  test('en cours et en attente du réseau : rien, la demande n’est jamais relancée', () => {
    for (const state of ['pending', 'waiting'] as const) expect(translationMarkTap(into(state))).toEqual({ does: 'nothing' });
  });

  test('indisponible : la feuille, qui dit la raison et propose les autres langues', () => {
    expect(translationMarkTap(into('unavailable'))).toEqual({ does: 'explore' });
  });

  test('traduit : le même endroit ramène l’original', () => {
    expect(translationMarkTap(ORIGINAL)).toEqual({ does: 'show', language: null });
  });
});
