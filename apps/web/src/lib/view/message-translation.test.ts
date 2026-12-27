import { describe, expect, test } from 'bun:test';

import type { TranslationFailureCode, TranslationRequest, TranslationStage } from '@meeshy/shared/types/translation-request';
import { contentTranslationAction, type TranslationOfferSettings } from '@meeshy/shared/utils/translation-offer';
import { translationEntriesForContent, type TranslationEntries, type TranslationEntry } from '@meeshy/shared/utils/translation-request-ledger';

import type { Message } from '@/lib/api/types';


const AT = '2026-12-24T09:00:00.000Z';
const SETTINGS: TranslationOfferSettings = { interfaceLanguage: 'fr', readerLanguages: ['fr'] };
const ENGLISH = { kind: 'message', originalLanguage: 'en', languages: [] } as const;

const entryOf = (over: Partial<TranslationRequest> & { readonly isUnsent?: boolean; readonly place?: TranslationEntry['place'] } = {}): TranslationEntry => {
  const { isUnsent = false, place = null, ...request } = over;
  return {
    request: {
      target: { kind: 'message', id: 'm-1' },
      sourceLanguage: 'en',
      targetLanguage: 'fr',
      contentVersion: 'v1',
      engine: 'meeshy',
      stages: [{ kind: 'text', state: 'pending' }],
      state: 'pending',
      failure: null,
      requestedAt: AT,
      updatedAt: AT,
      ...request,
    },
    place,
    isAnnounced: false,
    isUnsent,
  };
};

const failedWith = (failure: TranslationFailureCode, over: Parameters<typeof entryOf>[0] = {}): TranslationEntry =>
  entryOf({ state: 'failed', failure, stages: [{ kind: 'text', state: 'failed', failure }], ...over });

const actionOf = (over: Partial<Parameters<typeof contentTranslationAction>[0]> = {}) =>
  contentTranslationAction({ content: ENGLISH, settings: SETTINGS, chosen: undefined, requests: [], canRequest: true, isOnline: true, ...over });

describe('l’offre sous un contenu remet à la loi les demandes de l’appareil et le réseau (#26426)', () => {
  test('sans demande, elle propose la langue de l’interface', () => {
    expect(actionOf()).toEqual({ action: 'translate', language: 'fr', state: 'request' });
  });

  test('une demande qui court se dit en cours, avec son étape et sa mesure', () => {
    const stages: readonly TranslationStage[] = [{ kind: 'transcription', state: 'ready' }, { kind: 'text', state: 'ready' }, { kind: 'voice', state: 'running', progress: 0.25 }];
    expect(actionOf({ chosen: 'fr', requests: [entryOf()] })).toEqual({ action: 'translate', language: 'fr', state: 'pending' });
    expect(actionOf({ chosen: 'fr', requests: [entryOf({ state: 'running', stages: [...stages] })] })).toEqual({ action: 'translate', language: 'fr', state: 'pending', stage: 'voice', progress: 0.25 });
  });

  test('gardée sur l’appareil, hors ligne : elle attend le réseau ; le réseau revenu, elle court', () => {
    const kept = [entryOf({ isUnsent: true })];
    expect(actionOf({ chosen: 'fr', requests: kept, isOnline: false })).toEqual({ action: 'translate', language: 'fr', state: 'waiting' });
    expect(actionOf({ chosen: 'fr', requests: kept, isOnline: true })).toEqual({ action: 'translate', language: 'fr', state: 'pending' });
  });

  test('ce que l’appareil traduit lui-même n’attend pas le réseau', () => {
    expect(actionOf({ chosen: 'fr', requests: [entryOf({ isUnsent: true, engine: 'device' })], isOnline: false })).toEqual({ action: 'translate', language: 'fr', state: 'pending' });
  });

  test('après un échec le choix tombe, et la marque dit de réessayer tant que la demande est gardée', () => {
    expect(actionOf({ chosen: 'fr', requests: [failedWith('timeout')] })).toEqual({ action: 'translate', language: 'fr', state: 'failed' });
    expect(actionOf({ chosen: undefined, requests: [failedWith('unavailable')] })).toEqual({ action: 'translate', language: 'fr', state: 'failed' });
    expect(actionOf({ chosen: 'fr', requests: [] })).toEqual({ action: 'translate', language: 'fr', state: 'request' });
  });

  test('un échec définitif, ou plus aucun droit de demander : indisponible', () => {
    for (const failure of ['unsupported-pair', 'not-allowed', 'content-gone'] as const)
      expect(actionOf({ chosen: 'fr', requests: [failedWith(failure)] })).toEqual({ action: 'translate', language: 'fr', state: 'unavailable' });
    expect(actionOf({ chosen: 'fr', requests: [failedWith('timeout')], canRequest: false })).toEqual({ action: 'translate', language: 'fr', state: 'unavailable' });
  });

  test('la version arrivée, la demande ne dit plus rien : on lit le français, l’original est à un geste', () => {
    expect(actionOf({ content: { ...ENGLISH, languages: ['fr'] }, chosen: 'fr', requests: [failedWith('timeout')] })).toEqual({ action: 'show-original' });
  });

  test('l’échec d’une autre langue, choisie dans la feuille, ne change pas ce que la marque propose', () => {
    expect(actionOf({ chosen: 'de', requests: [failedWith('timeout', { targetLanguage: 'de' })] })).toEqual({ action: 'translate', language: 'fr', state: 'request' });
  });
});

describe('les demandes d’un message, dans sa version courante (#26426)', () => {
  const entriesOf = (...entries: readonly TranslationEntry[]): TranslationEntries => Object.fromEntries(entries.map((entry, index) => [`k${index}`, entry]));
  const messageOf = (over: Partial<Pick<Message, 'id' | 'editedAt'>> = {}): Pick<Message, 'id' | 'editedAt'> => ({ id: 'm-1', ...over });

  test('celles de son texte et de ses vocaux, retrouvées par le lieu où il se lit', () => {
    const text = entryOf();
    const voice = entryOf({ target: { kind: 'attachment', id: 'a-1' }, place: { kind: 'message', conversationId: 'c-1', messageId: 'm-1' } });
    const other = entryOf({ target: { kind: 'message', id: 'm-2' } });
    const elsewhere = entryOf({ target: { kind: 'attachment', id: 'a-9' }, place: { kind: 'message', conversationId: 'c-1', messageId: 'm-2' } });
    expect(translationEntriesForContent(entriesOf(text, voice, other, elsewhere), messageOf())).toEqual([text, voice]);
  });

  test('une demande d’avant la dernière modification du texte ne dit plus rien', () => {
    const stale = failedWith('timeout', { requestedAt: '2026-12-24T09:00:00.000Z' });
    const fresh = failedWith('timeout', { targetLanguage: 'de', requestedAt: '2026-12-24T09:10:00.000Z' });
    const edited = messageOf({ editedAt: new Date('2026-12-24T09:05:00.000Z') });
    expect(translationEntriesForContent(entriesOf(stale, fresh), edited)).toEqual([fresh]);
    expect(translationEntriesForContent(entriesOf(stale, fresh), messageOf())).toEqual([stale, fresh]);
  });
});
