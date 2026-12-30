import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { publicProfileQueryKey } from '@/lib/api/public-profile';
import { appQueryClient } from '@/lib/api/query-client';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { UserProfileView } from './user-profile';
import { isolateSessionStore } from '@/test-support/session-isolation';

isolateSessionStore();

/**
 * **« SES ADRESSES » SUR LA VITRINE D'UN AUTRE** (#19177, lot #18879) — le
 * câblage : la section naît de la fiche servie (`view.data`), entre les
 * statistiques et les publications, sur la Vitrine d'un autre seulement.
 * Champ absent ⇒ la fiche actuelle, sans section.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/u/kwame-mensah' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let mounted: { readonly container: HTMLDivElement; readonly root: Root } | null = null;

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted?.container.remove();
  mounted = null;
  appQueryClient.clear();
});

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

async function facesSettled(): Promise<void> {
  const deadline = Date.now() + 2000;
  while (document.querySelector('.kit-seg-pages__page[data-phase="exit"]') !== null && Date.now() < deadline) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  }
}

async function mount(username: string, tab?: 'actions'): Promise<HTMLDivElement> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  await act(async () => {
    root.render(
      <QueryClientProvider client={appQueryClient}>
        <UserProfileView username={username} />
      </QueryClientProvider>,
    );
  });
  await settle();
  await settle();
  if (tab === undefined) return container;
  act(() => (container.querySelector('[data-profile-face-tab="actions"]') as HTMLButtonElement).click());
  await facesSettled();
  await settle();
  await settle();
  return container;
}

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/gu, ' ').trim();

const SERVED_ADDRESSES = [
  { id: 'a1', title: 'Portfolio', url: 'https://leomarchetti.photo/', glyph: 'site' as const, trackedPath: '/l/Ab3xYz' },
  { id: 'a2', title: 'Musique', url: 'https://soundcloud.com/aissa', glyph: 'music' as const },
];
const SERVED_LOCKED = [{ circle: 'FRIEND' as const, count: 2 }];

/**
 * La fiche servie, comme la passerelle la rendrait — adresses comprises.
 * APRÈS le montage : le contrôleur relit à chaque ouverture
 * (`refetchOnMount: 'always'`), une graine posée avant serait écrasée par
 * la fixture, qui ne porte pas d'adresses.
 */
async function serveAddresses(handle: string): Promise<void> {
  const base = appQueryClient.getQueryData(publicProfileQueryKey(handle));
  if (base === null || base === undefined) throw new Error(`fiche absente du cache pour ${handle}`);
  act(() => {
    appQueryClient.setQueryData(publicProfileQueryKey(handle), {
      ...(base as Record<string, unknown>),
      addresses: SERVED_ADDRESSES,
      lockedAddresses: SERVED_LOCKED,
    });
  });
  /* La section est un morceau chargé à la demande : on l'attend, elle ou son absence. */
  for (let attempt = 0; attempt < 20 && document.querySelector('[data-profile-addresses]') === null; attempt += 1) await settle();
}

describe('la Vitrine d’un autre porte ses adresses servies', () => {
  test('la section vit entre les statistiques et les publications, sur la Vitrine', async () => {
    const el = await mount('kwame-mensah');
    await serveAddresses('kwame-mensah');
    const vitrine = el.querySelector('[data-profile-face="vitrine"]');
    const section = vitrine?.querySelector('[data-profile-addresses]') ?? null;
    expect(section).not.toBeNull();
    expect(text(section)).toContain('Ses adresses');
    expect(text(section)).toContain('Portfolio');
    /* Ce que la passerelle garde fermé ne s'annonce pas (loi 4, #19674). */
    expect(text(section)).not.toContain('réservé');
    const stats = vitrine?.querySelector('[data-profile-stats]');
    const posts = vitrine?.querySelector('[data-profile-posts-section]');
    expect(stats !== null && stats !== undefined && section !== null && Boolean(stats.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(section !== null && posts !== null && posts !== undefined && Boolean(section.compareDocumentPosition(posts) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });

  test('le lien suivi prime sur l’URL directe, et la section n’est pas sur Actions', async () => {
    const el = await mount('kwame-mensah');
    await serveAddresses('kwame-mensah');
    const link = el.querySelector('[data-profile-addresses] a[href="/l/Ab3xYz"]');
    expect(link).not.toBeNull();
    expect(link?.getAttribute('target')).toBe('_blank');
    act(() => (el.querySelector('[data-profile-face-tab="actions"]') as HTMLButtonElement).click());
    await facesSettled();
    await settle();
    expect(el.querySelector('[data-profile-addresses]')).toBeNull();
    expect(el.querySelector('[data-profile-face="actions"]')).not.toBeNull();
  });

  test('sur sa propre fiche, la section ne se pose pas — même si la fiche en porte', async () => {
    const el = await mount('vous');
    await serveAddresses('vous');
    expect(el.querySelector('[data-profile-addresses]')).toBeNull();
  });

  test('champ absent ⇒ la fiche actuelle, aucune section, aucune erreur', async () => {
    const el = await mount('kwame-mensah');
    expect(el.querySelector('[data-profile-addresses]')).toBeNull();
    expect(el.querySelector('[data-profile-stats]')).not.toBeNull();
    expect(el.querySelector('[data-profile-posts-section]')).not.toBeNull();
  });
});
