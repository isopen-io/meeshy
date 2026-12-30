import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { AFFILIATE_STATS_QUERY_KEY, AFFILIATE_TOKENS_QUERY_KEY } from '@/lib/api/affiliate-tokens';
import { fixtureAffiliateStats, fixtureAffiliateTokensPage } from '@/lib/api/fixtures-link-families';
import { appQueryClient } from '@/lib/api/query-client';
import { MY_REFERRAL_CODE_QUERY_KEY } from '@/lib/api/referral-code';
import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadLinkFamiliesCatalog } from '@/lib/i18n-link-families-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { stubGlobal, type RendreGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubOnline } from '@/test-support/navigator-online';

import AffiliateLinksScreen from './affiliate-links';

/**
 * LE CODE DU COMPTE EN TÊTE DE LA PAGE DE PARRAINAGE (#6585) — miroir du billet
 * « Ton code » d'iOS (`AffiliateView+Referral.swift`) : le code se copie, son
 * lien se partage et se scanne, et ce lien ouvre l'inscription avec le code posé.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const restores: RendreGlobal[] = [];
const FIXTURE_CODE = 'ref_fixture';
const CACHED_CODE = 'ref_cache';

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

const seedLinks = (): void => {
  appQueryClient.setQueryData(AFFILIATE_TOKENS_QUERY_KEY, { pages: [fixtureAffiliateTokensPage(0)], pageParams: [0] });
  appQueryClient.setQueryData(AFFILIATE_STATS_QUERY_KEY, fixtureAffiliateStats());
};

const openPage = async (code: string = FIXTURE_CODE): Promise<HTMLDivElement> => {
  const host = await mounter.mount(<AffiliateLinksScreen />);
  await mounter.settleUntil(() => host.querySelector('[data-referral-code]')?.textContent?.includes(code) === true, 'le code du compte');
  return host;
};

const press = async (host: HTMLElement, action: string): Promise<void> => {
  await mounter.click(host.querySelector<HTMLButtonElement>(`[data-referral-code-action="${action}"] button`));
  for (let turn = 0; turn < 3; turn += 1) await mounter.settle();
};

const stubClipboard = (writeText?: (text: string) => Promise<void>): string[] => {
  const copied: string[] = [];
  restores.push(stubGlobal(navigator, 'clipboard', { writeText: writeText ?? (async (text: string) => void copied.push(text)) }));
  return copied;
};

const announced = (host: HTMLElement) => host.querySelector('[data-links-announcement]');

describe('ses quatre états', () => {
  test('gardé, le code s’affiche tout de suite, sans squelette', async () => {
    appQueryClient.setQueryData(MY_REFERRAL_CODE_QUERY_KEY, CACHED_CODE);
    seedLinks();
    const host = await openPage(CACHED_CODE);
    await mounter.settle();
    expect(host.querySelector('[aria-busy="true"]')).toBeNull();
    expect(host.textContent).not.toContain(FIXTURE_CODE);
  });

  test('au premier chargement, sa place est tenue et aucun code n’est inventé', () => {
    const markup = renderToStaticMarkup(<AffiliateLinksScreen />);
    expect(markup).toContain('data-links-section="referral-code"');
    expect(markup).not.toContain('ref_');
  });

  test('illisible, il se dit avec un réessai qui le rend, et les liens restent là', async () => {
    seedLinks();
    appQueryClient.getQueryCache().build(appQueryClient, { queryKey: MY_REFERRAL_CODE_QUERY_KEY })
      .setState({ status: 'error', error: new Error('panne'), data: undefined, errorUpdatedAt: Date.now(), errorUpdateCount: 1, fetchStatus: 'idle' });
    appQueryClient.setQueryDefaults(MY_REFERRAL_CODE_QUERY_KEY, { retryOnMount: false });
    restores.push(() => appQueryClient.setQueryDefaults(MY_REFERRAL_CODE_QUERY_KEY, {}));
    const host = await mounter.mount(<AffiliateLinksScreen />);
    const error = host.querySelector<HTMLElement>('[data-links-section="referral-code"][data-links-section-error]');
    expect(error?.textContent).toContain('Impossible de charger votre code');
    expect(host.querySelector('[data-family-row="aff1"]')).not.toBeNull();
    await mounter.click(error?.querySelector<HTMLButtonElement>('button') ?? null);
    await mounter.settleUntil(() => host.querySelector('[data-referral-code]')?.textContent?.includes(FIXTURE_CODE) === true, 'le code après réessai');
  });

  test('hors ligne, le code gardé reste et la page dit qu’elle est hors ligne', async () => {
    restores.push(stubOnline(false));
    appQueryClient.setQueryData(MY_REFERRAL_CODE_QUERY_KEY, CACHED_CODE);
    seedLinks();
    const host = await openPage(CACHED_CODE);
    expect(host.querySelector('[data-links-offline]')).not.toBeNull();
  });
});

describe('ses gestes', () => {
  test('copier pose le code seul, celui qui se colle à l’inscription, et le dit', async () => {
    const copied = stubClipboard();
    const host = await openPage();
    await press(host, 'copy');
    expect(copied).toEqual([FIXTURE_CODE]);
    expect(announced(host)?.textContent).toContain('Code copié');
  });

  test('un presse-papiers refusé se dit', async () => {
    stubClipboard(async () => { throw new Error('refusé'); });
    const host = await openPage();
    await press(host, 'copy');
    expect(announced(host)?.textContent).toContain('Impossible de copier le code');
    expect(announced(host)?.getAttribute('data-announce-tone')).toBe('error');
  });

  test('partager envoie le lien d’inscription qui porte le code', async () => {
    const shared: ShareData[] = [];
    restores.push(stubGlobal(navigator, 'share', async (data: ShareData) => void shared.push(data)));
    const host = await openPage();
    await press(host, 'share');
    expect(shared.map(({ url }) => new URL(url ?? '').pathname)).toEqual([`/signup/affiliate/${FIXTURE_CODE}`]);
  });

  test('sans feuille de partage, le même lien est copié', async () => {
    restores.push(stubGlobal(navigator, 'share', undefined));
    const copied = stubClipboard();
    const host = await openPage();
    await press(host, 'share');
    expect(copied.map((url) => new URL(url).pathname)).toEqual([`/signup/affiliate/${FIXTURE_CODE}`]);
    expect(announced(host)?.textContent).toContain('Lien copié');
  });

  test('le QR s’ouvre en grand', async () => {
    const host = await openPage();
    await press(host, 'code');
    await mounter.settleUntil(() => document.querySelector('[data-links-code-sheet]') !== null, 'la feuille du QR');
    expect(document.querySelector('[data-links-code-sheet]')?.textContent).toContain(`/signup/affiliate/${FIXTURE_CODE}`);
  });
});
