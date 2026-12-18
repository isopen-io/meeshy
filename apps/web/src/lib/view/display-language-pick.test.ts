import { describe, expect, test } from 'bun:test';

import { pickDisplayLanguage } from './display-language-pick';

const none: ReadonlyMap<string, string> = new Map();

describe('Le choix d’une langue d’affichage (#5814, suite #24663)', () => {
  test('un message seul : toucher une langue l’impose, la retoucher l’efface', () => {
    const once = pickDisplayLanguage(none, { messageId: 'a', code: 'en' });
    expect([...once]).toEqual([['a', 'en']]);
    expect([...pickDisplayLanguage(once, { messageId: 'a', code: 'en' })]).toEqual([]);
  });

  test('le pied du porteur impose la langue à TOUTE la suite, y compris aux messages non traduisibles', () => {
    const next = pickDisplayLanguage(none, { messageId: 'b', code: 'en', members: ['a', 'b', 'c'] });
    expect(Object.fromEntries(next)).toEqual({ a: 'en', b: 'en', c: 'en' });
  });

  test('retoucher la langue active du porteur rend TOUTE la suite au Prisme', () => {
    const set = new Map([['a', 'en'], ['b', 'en'], ['c', 'de']]);
    expect([...pickDisplayLanguage(set, { messageId: 'b', code: 'en', members: ['a', 'b', 'c'] })]).toEqual([]);
  });

  test('un choix de suite ne touche pas les messages hors de la suite', () => {
    const set = new Map([['z', 'de']]);
    expect(Object.fromEntries(pickDisplayLanguage(set, { messageId: 'b', code: 'en', members: ['a', 'b'] }))).toEqual({ z: 'de', a: 'en', b: 'en' });
  });

  test('ne mute jamais l’état reçu', () => {
    const set = new Map([['a', 'en']]);
    pickDisplayLanguage(set, { messageId: 'a', code: 'fr', members: ['a', 'b'] });
    expect([...set]).toEqual([['a', 'en']]);
  });
});
