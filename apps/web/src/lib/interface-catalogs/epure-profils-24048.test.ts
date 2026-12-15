import { readdirSync, readFileSync } from 'node:fs';

import { describe, expect, test } from 'bun:test';

const CATALOG_DIR = new URL('./', import.meta.url).pathname;
const sources = readdirSync(CATALOG_DIR)
  .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
  .map((name) => readFileSync(CATALOG_DIR + name, 'utf8'));
const filesDeclaring = (key: string): number => sources.filter((source) => source.includes(`'${key}':`)).length;

describe('épure des profils et des amitiés (#24048)', () => {
  test('la phrase de l’état vide de « Mes amis » n’a plus de lecteur : elle a quitté les sept langues', () => {
    expect(filesDeclaring('myFriends.empty.message')).toBe(0);
  });

  for (const key of ['map.card.authorizeShort', 'profileNext.how.question']) {
    test(`« ${key} » est écrite dans les sept langues`, () => {
      expect(filesDeclaring(key)).toBe(7);
    });
  }

  for (const key of ['map.card.authorize', 'userProfile.context.received', 'userProfile.context.sent', 'map.profile.notShared', 'map.profile.sharedWith.other', 'profileNext.BLOOD.how']) {
    test(`« ${key} » quitte l’écran mais reste dite : la clé garde ses sept langues`, () => {
      expect(filesDeclaring(key)).toBe(7);
    });
  }
});
