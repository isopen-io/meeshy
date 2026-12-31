import { describe, expect, test } from 'bun:test';

import type { SafeStorage } from '@/lib/storage';

import { COMPOSE_LANGUAGE_MEMORY_CAP, composeLanguageMemory, composeLanguagePort } from './compose-language-memory';

/** LA LANGUE QU'UNE CONVERSATION RETIENT (#26727) — par compte, sur l'appareil ; un code, jamais un texte ; rien n'y échoue. */
const storage = (): SafeStorage & { readonly raw: Map<string, string> } => {
  const raw = new Map<string, string>();
  return { raw, getItem: (key) => raw.get(key) ?? null, setItem: (key, value) => void raw.set(key, value), removeItem: (key) => void raw.delete(key) };
};
const refusing: SafeStorage = {
  getItem: () => {
    throw new Error('refusé');
  },
  setItem: () => {
    throw new Error('plein');
  },
  removeItem: () => undefined,
};

describe('la langue retenue par conversation', () => {
  test('survit à un rechargement, conversation par conversation', () => {
    const disk = storage();
    const memory = composeLanguageMemory(disk);
    memory.remember('u_a', 'c-1', 'en');
    memory.remember('u_a', 'c-2', 'es');
    const reloaded = composeLanguageMemory(disk);
    expect([reloaded.languageOf('u_a', 'c-1'), reloaded.languageOf('u_a', 'c-2'), reloaded.languageOf('u_a', 'c-3')]).toEqual(['en', 'es', null]);
  });

  test('la dernière langue écrite remplace la précédente', () => {
    const disk = storage();
    const memory = composeLanguageMemory(disk);
    memory.remember('u_a', 'c-1', 'en');
    memory.remember('u_a', 'c-1', 'fr');
    expect(composeLanguageMemory(disk).languageOf('u_a', 'c-1')).toBe('fr');
    expect(disk.raw.get('meeshy.compose-language.u_a')).toBe('[["c-1","fr"]]');
  });

  test('un autre compte du même navigateur garde sa propre mémoire, sous une clé que la déconnexion efface', () => {
    const disk = storage();
    composeLanguageMemory(disk).remember('u_a', 'c-1', 'en');
    expect(composeLanguageMemory(disk).languageOf('u_b', 'c-1')).toBeNull();
    expect([...disk.raw.keys()]).toEqual(['meeshy.compose-language.u_a']);
  });

  test('la mémoire est bornée : les conversations les plus anciennes sortent', () => {
    const disk = storage();
    const memory = composeLanguageMemory(disk);
    Array.from({ length: COMPOSE_LANGUAGE_MEMORY_CAP + 1 }, (_, index) => `c-${index}`).forEach((id) => memory.remember('u_a', id, 'en'));
    const reloaded = composeLanguageMemory(disk);
    expect([reloaded.languageOf('u_a', 'c-0'), reloaded.languageOf('u_a', `c-${COMPOSE_LANGUAGE_MEMORY_CAP}`)]).toEqual([null, 'en']);
  });

  test('un stockage qui refuse tout ne lève rien, et la mémoire tient tant que l’app est ouverte', () => {
    const memory = composeLanguageMemory(refusing);
    expect(memory.languageOf('u_a', 'c-1')).toBeNull();
    expect(() => memory.remember('u_a', 'c-1', 'en')).not.toThrow();
    expect(memory.languageOf('u_a', 'c-1')).toBe('en');
  });

  test('une valeur illisible vaut « rien de retenu »', () => {
    const disk = storage();
    disk.raw.set('meeshy.compose-language.u_a', '{pas du json');
    expect(composeLanguageMemory(disk).languageOf('u_a', 'c-1')).toBeNull();
    disk.raw.set('meeshy.compose-language.u_a', '[["c-1",7],"x",["c-2","de"]]');
    expect(composeLanguageMemory(disk).languageOf('u_a', 'c-2')).toBe('de');
  });

  test('le port d’un composeur ne lit et n’écrit que SA conversation', () => {
    const memory = composeLanguageMemory(storage());
    const port = composeLanguagePort(memory, 'u_a', 'c-1');
    port.write('en');
    expect([port.read(), composeLanguagePort(memory, 'u_a', 'c-2').read()]).toEqual(['en', null]);
  });
});
