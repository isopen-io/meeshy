import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { appQueryClient } from '@/lib/api/query-client';
import { STICKERS_QUERY_KEY, resetFixtureStickersForTests } from '@/lib/api/stickers';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadMessagePiecesCatalog } from '@/lib/i18n-message-pieces-catalog';
import { loadStickerPacksCatalog } from '@/lib/i18n-sticker-packs-catalog';
import { resetStickerCatalogueForTests } from '@/lib/stickers/catalogue';
import type { StickerDuoThread } from '@/lib/stickers/sticker-duos';
import { StickerDuoContext } from '@/lib/stickers/use-sticker-duos';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { catalogueFetch } from '@/test-support/sticker-catalogue-files';

import { ComposerStickerSheet } from './composer-sticker-sheet';
import { StickerArtwork } from './message-body-blocks';

/**
 * **LES STICKERS À DEUX, À L'ÉCRAN** (#22853) — la bulle qui complète une
 * moitié montre la fusion, légendée dans la langue du lecteur et signée des
 * deux ; la feuille de celui qui est invité à compléter s'ouvre sur ce qui
 * complète.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const realFetch = globalThis.fetch;

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await loadMessagePiecesCatalog('fr');
  await loadStickerPacksCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => {
  mounter.unmountAll();
  appQueryClient.clear();
  resetFixtureStickersForTests();
  resetStickerCatalogueForTests();
  globalThis.fetch = realFetch;
});

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 20));

const thread = (partial: Partial<StickerDuoThread>): StickerDuoThread => ({ visible: [], fusions: new Map(), awaited: null, ...partial });

describe('la bulle qui complète une moitié', () => {
  test('montre la fusion sans sa légende dessinée, avec le titre du lecteur et les deux auteurs', async () => {
    globalThis.fetch = catalogueFetch;
    const duos = thread({ fusions: new Map([['m2', { templateId: 'cat.animes.duo-calin', title: 'Hug for two', language: 'en', authors: ['Alice', 'Bob'] as const }]]) });
    const host = await mounter.mount(
      <StickerDuoContext.Provider value={duos}>
        <StickerArtwork sticker={{ templateId: 'cat.animes.duo-calin-b' }} picture={undefined} side={120} interactive={false} messageId="m2" />
      </StickerDuoContext.Provider>,
    );
    for (let i = 0; i < 50 && host.querySelector('[data-sticker-fusion]') === null; i += 1) await act(settle);

    const fusion = host.querySelector('[data-sticker-fusion]');
    const img = fusion?.querySelector('img');
    expect(img?.getAttribute('alt')).toBe('Hug for two, Alice and Bob');
    expect(Number(img?.getAttribute('width'))).toBe(168);
    expect(decodeURIComponent(img?.getAttribute('src') ?? '')).not.toContain('data-legende');
    expect(host.querySelector('[data-sticker-fusion-title]')?.textContent).toBe('Hug for two');
    expect(host.querySelector('[data-sticker-fusion-authors]')?.textContent).toBe('Alice and Bob');
  });

  test('une bulle sans fusion reste la moitié envoyée', async () => {
    const host = await mounter.mount(
      <StickerDuoContext.Provider value={thread({})}>
        <StickerArtwork sticker={{ templateId: 'cat.animes.duo-calin-a' }} picture={undefined} side={120} interactive={false} messageId="m1" />
      </StickerDuoContext.Provider>,
    );
    expect(host.querySelector('[data-sticker-fusion]')).toBeNull();
    expect(host.querySelector('[data-catalogue-bubble]')?.getAttribute('src')).toBe('/stickers/catalogue/svg/animes/duo-calin-a.svg');
  });
});

describe('la feuille de celui qui est invité à compléter', () => {
  test('s’ouvre sur le catalogue, et ce qui complète la moitié passe avant tout le reste', async () => {
    globalThis.fetch = catalogueFetch;
    appQueryClient.setQueryData(STICKERS_QUERY_KEY, []);
    const host = await mounter.mount(
      <QueryClientProvider client={appQueryClient}>
        <StickerDuoContext.Provider value={thread({ awaited: { messageId: 'm1', templateIds: ['cat.animes.duo-lune-b'] } })}>
          <ComposerStickerSheet onPick={() => {}} onClose={() => {}} />
        </StickerDuoContext.Provider>
      </QueryClientProvider>,
    );
    for (let i = 0; i < 50 && host.querySelector('[data-catalogue-completing]') === null; i += 1) await act(settle);

    const section = host.querySelector('[data-catalogue-completing]');
    expect(section?.textContent).toContain('À compléter, à deux');
    expect([...(section?.querySelectorAll('[data-catalogue-sticker]') ?? [])].map((cell) => cell.getAttribute('data-catalogue-sticker'))).toEqual(['animes.duo-lune-b']);
    const panel = host.querySelector('[data-catalogue-panel]');
    expect(panel?.querySelector('section')).toBe(section);
  });
});
