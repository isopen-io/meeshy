import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { ConversationsDeps } from '@/lib/api/conversations';
import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { loadStickerPacksCatalog } from '@/lib/i18n-sticker-packs-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { UnifiedShop } from './unified-shop';

/**
 * #16272 — LA VITRINE MONTRE L'ÉVÉNEMENT EN COURS. La gateway sert
 * `currentEvent` ; la boutique affiche son nom localisé, sans recalculer de
 * fenêtre, et ne montre rien quand aucun événement n'est offert.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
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
});

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const until = async (ready: () => boolean) => {
  for (let i = 0; i < 80 && !ready(); i += 1) await act(settle);
  expect(ready()).toBe(true);
};

type Answer = (request: HttpRequest) => ApiResult<unknown> | Promise<ApiResult<unknown>>;

const gatewayDeps = (answer: Answer): { deps: ConversationsDeps } => {
  const transport = {
    request: async <T,>(request: HttpRequest) => (await answer(request)) as ApiResult<T>,
  } as unknown as HttpTransport;
  return { deps: { source: 'gateway', transport } };
};

const pack = { slug: 'noel', name: 'Fond noel', installed: false };
const shopOf = (extra: Record<string, unknown> = {}) => ({
  ok: true as const,
  data: { domains: [{ domain: 'wallpaper', packs: [pack] }], balance: 50, ...extra },
});

const mountShop = (deps: ConversationsDeps, language: 'fr' | 'en' = 'en') =>
  mounter.mount(
    <QueryClientProvider client={appQueryClient}>
      <UnifiedShop language={language} deps={deps} initialDomain="wallpaper" />
    </QueryClientProvider>,
  );

describe('UnifiedShop — l’événement en cours (#16272)', () => {
  test('un currentEvent servi affiche son nom dans la langue du lecteur', async () => {
    const currentEvent = {
      id: 'christmas',
      names: { fr: 'Noël', en: 'Christmas', es: 'Navidad', pt: 'Natal', de: 'Weihnachten', it: 'Natale', ar: 'عيد الميلاد' },
      startsAt: '2026-10-25T00:00:00Z',
      endsAt: '2027-01-25T00:00:00Z',
    };
    const { deps } = gatewayDeps(() => shopOf({ currentEvent }));
    const host = await mountShop(deps, 'en');
    await until(() => host.querySelector('[data-shop-pack="wallpaper:noel"]') !== null);
    const banner = host.querySelector('[data-shop-event]');
    expect(banner?.textContent).toContain('Christmas');
    expect(banner?.textContent).not.toContain('Noël');
  });

  test('sans currentEvent servi, aucun bandeau d’événement', async () => {
    const { deps } = gatewayDeps(() => shopOf());
    const host = await mountShop(deps, 'fr');
    await until(() => host.querySelector('[data-shop-pack="wallpaper:noel"]') !== null);
    expect(host.querySelector('[data-shop-event]')).toBeNull();
  });
});
