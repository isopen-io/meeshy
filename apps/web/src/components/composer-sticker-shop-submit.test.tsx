import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { appQueryClient } from '@/lib/api/query-client';
import { PACK_SUBMISSION_RULES_QUERY_KEY, resetFixturePacksForTests } from '@/lib/api/sticker-packs';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadStickerPacksCatalog } from '@/lib/i18n-sticker-packs-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { StickerShop } from './composer-sticker-shop';

/**
 * **LA BOUTIQUE OUVRE L'ÉDITEUR AVEC CE QUE LE DÉPÔT ADMET** (#22860) — la boutique lit si le dépôt de films est
 * ouvert et le remet à l'éditeur : « Joindre le film » n'est offert que là où un film serait reçu.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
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
  resetFixturePacksForTests();
});

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);

/** La boutique et l'éditeur sont des modules paresseux : on attend l'élément, pas un nombre de tours. */
const appeared = async (host: HTMLElement, selector: string) => {
  for (let turn = 0; turn < 200 && host.querySelector(selector) === null; turn += 1) await act(settle);
  if (host.querySelector(selector) === null) throw new Error(`${selector} absent`);
};

const openEditorWithOneSticker = async () => {
  const host = await mounter.mount(
    <QueryClientProvider client={appQueryClient}>
      <StickerShop language="fr" />
    </QueryClientProvider>,
  );
  await appeared(host, '[data-shop-submit]');
  await mounter.click(host.querySelector('[data-shop-submit]'));
  await appeared(host, '[data-pack-files]');
  await act(async () => {
    const input = host.querySelector<HTMLInputElement>('[data-pack-files]');
    if (input === null) throw new Error('éditeur absent');
    Object.defineProperty(input, 'files', { configurable: true, value: [new File([PNG], 'a.png', { type: 'image/png' })] });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    await settle();
  });
  return host;
};

describe('StickerShop — proposer un pack', () => {
  test('là où le dépôt de films est ouvert, l’éditeur propose de joindre un film', async () => {
    const host = await openEditorWithOneSticker();
    expect(host.querySelector('[data-draft-item="a"]')).not.toBe(null);
    expect(host.querySelector('[data-draft-film-add]')).not.toBe(null);
  });

  test('là où il est fermé, le sticker se dépose comme avant et rien ne propose un film', async () => {
    appQueryClient.setQueryData(PACK_SUBMISSION_RULES_QUERY_KEY, { films: false, combinations: false });
    const host = await openEditorWithOneSticker();
    expect(host.querySelector('[data-draft-item="a"]')).not.toBe(null);
    expect(host.querySelector('[data-draft-film-add]')).toBe(null);
    expect(host.querySelector('[data-draft-film]')).toBe(null);
  });
});
