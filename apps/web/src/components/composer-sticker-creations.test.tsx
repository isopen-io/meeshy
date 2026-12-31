import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { StickerDefinition } from '@meeshy/shared/types/sticker-definition';

import { apiDeps } from '@/lib/api/deps';
import type { ApiResult, HttpRequest } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { STICKERS_QUERY_KEY } from '@/lib/api/stickers';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadStickerPacksCatalog } from '@/lib/i18n-sticker-packs-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { stubGlobal, type RendreGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { pathOf, routedTransport } from '@/test-support/routed-transport';

import { ComposerStickerSheet } from './composer-sticker-sheet';

/**
 * #26812 — LES IMAGES CHOISIES POUR DEVENIR DES STICKERS SE VOIENT AU MOMENT DU
 * CHOIX : une tuile par image, sous un cercle, que son sticker remplace dès
 * qu'il est créé. Ajouter encore pendant ce temps s'ajoute, jamais ignoré.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const restores: RendreGlobal[] = [];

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

afterEach(() => {
  mounter.unmountAll();
  appQueryClient.clear();
  restores.splice(0).reverse().forEach((restore) => restore());
});

const sticker = (id: string): StickerDefinition => ({
  id,
  name: null,
  origin: 'upload',
  mimeType: 'image/png',
  fileUrl: `stickers/u1/${id}.png`,
  width: 512,
  height: 512,
  sizeBytes: 4,
  animated: false,
  createdAt: '2026-12-29T10:00:00.000Z',
  lastUsedAt: '2026-12-29T10:00:00.000Z',
});

async function bench() {
  const creations: ((answer: ApiResult<unknown>) => void)[] = [];
  const requests: HttpRequest[] = [];
  const { transport } = routedTransport((req) => {
    if (req.method !== 'POST' || !pathOf(req).endsWith('/stickers')) return undefined;
    requests.push(req);
    return new Promise((resolve) => creations.push(resolve));
  });
  restores.push(stubGlobal(apiDeps, 'transport', transport), stubGlobal(apiDeps, 'source', 'gateway'));
  appQueryClient.setQueryData(STICKERS_QUERY_KEY, [sticker('ancien')]);
  const host = await mounter.mount(
    <QueryClientProvider client={appQueryClient}>
      <ComposerStickerSheet onPick={() => undefined} onClose={() => undefined} />
    </QueryClientProvider>,
  );
  const settle = () => mounter.settle();
  const choose = async (...names: readonly string[]) => {
    const input = host.querySelector<HTMLInputElement>('[data-sticker-library] input[type="file"]');
    if (input === null) throw new Error('sélecteur absent');
    Object.defineProperty(input, 'files', { configurable: true, value: names.map((name) => new File([new Uint8Array(8)], name, { type: 'image/png' })) });
    act(() => void input.dispatchEvent(new Event('change', { bubbles: true })));
    const seen = { count: pending(host).length };
    await settle();
    await settle();
    return seen;
  };
  const answer = async (at: number, result: ApiResult<unknown>) => {
    await act(async () => creations[at]?.(result));
    await settle();
  };
  const sent = (at: number, bytes: number, total: number) => act(async () => requests[at]?.onUploadProgress?.(bytes, total));
  return { host, choose, answer, sent, creations };
}

const rings = (host: ParentNode) => pending(host).map((tile) => tile.querySelector('[data-kit-progress-ring-digits]')?.textContent?.replace(/\D/g, '') ?? null);

const pending = (host: ParentNode) => [...host.querySelectorAll('[data-sticker-creating]')];
const made = (host: ParentNode) => [...host.querySelectorAll('[data-sticker]')].map((cell) => cell.getAttribute('data-sticker'));

describe('créer des stickers depuis des images', () => {
  test('chaque image a sa tuile et son cercle dans le geste même, puis son sticker la remplace', async () => {
    const { host, choose, answer } = await bench();
    const seen = await choose('a.png', 'b.png');
    expect(seen.count).toBe(2);
    expect(pending(host).map((tile) => tile.querySelector('img')?.getAttribute('src')?.startsWith('blob:'))).toEqual([true, true]);
    expect(pending(host).map((tile) => tile.querySelector('[data-kit-progress-ring]')?.getAttribute('data-form'))).toEqual(['indeterminate', 'indeterminate']);
    await answer(0, { ok: true, data: sticker('neuf') });
    expect(pending(host)).toHaveLength(1);
    expect(made(host)).toEqual(['neuf', 'ancien']);
  });

  test('#26814 — le cercle d’une image dit la part montée de CETTE image', async () => {
    const { host, choose, sent } = await bench();
    await choose('a.png', 'b.png');
    expect(rings(host)).toEqual([null, null]);
    await sent(1, 3, 4);
    expect(rings(host)).toEqual(['75', null]);
    await sent(0, 1, 4);
    expect(rings(host)).toEqual(['75', '25']);
  });

  test('#26814 — l’image choisie reste jusqu’au décodage de son sticker, et la suivante n’attend pas pour partir', async () => {
    const decoding: (() => void)[] = [];
    const modes: (string | null)[] = [];
    const decode = function (this: HTMLImageElement) {
      modes.push(this.getAttribute('crossorigin'));
      return new Promise<void>((done) => decoding.push(done));
    };
    restores.push(stubGlobal(window.Image.prototype, 'decode', decode));
    const { host, choose, answer, creations } = await bench();
    await choose('a.png', 'b.png', 'c.png', 'd.png');
    expect(creations).toHaveLength(3);
    await answer(0, { ok: true, data: sticker('neuf') });
    expect(pending(host)).toHaveLength(4);
    expect(made(host)).toEqual(['ancien']);
    expect(creations).toHaveLength(4);
    expect(modes).toEqual([null]);
    await act(async () => decoding[0]?.());
    await mounter.settle();
    expect(pending(host)).toHaveLength(3);
    expect(made(host)).toEqual(['neuf', 'ancien']);
  });

  test('ajouter encore pendant une création s’ajoute aux tuiles', async () => {
    const { host, choose, creations } = await bench();
    await choose('a.png');
    await choose('b.png');
    expect(pending(host)).toHaveLength(2);
    expect(creations).toHaveLength(2);
  });

  test('une image refusée le dit, et les autres deviennent des stickers', async () => {
    const { host, choose, answer } = await bench();
    await choose('a.png', 'b.png');
    await answer(0, { ok: false, status: 415, error: 'non', code: 'STICKER_FORMAT' });
    await answer(1, { ok: true, data: sticker('neuf') });
    expect(pending(host)).toHaveLength(0);
    expect(made(host)).toEqual(['neuf', 'ancien']);
    expect((host.querySelector('[data-sticker-library] [role="status"]')?.textContent ?? '').length).toBeGreaterThan(0);
  });
});
