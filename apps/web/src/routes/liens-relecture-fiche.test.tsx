import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadInviteCatalog } from '@/lib/i18n-invite-catalog';
import { loadLinkFamiliesCatalog } from '@/lib/i18n-link-families-catalog';
import { createRouter, navigate } from '@/lib/router';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { createActMounter, typeInto } from '@/test-support/act-mount';
import { patchGlobal, type RendreGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import CommunityLinkScreen from './community-link';
import MyTrackingLinkScreen from './my-tracking-link';
import ShareLinkScreen from './share-link';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const restores: RendreGlobal[] = [];

beforeAll(async () => {
  await Promise.all([loadInterfaceCatalog('fr'), loadLinkFamiliesCatalog('fr'), loadInviteCatalog('fr')]);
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
  installHapticsDriver(null);
  appQueryClient.clear();
});

const open = async (path: string) => {
  const { Router } = createRouter(
    {
      share: { pattern: '/links/share/$link', screen: async () => ({ default: ShareLinkScreen }) },
      tracking: { pattern: '/links/tracking/$token', screen: async () => ({ default: MyTrackingLinkScreen }) },
      community: { pattern: '/links/communities/$community', screen: async () => ({ default: CommunityLinkScreen }) },
    },
    () => <p>absent</p>,
  );
  navigate(path, true);
  const host = await mounter.mount(<Router wrap={(children) => children} skeleton={null} />);
  for (let attempt = 0; attempt < 40 && host.querySelector('[data-share-link-actions], [data-detail-actions]') === null; attempt += 1) await mounter.settle();
  for (let attempt = 0; attempt < 10; attempt += 1) await mounter.settle();
  return host;
};

describe('la fiche d’un lien de partage inactif ne redit pas sa cause', () => {
  test('conversation fermée : la raison est sur le billet, l’interrupteur ne la redit pas', async () => {
    const host = await open('/links/share/mshy_salon-ete_91e2');
    expect(host.querySelector('[data-share-link-reason]')).not.toBeNull();
    expect(host.textContent).not.toContain('Personne ne peut plus entrer');
  });

  test('désactivé à la main : les deux phrases restent', async () => {
    const host = await open('/links/share/mshy_newsletter_5c21');
    expect(host.querySelector('[data-share-link-reason]')).not.toBeNull();
    expect(host.textContent).toContain('Personne ne peut plus entrer');
  });
});

describe('« Qui peut entrer » suit les entrées, avant les chiffres', () => {
  test('la configuration précède les visites et les arrivées', async () => {
    const host = await open('/links/share/mshy_equipe-deploiement_7f3a');
    const entries = host.querySelector('[data-share-link-entries]');
    const configuration = host.querySelector('[data-share-link-configuration]');
    const stat = host.querySelector('[data-share-link-stat]');
    expect(entries?.compareDocumentPosition(configuration as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(configuration?.compareDocumentPosition(stat as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
});

const cuesHeard = (): HapticCue[] => {
  const cues: HapticCue[] = [];
  installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
  return cues;
};

const goOffline = () => restores.push(patchGlobal(navigator, 'onLine', { configurable: true, get: () => false }));

const flip = async (host: HTMLElement) => {
  await mounter.click(host.querySelector<HTMLElement>('[data-links-active-toggle]'));
  for (let attempt = 0; attempt < 5; attempt += 1) await mounter.settle();
};

describe('l’interrupteur « Actif » vibre au toucher, et à l’échec', () => {
  for (const path of ['/links/share/mshy_equipe-deploiement_7f3a', '/links/tracking/rentree', '/links/communities/cm1']) {
    test(`${path} : léger au toucher, rien d’autre quand la bascule aboutit`, async () => {
      const host = await open(path);
      const cues = cuesHeard();
      await flip(host);
      expect(cues).toEqual(['light']);
      mounter.unmountAll();
      const reopened = await open(path);
      await flip(reopened);
      expect(reopened.querySelector('[data-links-active-toggle]')?.getAttribute('aria-checked')).toBe('true');
    });

    test(`${path} : léger puis avertissement quand la bascule échoue`, async () => {
      const host = await open(path);
      const cues = cuesHeard();
      goOffline();
      await flip(host);
      expect(cues).toEqual(['light', 'warning']);
    });
  }
});

describe('remettre le compteur à zéro se sent', () => {
  test('confirmer vibre légèrement, l’issue réussie confirme', async () => {
    const host = await open('/links/share/mshy_equipe-deploiement_7f3a');
    await mounter.click(host.querySelector<HTMLElement>('[data-share-link-reset] button, button[data-share-link-reset]'));
    const cues = cuesHeard();
    await mounter.click(document.querySelector<HTMLElement>('[data-confirm-dialog="resetShareLinkUses"] [data-confirm="confirm"]'));
    for (let attempt = 0; attempt < 5; attempt += 1) await mounter.settle();
    expect(cues).toEqual(['light', 'success']);
  });
});

describe('enregistrer un lien de suivi se sent', () => {
  test('un nouveau nom enregistré confirme par une vibration de succès', async () => {
    const host = await open('/links/tracking/rentree');
    await mounter.click(host.querySelector<HTMLElement>('[data-detail-action="edit"] button'));
    const sheet = document.querySelector('dialog[data-tracking-edit-sheet]');
    typeInto(sheet?.querySelector<HTMLInputElement>('#tracking-edit-name') ?? null, 'Rentrée 2027');
    const cues = cuesHeard();
    await mounter.submit(sheet as HTMLElement);
    for (let attempt = 0; attempt < 5; attempt += 1) await mounter.settle();
    expect(cues).toEqual(['success']);
  });
});
