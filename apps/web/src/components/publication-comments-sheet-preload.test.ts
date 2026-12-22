import { describe, expect, test } from 'bun:test';

import { contentFirst } from '@/lib/view/content-first';

import { commentsSheetPreloader } from './publication-comments-sheet-lazy';

/**
 * #25789 — toucher « Commentaires » sur une story ouverte à froid attendait le chunk de la feuille : 0,7 à 1,3 s
 * mesurées par `check-story-scene.mjs` sur le build. Le chunk part quand le lecteur a montré son contenu, jamais avant.
 */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('commentsSheetPreloader — la feuille des commentaires est prête avant le premier toucher', () => {
  test('rien ne se charge avant que la story ait montré son contenu', async () => {
    let calls = 0;
    const gate = contentFirst('/story/st-a', () => undefined);
    const preloader = commentsSheetPreloader(() => {
      calls += 1;
      return Promise.resolve();
    });
    preloader.preload(gate);
    await flush();
    expect(calls).toBe(0);
    gate.release();
    await flush();
    expect(calls).toBe(1);
  });

  test('le chunk se demande une seule fois, et le montage paresseux réutilise la même promesse', async () => {
    let calls = 0;
    const gate = contentFirst('/feed', () => undefined);
    const preloader = commentsSheetPreloader(() => {
      calls += 1;
      return Promise.resolve('module');
    });
    preloader.preload(gate);
    preloader.preload(gate);
    await flush();
    const viaLazy = await preloader.load();
    expect(calls).toBe(1);
    expect(viaLazy).toBe('module');
  });
});
