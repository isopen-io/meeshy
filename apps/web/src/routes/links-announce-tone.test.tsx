import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadLinkFamiliesCatalog } from '@/lib/i18n-link-families-catalog';
import { createRouter, navigate } from '@/lib/router';
import { createActMounter } from '@/test-support/act-mount';
import { stubGlobal, type RendreGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubOnline } from '@/test-support/navigator-online';

import LinksScreen from './links';
import MyTrackingLinkScreen from './my-tracking-link';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const restores: RendreGlobal[] = [];

beforeAll(async () => {
  await Promise.all([loadInterfaceCatalog('fr'), loadLinkFamiliesCatalog('fr')]);
  ensureHappyDomRegistered({ url: 'http://localhost/links' });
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

const announcement = (host: ParentNode) => host.querySelector('[data-links-announcement]');

const flush = async () => {
  await act(async () => {
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
  });
};

describe('une annonce de refus se lit comme un refus', () => {
  test('une copie refusée par le presse-papiers s’annonce en ton d’erreur', async () => {
    restores.push(stubGlobal(navigator, 'clipboard', { writeText: async () => Promise.reject(new Error('refusé')) }));
    const host = await mounter.mount(<LinksScreen />);
    const button = host.querySelector<HTMLButtonElement>('[data-links-profile-action="copy"] button');
    await act(async () => void button?.click());
    await flush();
    expect(announcement(host)?.textContent).toBe('Impossible de copier le lien');
    expect(announcement(host)?.getAttribute('data-announce-tone')).toBe('error');
  });

  test('une bascule refusée hors ligne s’annonce en ton d’erreur', async () => {
    const { Router } = createRouter({ tracking: { pattern: '/links/tracking/$token', screen: async () => ({ default: MyTrackingLinkScreen }) } }, () => <p>absent</p>);
    navigate('/links/tracking/rentree', true);
    const host = await mounter.mount(<Router wrap={(children) => children} skeleton={null} />);
    for (let attempt = 0; attempt < 40 && host.querySelector('[data-links-active-toggle]') === null; attempt += 1) await mounter.settle();
    const toggle = host.querySelector<HTMLButtonElement>('[data-links-active-toggle]');
    expect(toggle).not.toBeNull();
    restores.push(stubOnline(false));
    await act(async () => void toggle?.click());
    await flush();
    expect(announcement(host)?.getAttribute('data-announce-tone')).toBe('error');
  });
});

describe('sur une fiche, un succès se confirme sur place et à l’oreille, sans pastille', () => {
  const mountTracking = async () => {
    const { Router } = createRouter({ tracking: { pattern: '/links/tracking/$token', screen: async () => ({ default: MyTrackingLinkScreen }) } }, () => <p>absent</p>);
    navigate('/links/tracking/rentree', true);
    const host = await mounter.mount(<Router wrap={(children) => children} skeleton={null} />);
    for (let attempt = 0; attempt < 40 && host.querySelector('[data-links-active-toggle]') === null; attempt += 1) await mounter.settle();
    return host;
  };
  const quiet = (host: ParentNode) => announcement(host)?.classList.contains('sr-only') === true;

  test('copier le billet le dit au lecteur d’écran seulement', async () => {
    restores.push(stubGlobal(navigator, 'clipboard', { writeText: async () => undefined }));
    const host = await mountTracking();
    await act(async () => void host.querySelector<HTMLButtonElement>('[data-detail-action="copy"] button')?.click());
    await flush();
    expect(announcement(host)?.textContent).toBe('Lien copié');
    expect(quiet(host)).toBe(true);
  });

  test('basculer « Actif » le dit au lecteur d’écran seulement', async () => {
    const host = await mountTracking();
    await act(async () => void host.querySelector<HTMLButtonElement>('[data-links-active-toggle]')?.click());
    await flush();
    expect(['Lien activé', 'Lien désactivé']).toContain(announcement(host)?.textContent ?? '');
    expect(quiet(host)).toBe(true);
  });

  test('un refus reste visible, en ton d’erreur', async () => {
    restores.push(stubGlobal(navigator, 'clipboard', { writeText: async () => Promise.reject(new Error('refusé')) }));
    const host = await mountTracking();
    await act(async () => void host.querySelector<HTMLButtonElement>('[data-detail-action="copy"] button')?.click());
    await flush();
    expect(announcement(host)?.getAttribute('data-announce-tone')).toBe('error');
    expect(quiet(host)).toBe(false);
  });

  test('la liste garde sa pastille de confirmation', async () => {
    restores.push(stubGlobal(navigator, 'clipboard', { writeText: async () => undefined }));
    const host = await mounter.mount(<LinksScreen />);
    await act(async () => void host.querySelector<HTMLButtonElement>('[data-links-profile-action="copy"] button')?.click());
    await flush();
    expect(announcement(host)?.textContent).toBe('Lien copié');
    expect(quiet(host)).toBe(false);
  });
});
