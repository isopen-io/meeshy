import { afterEach, describe, expect, test } from 'bun:test';

import { stubGlobal } from '@/test-support/global-patch';

import { coqueCourante } from './native-shell';

const rendus: (() => void)[] = [];
const installer = (platform: string) => rendus.push(stubGlobal(globalThis, 'Capacitor', { getPlatform: () => platform }));

afterEach(() => {
  for (const rendre of rendus.splice(0).reverse()) rendre();
});

describe('Capacitor chargé dans un navigateur n’est pas une coque', () => {
  test('la plateforme « web » ne rend aucune coque : le navigateur garde son téléchargement', () => {
    installer('web');
    expect(coqueCourante()).toBeUndefined();
  });

  test('« android » et « ios » en rendent une', () => {
    for (const platform of ['android', 'ios']) {
      installer(platform);
      expect(coqueCourante()?.getPlatform?.()).toBe(platform);
    }
  });

  test('deux coques posées de suite se rendent dans l’ordre inverse : aucune ne reste pour la suite d’après', () => {
    expect((globalThis as { Capacitor?: unknown }).Capacitor).toBeUndefined();
  });
});
