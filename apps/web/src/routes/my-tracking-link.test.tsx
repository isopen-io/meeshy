import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadLinkFamiliesCatalog } from '@/lib/i18n-link-families-catalog';
import { createRouter, navigate } from '@/lib/router';
import { createActMounter } from '@/test-support/act-mount';
import type { RendreGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubOnline } from '@/test-support/navigator-online';

import MyTrackingLinkScreen from './my-tracking-link';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const restores: RendreGlobal[] = [];

beforeAll(async () => {
  await Promise.all([loadInterfaceCatalog('fr'), loadLinkFamiliesCatalog('fr')]);
  ensureHappyDomRegistered({ url: 'http://localhost/links/tracking/rentree' });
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

async function mountTrackingDetail(token: string): Promise<HTMLDivElement> {
  const { Router } = createRouter(
    { detail: { pattern: '/links/tracking/$token', screen: async () => ({ default: MyTrackingLinkScreen }) } },
    () => <p>absent</p>,
  );
  navigate(`/links/tracking/${token}`, true);
  const host = await mounter.mount(<Router wrap={(children) => children} skeleton={null} />);
  for (let attempt = 0; attempt < 40 && host.querySelector('[data-tracking-delete]') === null; attempt += 1) await mounter.settle();
  return host;
}

async function openDeleteConfirmation(host: HTMLDivElement): Promise<void> {
  await mounter.click(host.querySelector<HTMLButtonElement>('[data-tracking-delete]'));
  for (let attempt = 0; attempt < 10 && host.querySelector('[data-confirm-dialog="deleteTrackingLink"]') === null; attempt += 1) await mounter.settle();
}

describe('supprimer un lien de suivi, pendant l’attente de la passerelle', () => {
  test('le cache vidé optimistement, la fiche et la confirmation busy restent jusqu’au résultat', async () => {
    const host = await mountTrackingDetail('rentree');
    await openDeleteConfirmation(host);
    const confirm = host.querySelector<HTMLButtonElement>('[data-confirm-dialog="deleteTrackingLink"] [data-confirm="confirm"]');
    expect(confirm).not.toBeNull();
    /* Clic SYNCHRONE : la suppression optimiste a déjà vidé le cache, la
       promesse n’a pas encore répondu. La fiche et la confirmation busy
       doivent tenir pendant cet intervalle. */
    act(() => {
      confirm?.click();
    });
    expect(host.querySelector('[data-detail-hero]')).not.toBeNull();
    expect(host.querySelector('[data-detail-actions]')).not.toBeNull();
    const busy = host.querySelector<HTMLButtonElement>('[data-confirm-dialog="deleteTrackingLink"] [data-confirm="confirm"]');
    expect(busy?.hasAttribute('disabled')).toBe(true);
    expect(busy?.getAttribute('aria-busy')).toBe('true');
  });

  test('hors ligne, la fiche demeure, la confirmation se ferme et l’échec s’annonce', async () => {
    const host = await mountTrackingDetail('news42');
    await openDeleteConfirmation(host);
    restores.push(stubOnline(false));
    const confirm = host.querySelector<HTMLButtonElement>('[data-confirm-dialog="deleteTrackingLink"] [data-confirm="confirm"]');
    await mounter.click(confirm);
    /* Une fenêtre modale rend le reste inerte : l'annonce de l'échec ne s'entendrait ni ne se lirait sous
       elle. La confirmation se ferme donc, la fiche reste, et l'échec se dit. */
    expect(host.querySelector('[data-confirm-dialog="deleteTrackingLink"]')).toBeNull();
    expect(host.querySelector('[data-detail-hero]')).not.toBeNull();
    expect(host.querySelector('[data-links-announcement]')?.getAttribute('data-announce-tone')).toBe('error');
  });
});
