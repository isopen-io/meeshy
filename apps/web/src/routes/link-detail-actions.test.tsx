import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { COMMUNITY_LINKS_QUERY_KEY, type CommunityLink } from '@/lib/api/community-links';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadLinkFamiliesCatalog } from '@/lib/i18n-link-families-catalog';
import { createRouter, navigate } from '@/lib/router';
import { createActMounter, typeInto } from '@/test-support/act-mount';
import { stubGlobal, type RendreGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import CommunityLinkScreen from './community-link';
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
  for (const restore of restores.splice(0)) restore();
  appQueryClient.clear();
});

const open = async (path: string) => {
  const { Router } = createRouter(
    {
      tracking: { pattern: '/links/tracking/$token', screen: async () => ({ default: MyTrackingLinkScreen }) },
      community: { pattern: '/links/communities/$community', screen: async () => ({ default: CommunityLinkScreen }) },
    },
    () => <p>absent</p>,
  );
  navigate(path, true);
  const host = await mounter.mount(<Router wrap={(children) => children} skeleton={null} />);
  for (let attempt = 0; attempt < 40 && host.querySelector('[data-detail-actions]') === null; attempt += 1) await mounter.settle();
  return host;
};

const actionsOf = (host: ParentNode) => Array.from(host.querySelectorAll('[data-detail-action]')).map((node) => node.getAttribute('data-detail-action'));
const press = async (host: ParentNode, name: string) => {
  await act(async () => void host.querySelector<HTMLButtonElement>(`[data-detail-action="${name}"] button`)?.click());
  await mounter.settle();
};

describe('la fiche d’un lien de suivi se manie comme sur iOS', () => {
  test('le billet porte Copier · QR · Partager · Modifier, en actions du kit', async () => {
    const host = await open('/links/tracking/rentree');
    expect(actionsOf(host)).toEqual(['copy', 'qr', 'share', 'edit']);
    expect(host.querySelectorAll('[data-detail-actions] [data-kit-action]').length).toBe(4);
  });

  test('« Actif » est un interrupteur sous le billet, et Supprimer descend en bas de page', async () => {
    const host = await open('/links/tracking/rentree');
    const toggle = host.querySelector('[data-links-active-toggle]');
    expect(toggle?.getAttribute('role')).toBe('switch');
    expect(toggle?.getAttribute('aria-checked')).toBe('true');
    const remove = host.querySelector('[data-tracking-delete]');
    expect(remove?.textContent).toContain('Supprimer');
    expect(remove?.compareDocumentPosition(host.querySelector('[data-detail-actions]') as Node)).toBe(Node.DOCUMENT_POSITION_PRECEDING);
  });

  test('QR agrandit le code du lien, nommé par lui', async () => {
    const host = await open('/links/tracking/rentree');
    await press(host, 'qr');
    expect(document.querySelector('dialog[data-links-code-sheet] [data-sheet-title]')?.textContent).toBe('Rentrée 2026');
  });

  test('Copier montre son résultat : l’action passe à l’état actif', async () => {
    restores.push(stubGlobal(navigator, 'clipboard', { writeText: async () => undefined }));
    const host = await open('/links/tracking/rentree');
    await press(host, 'copy');
    expect(host.querySelector('[data-detail-action="copy"]')?.getAttribute('data-kind')).toBe('active');
    expect(host.querySelector('[data-detail-action="copy"] [data-kit-action-title]')?.textContent).toBe('Copié');
  });
});

describe('modifier un lien de suivi, comme TrackingLinkEditSheet', () => {
  test('Modifier ouvre la feuille ; enregistrer un nouveau nom le peint aussitôt et le dit', async () => {
    const host = await open('/links/tracking/rentree');
    await press(host, 'edit');
    const sheet = document.querySelector('dialog[data-tracking-edit-sheet]');
    expect(sheet).not.toBeNull();
    typeInto(sheet?.querySelector<HTMLInputElement>('#tracking-edit-name') ?? null, 'Rentrée 2027');
    await act(async () => void sheet?.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await mounter.settle();
    expect(document.querySelector('dialog[data-tracking-edit-sheet]')).toBeNull();
    expect(host.textContent).toContain('Rentrée 2027');
    expect(host.querySelector('[data-links-announcement]')?.textContent).toBe('Lien enregistré');
  });
});

describe('la fiche d’un lien de communauté se manie comme sur iOS', () => {
  test('Copier · QR · Partager · Ouvrir, et l’interrupteur sous le billet', async () => {
    const host = await open('/links/communities/cm1');
    expect(actionsOf(host)).toEqual(['copy', 'qr', 'share', 'open']);
    expect(host.querySelector('[data-links-active-toggle]')?.getAttribute('aria-checked')).toBe('true');
  });

  test('un lien en pause se lit éteint', async () => {
    const host = await open('/links/communities/cm2');
    expect(host.querySelector('[data-links-active-toggle]')?.getAttribute('aria-checked')).toBe('false');
  });

  test('l’interrupteur met le lien d’entrée en pause, et le dit (#20255)', async () => {
    const host = await open('/links/communities/cm1');
    await act(async () => void host.querySelector<HTMLButtonElement>('[data-links-active-toggle]')?.click());
    await mounter.settle();
    expect(host.querySelector('[data-links-active-toggle]')?.getAttribute('aria-checked')).toBe('false');
    expect(host.querySelector('[data-links-announcement]')?.textContent).toBe('Lien désactivé');
  });

  test('une passerelle qui ne sert pas l’état n’offre aucune bascule', async () => {
    const served: readonly CommunityLink[] = [
      { id: 'cm9', name: 'Sans état', identifier: 'mshy_sans-etat', avatar: null, isPrivate: false, role: 'admin', memberCount: 3, createdAt: null, joinLinkPaused: null },
    ];
    appQueryClient.setQueryData(COMMUNITY_LINKS_QUERY_KEY, served);
    const host = await open('/links/communities/cm9');
    expect(actionsOf(host)).toEqual(['copy', 'qr', 'share', 'open']);
    expect(host.querySelector('[data-links-active-toggle]')).toBeNull();
  });
});
