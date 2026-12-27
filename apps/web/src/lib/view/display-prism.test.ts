import { describe, expect, test } from 'bun:test';

import { prismFor, served } from '@/lib/api/prism';

import type { TranslationDisplayGateInput } from '@meeshy/shared/utils/translation-display-gate';

import { displayPrism } from './display-prism';

const reader = { interfaceLanguage: 'fr', readerLanguages: ['fr', 'en'] } as const;
const message = { originalLanguage: 'es', translations: { en: 'Hello', fr: 'Bonjour' }, original: 'Hola' } as const;
const shown = (input: Partial<TranslationDisplayGateInput>, kind?: 'post') =>
  served({ ...message, preferredLanguages: displayPrism({ ...reader, ...input }), ...(kind === undefined ? {} : { kind }) }).text;

describe('la porte d’affichage (#26314)', () => {
  test('sans réglage, l’original, même quand une traduction est prête', () => {
    expect(shown({})).toBe('Hola');
    expect(shown({ accountDisplay: 'original' })).toBe('Hola');
  });

  test('un réglage illisible vaut l’original', () => {
    expect(shown({ accountDisplay: 'peut-être', defaultRules: [{ source: 'es', target: 'fr', kind: '*', engine: '*' }] })).toBe('Hola');
  });

  test('le compte traduit, la conversation garde le dernier mot', () => {
    expect(shown({ accountDisplay: 'translated' })).toBe('Bonjour');
    expect(shown({ accountDisplay: 'translated', conversationDisplay: 'inherit' })).toBe('Bonjour');
    expect(shown({ accountDisplay: 'translated', conversationDisplay: 'original' })).toBe('Hola');
    expect(shown({ accountDisplay: 'original', conversationDisplay: 'translated' })).toBe('Bonjour');
  });

  test('une paire ouverte par le serveur traduit elle seule, pour son contenu seul', () => {
    const defaultRules = [{ source: 'es', target: 'en', kind: 'message', engine: '*' }] as const;
    expect(shown({ defaultRules })).toBe('Hello');
    expect(shown({ defaultRules }, 'post')).toBe('Hola');
    expect(shown({ defaultRules, accountDisplay: 'original' })).toBe('Hola');
  });

  test('le choix sur le contenu gagne toujours, et n’en sert jamais une autre', () => {
    const automatic = displayPrism({ ...reader, accountDisplay: 'translated' });
    const pick = (displayLanguage: string) => served({ ...message, preferredLanguages: prismFor({ readerLanguages: automatic, displayLanguage }) }).text;
    expect(pick('es')).toBe('Hola');
    expect(pick('en')).toBe('Hello');
    expect(pick('de')).toBe('Hola');
    expect(served({ ...message, preferredLanguages: prismFor({ readerLanguages: displayPrism(reader), displayLanguage: 'fr' }) }).text).toBe('Bonjour');
  });
});
