import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadInviteCatalog } from '@/lib/i18n-invite-catalog';
import { loadLinkFamiliesCatalog } from '@/lib/i18n-link-families-catalog';
import { noteCreatedAndCopied, takeCreatedAndCopied } from '@/lib/links/created-notice';
import { createRouter, navigate } from '@/lib/router';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { createActMounter, typeInto } from '@/test-support/act-mount';
import { stubGlobal, type RendreGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import AffiliateLinkNewScreen from './affiliate-link-new';
import MyTrackingLinkScreen from './my-tracking-link';
import MyTrackingLinkNewScreen from './my-tracking-link-new';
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

const cuesHeard = (): HapticCue[] => {
  const cues: HapticCue[] = [];
  installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
  return cues;
};

const settleMany = async () => {
  for (let attempt = 0; attempt < 8; attempt += 1) await mounter.settle();
};

describe('créer un lien se sent, et l’adresse part au presse-papiers', () => {
  test('un lien de suivi créé : succès, adresse copiée, et la fiche le dit à l’arrivée', async () => {
    const copied: string[] = [];
    restores.push(stubGlobal(navigator, 'clipboard', { writeText: async (text: string) => void copied.push(text) }));
    const host = await mounter.mount(<MyTrackingLinkNewScreen />);
    typeInto(host.querySelector<HTMLInputElement>('#tracking-url'), 'https://exemple.fr/page');
    typeInto(host.querySelector<HTMLInputElement>('#tracking-token'), 'creerici');
    await mounter.settle();
    const cues = cuesHeard();
    await mounter.submit(host);
    await settleMany();
    expect(cues).toContain('success');
    expect(copied.some((text) => text.endsWith('/l/creerici'))).toBe(true);
    expect(takeCreatedAndCopied('creerici')).toBe(true);
  });

  test('un lien de parrainage créé : succès', async () => {
    const host = await mounter.mount(<AffiliateLinkNewScreen />);
    typeInto(host.querySelector<HTMLInputElement>('input'), 'Amis de la fac');
    await mounter.settle();
    const cues = cuesHeard();
    await mounter.submit(host);
    await settleMany();
    expect(cues).toContain('success');
  });
});

describe('la fiche d’un lien tout juste créé et copié le dit une fois', () => {
  const open = async (path: string) => {
    const { Router } = createRouter(
      {
        share: { pattern: '/links/share/$link', screen: async () => ({ default: ShareLinkScreen }) },
        tracking: { pattern: '/links/tracking/$token', screen: async () => ({ default: MyTrackingLinkScreen }) },
      },
      () => <p>absent</p>,
    );
    navigate(path, true);
    const host = await mounter.mount(<Router wrap={(children) => children} skeleton={null} />);
    for (let attempt = 0; attempt < 40 && host.querySelector('[data-share-link-actions], [data-detail-actions]') === null; attempt += 1) await mounter.settle();
    await settleMany();
    return host;
  };

  test('partage : « Lien créé et copié » à l’arrivée', async () => {
    noteCreatedAndCopied('mshy_equipe-deploiement_7f3a');
    const host = await open('/links/share/mshy_equipe-deploiement_7f3a');
    expect(host.querySelector('[data-links-announcement]')?.textContent).toBe('Lien créé et copié');
  });

  test('suivi : « Lien créé et copié » à l’arrivée, et pas à la visite suivante', async () => {
    noteCreatedAndCopied('rentree');
    const first = await open('/links/tracking/rentree');
    expect(first.querySelector('[data-links-announcement]')?.textContent).toBe('Lien créé et copié');
    mounter.unmountAll();
    const second = await open('/links/tracking/rentree');
    expect(second.querySelector('[data-links-announcement]')?.textContent ?? '').not.toBe('Lien créé et copié');
  });
});
