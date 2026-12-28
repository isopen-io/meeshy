import { describe, expect, test } from 'bun:test';

import type { SafeStorage } from '@/lib/storage';

import { conversationOfferMemory } from './conversation-offer-memory';

/** « UNE FOIS PAR CONVERSATION » (#26427) — l'appareil retient, par compte, où l'offre a déjà paru ; rien n'y échoue. */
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

describe('la mémoire de l’offre de traduction', () => {
  test('retient une conversation après un rechargement, sans toucher aux autres', () => {
    const disk = storage();
    conversationOfferMemory(disk).remember('u_a', 'c-1');
    const reloaded = conversationOfferMemory(disk);
    expect([reloaded.wasShown('u_a', 'c-1'), reloaded.wasShown('u_a', 'c-2')]).toEqual([true, false]);
  });

  test('un autre compte du même navigateur garde sa propre mémoire', () => {
    const disk = storage();
    conversationOfferMemory(disk).remember('u_a', 'c-1');
    expect(conversationOfferMemory(disk).wasShown('u_b', 'c-1')).toBe(false);
    expect([...disk.raw.keys()]).toEqual(['meeshy.translation-offer.u_a']);
  });

  test('un stockage qui refuse tout ne lève rien, et la mémoire tient tant que l’app est ouverte', () => {
    const memory = conversationOfferMemory(refusing);
    expect(memory.wasShown('u_a', 'c-1')).toBe(false);
    expect(() => memory.remember('u_a', 'c-1')).not.toThrow();
    expect(memory.wasShown('u_a', 'c-1')).toBe(true);
  });

  test('une valeur illisible vaut « jamais montrée »', () => {
    const disk = storage();
    disk.raw.set('meeshy.translation-offer.u_a', '{pas du json');
    expect(conversationOfferMemory(disk).wasShown('u_a', 'c-1')).toBe(false);
  });
});
