import { afterEach, describe, expect, test } from 'bun:test';

import { loadTranslationSheetCatalog } from '../i18n-translation-sheet-catalog';
import { currentInterfaceLanguage } from '../interface-language';
import { clearFeedbackPill, feedbackPillStore } from '../view/feedback-pill';
import { createTranslationQuality, noteReading, reportIncorrectTranslation } from './quality';

type Sent = { readonly method: string; readonly path: string; readonly body?: unknown };

const setup = (source: 'gateway' | 'fixtures' = 'gateway') => {
  const sent: Sent[] = [];
  const request = (async (call: Sent) => {
    sent.push(call);
    throw new Error('hors ligne');
  }) as unknown as Parameters<typeof createTranslationQuality>[0]['transport']['request'];
  return { sent, tell: createTranslationQuality({ source, transport: { request } }) };
};
const ENGLISH = { contentId: 'm-1', kind: 'message', originalLanguage: 'en' } as const;

describe('ce qu’une personne fait d’une traduction (#26319)', () => {
  afterEach(() => clearFeedbackPill());

  test('un signalement ne porte que les langues, le moteur et le type de contenu', async () => {
    await loadTranslationSheetCatalog(currentInterfaceLanguage());
    const { sent, tell } = setup();
    reportIncorrectTranslation({ ...ENGLISH, language: 'fr' }, tell);
    expect(sent).toEqual([
      { method: 'POST', path: '/api/v1/translation-quality', body: { signal: 'incorrect', sourceLanguage: 'en', targetLanguage: 'fr', engine: 'meeshy', kind: 'message' } },
    ]);
    expect(feedbackPillStore.getState().current?.kind).toBe('success');
  });

  test('afficher puis quitter une traduction compte une fois chacun', () => {
    const { sent, tell } = setup();
    const read = { ...ENGLISH, isThere: true };
    noteReading({ ...read, from: 'en', to: 'fr' }, tell);
    noteReading({ ...read, from: 'fr', to: 'en' }, tell);
    noteReading({ ...read, from: 'en', to: 'fr' }, tell);
    expect(sent.map(({ body }) => (body as { signal: string; targetLanguage: string })).map(({ signal, targetLanguage }) => `${signal} ${targetLanguage}`)).toEqual(['shown fr', 'returned fr']);
  });

  test('une version à demander ne compte pas ici, ni rechoisir la même', () => {
    const { sent, tell } = setup();
    noteReading({ ...ENGLISH, from: 'en', to: 'fr', isThere: false }, tell);
    noteReading({ ...ENGLISH, from: 'en', to: 'en-US', isThere: true }, tell);
    expect(sent).toEqual([]);
  });

  test('hors de la passerelle, rien ne part', () => {
    const { sent, tell } = setup('fixtures');
    tell('incorrect', { ...ENGLISH, language: 'fr' });
    expect(sent).toEqual([]);
  });
});
