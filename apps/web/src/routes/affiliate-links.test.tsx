import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { AFFILIATE_STATS_QUERY_KEY } from '@/lib/api/affiliate-tokens';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadLinkFamiliesCatalog } from '@/lib/i18n-link-families-catalog';
import { createRouter, navigate } from '@/lib/router';
import { REORDER_FLIP_DURATION_MS } from '@/lib/view/list-reorder-flip';
import { createActMounter } from '@/test-support/act-mount';
import type { RendreGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubOnline } from '@/test-support/navigator-online';

import AffiliateLinksScreen from './affiliate-links';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const restores: RendreGlobal[] = [];

beforeAll(async () => {
  await Promise.all([loadInterfaceCatalog('fr'), loadLinkFamiliesCatalog('fr')]);
  ensureHappyDomRegistered({ url: 'http://localhost/links/affiliate' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  sessionStore.setState({
    session: { status: 'authenticated', token: 'jwt', sessionToken: 's', expiresAt: Number.MAX_SAFE_INTEGER, user: { id: 'u1', username: 'aissa', displayName: 'Aïssa' } } as unknown as AuthenticatedSession,
  });
});

afterAll(async () => {
  sessionStore.setState({ session: { status: 'anonymous' } });
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  mounter.unmountAll();
  for (const restore of restores.splice(0).reverse()) restore();
  appQueryClient.clear();
});

async function mountAffiliateList(): Promise<HTMLDivElement> {
  const { Router } = createRouter(
    { list: { pattern: '/links/affiliate', screen: async () => ({ default: AffiliateLinksScreen }) } },
    () => <p>absent</p>,
  );
  navigate('/links/affiliate', true);
  const host = await mounter.mount(<Router wrap={(children) => children} skeleton={null} />);
  for (let attempt = 0; attempt < 40 && host.querySelector('[data-family-row="aff1"]') === null; attempt += 1) await mounter.settle();
  return host;
}

async function openDeleteConfirmation(host: HTMLDivElement, rowId: string): Promise<void> {
  const row = host.querySelector<HTMLElement>(`[data-family-row="${rowId}"]`);
  await mounter.click(row?.querySelector<HTMLButtonElement>('[data-row-action="more"]') ?? null);
  await mounter.click(row?.querySelector<HTMLButtonElement>('[data-row-action="delete"]') ?? null);
  for (let attempt = 0; attempt < 10 && host.querySelector('[data-confirm-dialog="deleteAffiliateToken"]') === null; attempt += 1) await mounter.settle();
}

describe('supprimer un jeton de parrainage', () => {
  test('la rangée se replie (data-row-exiting) avant de disparaître, sans saut de la liste', async () => {
    const host = await mountAffiliateList();
    await openDeleteConfirmation(host, 'aff1');
    const confirm = host.querySelector<HTMLButtonElement>('[data-confirm-dialog="deleteAffiliateToken"] [data-confirm="confirm"]');
    expect(confirm).not.toBeNull();
    /* Clic SYNCHRONE : le cache optimiste a déjà retiré la rangée, la
       promesse n’a pas encore répondu. La rangée doit tenir, marquée
       sortante, au lieu de disparaître d’un coup. */
    act(() => {
      confirm?.click();
    });
    const leaving = host.querySelector<HTMLElement>('[data-family-row="aff1"]');
    expect(leaving).not.toBeNull();
    expect(leaving?.hasAttribute('data-row-exiting')).toBe(true);
    expect(leaving?.hasAttribute('inert')).toBe(true);
    /* Une fois la sortie jouée, la rangée quitte le DOM ; l’autre demeure. */
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, REORDER_FLIP_DURATION_MS * 2 + 60));
    });
    expect(host.querySelector('[data-family-row="aff1"]')).toBeNull();
    expect(host.querySelector('[data-family-row="aff2"]')).not.toBeNull();
  });

  test('refus (hors ligne) : la rangée demeure, sans sortie, avec une annonce d’erreur', async () => {
    const host = await mountAffiliateList();
    await openDeleteConfirmation(host, 'aff2');
    restores.push(stubOnline(false));
    const confirm = host.querySelector<HTMLButtonElement>('[data-confirm-dialog="deleteAffiliateToken"] [data-confirm="confirm"]');
    await mounter.click(confirm);
    const row = host.querySelector<HTMLElement>('[data-family-row="aff2"]');
    expect(row).not.toBeNull();
    expect(row?.hasAttribute('data-row-exiting')).toBe(false);
    expect(host.querySelector('[data-links-announcement]')?.getAttribute('data-announce-tone')).toBe('error');
  });

  test('sous « réduire les animations », la rangée part tout de suite, sans sortie', async () => {
    const realMatchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    restores.push(() => {
      window.matchMedia = realMatchMedia;
    });
    const host = await mountAffiliateList();
    await openDeleteConfirmation(host, 'aff1');
    const confirm = host.querySelector<HTMLButtonElement>('[data-confirm-dialog="deleteAffiliateToken"] [data-confirm="confirm"]');
    act(() => {
      confirm?.click();
    });
    expect(host.querySelector('[data-family-row="aff1"]')).toBeNull();
  });
});

describe('les filleuls qui ne se chargent pas (#6585)', () => {
  test('l’échec se dit avec un réessai, les liens restent là, et réessayer rend les filleuls', async () => {
    const failed = appQueryClient.getQueryCache().build(appQueryClient, { queryKey: AFFILIATE_STATS_QUERY_KEY });
    failed.setState({ status: 'error', error: new Error('panne'), data: undefined, errorUpdatedAt: Date.now(), errorUpdateCount: 1, fetchStatus: 'idle' });
    restores.push(stubOnline(true));
    appQueryClient.setQueryDefaults(AFFILIATE_STATS_QUERY_KEY, { retryOnMount: false });
    restores.push(() => appQueryClient.setQueryDefaults(AFFILIATE_STATS_QUERY_KEY, {}));
    const host = await mountAffiliateList();
    expect(host.querySelector('[data-referrals]')).toBeNull();
    const error = host.querySelector<HTMLElement>('[data-links-section="affiliate-stats"][data-links-section-error]');
    expect(error?.textContent).toContain('Impossible de charger les mesures');
    expect(host.querySelector('[data-family-row="aff1"]')).not.toBeNull();
    await mounter.click(error?.querySelector<HTMLButtonElement>('button') ?? null);
    await mounter.settleUntil(() => host.querySelector('[data-referrals]') !== null, 'les filleuls après réessai');
    expect(host.querySelector('[data-links-section="affiliate-stats"][data-links-section-error]')).toBeNull();
  });
});
