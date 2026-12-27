import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { join } from 'node:path';

import { staticClosure, WEB_SRC } from '@/test-support/static-import-graph';

import { choiceJudgeStore } from './choices';
import { translationRequestStore } from './request-store';
import './standing-language';

const story = { id: 'story-1', originalLanguage: 'es', languages: [] };
const target = { kind: 'post', id: 'story-1' } as const;
const judged = (chosen: string | undefined) => {
  const { judge } = choiceJudgeStore.getState();
  return judge(story, chosen);
};

describe('la règle branchée sur les écrans ouverts avant tout geste (#26433)', () => {
  beforeEach(() => translationRequestStore.bind('u1'));
  afterEach(() => translationRequestStore.bind(null));

  test('une langue demandée se lit tant que sa demande court, et tombe quand elle échoue', () => {
    translationRequestStore.begin({ target, language: 'fr', engine: 'meeshy', place: null, mayReachServer: true, now: 1 });
    expect(judged('fr')).toBe('fr');

    const [key] = Object.keys(translationRequestStore.store.getState().entries);
    translationRequestStore.settle(key!, { state: 'failed', failure: 'timeout' }, 2);
    expect(judged('fr')).toBeUndefined();
  });

  test('la langue d’origine choisie se lit toujours', () => expect(judged('es')).toBe('es'));

  test('la feuille d’une story amène la règle avec elle', () => {
    expect(staticClosure(join(WEB_SRC, 'components/content-translation-sheet.tsx')).has(join(WEB_SRC, 'lib/translation/standing-language.ts'))).toBe(true);
  });
});
