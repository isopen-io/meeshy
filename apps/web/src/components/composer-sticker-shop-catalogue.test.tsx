import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { StickerPackDetail } from '@meeshy/shared/types/sticker-pack';

import type { ConversationsDeps } from '@/lib/api/conversations';
import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { PACK_SHOP_QUERY_ROOT } from '@/lib/api/pack-query-keys';
import { appQueryClient } from '@/lib/api/query-client';
import { INSTALLED_PACKS_QUERY_KEY, PACK_CATALOGUE_QUERY_KEY, resetFixturePacksForTests, type StickerShopPack } from '@/lib/api/sticker-packs';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadStickerPacksCatalog } from '@/lib/i18n-sticker-packs-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { StickerShop } from './composer-sticker-shop';

/**
 * **UNE SEULE BOUTIQUE DE STICKERS, CELLE DE MEESHY** (#26352) — la boutique
 * des stickers liste le catalogue Meeshy complet (`GET /packs/shop`, rayon
 * `sticker`) : ses packs officiels, dans la langue du lecteur, s'installent et
 * se retirent d'un geste optimiste ; les intégrés sont dits « Inclus ».
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await loadStickerPacksCatalog('fr');
  await loadStickerPacksCatalog('en');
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
const until = async (ready: () => boolean) => {
  for (let i = 0; i < 200 && !ready(); i += 1) await act(settle);
  expect(ready()).toBe(true);
};

const summary = (slug: string, extra: Record<string, unknown> = {}) => ({
  domain: 'sticker',
  slug,
  name: slug,
  description: '',
  author: 'Meeshy',
  builtin: false,
  status: 'approved',
  itemCount: 24,
  kinds: [],
  coverUrl: null,
  installed: false,
  installCount: 0,
  ...extra,
});

const official = (slug: string, names: { readonly fr: string; readonly en: string }, extra: Record<string, unknown> = {}) =>
  summary(slug, {
    origin: 'official',
    removable: true,
    installedByDefault: false,
    version: 2,
    name: names.fr,
    names: { fr: { name: names.fr, description: '' }, en: { name: names.en, description: '' } },
    ...extra,
  });

const MEESHY_SHELF = [
  summary('mee', { builtin: true, installed: true, removable: false, itemCount: 0 }),
  official('amour', { fr: 'Amour', en: 'Love' }),
  official('travail', { fr: 'Travail', en: 'Work' }, { installed: true }),
];

type Answer = (request: HttpRequest) => ApiResult<unknown> | Promise<ApiResult<unknown>>;

const SHOP_PATH = '/api/v1/packs/shop?domains=sticker';

/** Répond au catalogue par `shelf`, aux gestes par `gesture`, et laisse vides les propositions et leurs règles. */
const gatewayDeps = (shelf: readonly unknown[], gesture: Answer = () => ({ ok: true, data: {} })): { deps: ConversationsDeps; calls: HttpRequest[] } => {
  const calls: HttpRequest[] = [];
  const transport = {
    request: async <T,>(request: HttpRequest) => {
      calls.push(request);
      if (request.method !== 'GET') return (await gesture(request)) as ApiResult<T>;
      if (request.path === SHOP_PATH) return { ok: true, data: { domains: [{ domain: 'sticker', packs: shelf }], balance: 0 } } as ApiResult<T>;
      return { ok: false, status: 404, error: 'Not found' } as ApiResult<T>;
    },
  } as unknown as HttpTransport;
  return { deps: { source: 'gateway', transport }, calls };
};

const mountShop = (deps: ConversationsDeps, extra: { readonly language?: 'fr' | 'en'; readonly focusSlug?: string } = {}) =>
  mounter.mount(
    <QueryClientProvider client={appQueryClient}>
      <StickerShop language={extra.language ?? 'fr'} deps={deps} focusSlug={extra.focusSlug} />
    </QueryClientProvider>,
  );

const rows = (host: HTMLElement) => Array.from(host.querySelectorAll('[data-shop-pack]')).map((row) => row.getAttribute('data-shop-pack'));
const toggle = (host: HTMLElement, slug: string) => host.querySelector<HTMLElement>(`[data-shop-toggle="${slug}"]`);
const installedSlugs = () => appQueryClient.getQueryData<readonly StickerPackDetail[]>(INSTALLED_PACKS_QUERY_KEY)?.map((pack) => pack.slug) ?? [];
const cachedPack = (slug: string) => appQueryClient.getQueryData<readonly StickerShopPack[]>(PACK_CATALOGUE_QUERY_KEY)?.find((pack) => pack.slug === slug);

describe('StickerShop — le catalogue Meeshy', () => {
  test('liste les packs officiels servis par la vitrine unique, sous leur nom dans la langue du lecteur', async () => {
    const { deps, calls } = gatewayDeps(MEESHY_SHELF);
    const host = await mountShop(deps, { language: 'en' });
    await until(() => rows(host).length === 3);
    expect(rows(host)).toEqual(['mee', 'amour', 'travail']);
    expect(calls.some((call) => call.path === SHOP_PATH)).toBe(true);
    expect(calls.some((call) => call.path === '/api/v1/sticker-packs')).toBe(false);
    expect(host.querySelector('[data-shop-pack="amour"] h3')?.textContent).toBe('Love');
    expect(host.querySelector('[data-shop-pack="amour"]')?.textContent).toContain('24 stickers');
    expect(host.querySelectorAll('[data-pack-shop]')).toHaveLength(1);
  });

  test('un pack inclus est dit « Inclus », un pack installé se retire, un autre s’installe', async () => {
    const host = await mountShop(gatewayDeps(MEESHY_SHELF).deps);
    await until(() => rows(host).length === 3);
    expect(host.querySelector('[data-shop-included="mee"]')?.textContent).toBe('Inclus');
    expect(toggle(host, 'mee')).toBe(null);
    expect(toggle(host, 'amour')?.textContent).toBe('Installer');
    expect(toggle(host, 'amour')?.getAttribute('aria-pressed')).toBe('false');
    expect(toggle(host, 'travail')?.textContent).toBe('Retirer');
    expect(toggle(host, 'travail')?.getAttribute('aria-pressed')).toBe('true');
  });

  test('installer un pack officiel est optimiste, part vers sa route, et périme la vitrine unique', async () => {
    let release: (answer: ApiResult<unknown>) => void = () => undefined;
    const pending = new Promise<ApiResult<unknown>>((resolve) => {
      release = resolve;
    });
    const { deps, calls } = gatewayDeps(MEESHY_SHELF, () => pending);
    appQueryClient.setQueryData([...PACK_SHOP_QUERY_ROOT, 'all'], []);
    const host = await mountShop(deps);
    await until(() => toggle(host, 'amour') !== null);

    await mounter.click(toggle(host, 'amour'));
    expect(toggle(host, 'amour')?.textContent).toBe('Retirer');
    expect(toggle(host, 'amour')?.getAttribute('aria-busy')).toBe('true');
    expect(cachedPack('amour')?.installed).toBe(true);
    const gestures = calls.filter((call) => call.method !== 'GET');
    expect(gestures.map((call) => [call.method, call.path])).toEqual([['PUT', '/api/v1/sticker-packs/amour/install']]);

    await act(async () => {
      release({ ok: true, data: official('amour', { fr: 'Amour', en: 'Love' }, { installed: true }) });
      await pending;
    });
    await until(() => toggle(host, 'amour')?.getAttribute('aria-busy') === 'false');
    expect(toggle(host, 'amour')?.textContent).toBe('Retirer');
    expect(host.querySelector('[role="status"]')?.textContent).toBe('');
    expect(appQueryClient.getQueryState([...PACK_SHOP_QUERY_ROOT, 'all'])?.isInvalidated).toBe(true);
  });

  test('un refus du serveur rétablit la rangée et le dit', async () => {
    const { deps } = gatewayDeps(MEESHY_SHELF, () => ({ ok: false, status: 500, error: 'Boom' }));
    const host = await mountShop(deps);
    await until(() => toggle(host, 'amour') !== null);
    await mounter.click(toggle(host, 'amour'));
    await until(() => host.querySelector('[role="status"]')?.textContent !== '');
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Le pack n’a pas pu être modifié — réessayez');
    expect(toggle(host, 'amour')?.textContent).toBe('Installer');
    expect(cachedPack('amour')?.installed).toBe(false);
  });

  test('un pack officiel installé ne reçoit pas d’onglet vide dans la feuille : son contenu ne se lit pas par les packs installés (#23221)', async () => {
    appQueryClient.setQueryData(INSTALLED_PACKS_QUERY_KEY, []);
    const { deps, calls } = gatewayDeps(MEESHY_SHELF, () => ({ ok: true, data: official('amour', { fr: 'Amour', en: 'Love' }, { installed: true }) }));
    const host = await mountShop(deps);
    await until(() => toggle(host, 'amour') !== null);
    await mounter.click(toggle(host, 'amour'));
    await until(() => toggle(host, 'amour')?.getAttribute('aria-busy') === 'false');
    expect(toggle(host, 'amour')?.textContent).toBe('Retirer');
    expect(installedSlugs()).toEqual([]);
    expect(calls.some((call) => call.method === 'GET' && call.path === '/api/v1/sticker-packs/amour')).toBe(false);
  });

  test('retirer un pack d’un tiers retire son onglet au geste, et un refus le rend', async () => {
    const chats = summary('chats-de-paris', { author: 'Studio Minou', installed: true });
    const tab: StickerPackDetail = { ...chats, status: 'approved', kinds: [], items: [] };
    appQueryClient.setQueryData(INSTALLED_PACKS_QUERY_KEY, [tab]);
    let release: (answer: ApiResult<unknown>) => void = () => undefined;
    const pending = new Promise<ApiResult<unknown>>((resolve) => {
      release = resolve;
    });
    const host = await mountShop(gatewayDeps([chats], () => pending).deps);
    await until(() => toggle(host, 'chats-de-paris') !== null);
    await mounter.click(toggle(host, 'chats-de-paris'));
    expect(installedSlugs()).toEqual([]);
    await act(async () => {
      release({ ok: false, status: 500, error: 'Boom' });
      await pending;
    });
    await until(() => host.querySelector('[role="status"]')?.textContent !== '');
    expect(installedSlugs()).toEqual(['chats-de-paris']);
  });

  test('un lien vers un pack officiel le trouve et le met en avant', async () => {
    const host = await mountShop(gatewayDeps(MEESHY_SHELF).deps, { focusSlug: 'travail' });
    await until(() => host.querySelector('[data-shop-pack-focused]') !== null);
    expect(host.querySelector('[data-shop-pack-focused]')?.getAttribute('data-shop-pack')).toBe('travail');
    expect(host.querySelector('[data-shop-pack-focused]')?.getAttribute('aria-current')).toBe('true');
  });

  test('ce qui est déjà en cache se montre tout de suite, sans rangée fantôme, pendant que le réseau relit', async () => {
    const never = new Promise<ApiResult<unknown>>(() => undefined);
    const transport = { request: async () => never } as unknown as HttpTransport;
    appQueryClient.setQueryData(PACK_CATALOGUE_QUERY_KEY, [{ ...summary('amour'), name: 'Amour' }], { updatedAt: 1 });
    const host = await mountShop({ source: 'gateway', transport });
    await until(() => rows(host).length === 1);
    expect(host.querySelector('[data-pack-shop-skeleton]')).toBe(null);
    expect(host.querySelector('[data-shop-pack="amour"] h3')?.textContent).toBe('Amour');
  });
});
