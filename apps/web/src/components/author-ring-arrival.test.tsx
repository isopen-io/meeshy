import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { createRoot } from 'react-dom/client';

import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { Avatar } from './avatar';

/**
 * **LE CONTOUR SE POSE APRÈS L'ÉCRAN, SANS LE DÉPLACER** (#25610) — l'avatar se
 * peint d'abord sobre, puis le contour arrive avec le chunk des dessins, dans la
 * MÊME empreinte. Une instance NEUVE d'`author-ring.ts` (spécificateur suffixé)
 * rejoue une session où les dessins ne sont pas encore chargés : le
 * préchargement des témoins (`interface-catalog-preload.ts`) ne la touche pas.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const filet: ServedProfileDecorItem = { pack: 'contours-essentiels', item: 'filet', origin: 'builtin', contract: null };

type AuthorRingModule = typeof import('@/lib/profile-decor/author-ring');

const freshAuthorRing = (): Promise<AuthorRingModule> => import(`../lib/profile-decor/author-ring.ts?arrival=${Math.random()}`) as Promise<AuthorRingModule>;

const footprint = (host: HTMLElement): string => {
  const box = host.firstElementChild as HTMLElement | null;
  return `${box?.style.width ?? ''}×${box?.style.height ?? ''}`;
};

describe('le contour d’un auteur arrive après l’écran (#25610)', () => {
  test('sobre au premier rendu, décoré à l’arrivée des dessins, dans la même empreinte', async () => {
    const { useRingDesign, preloadRingDesigns } = await freshAuthorRing();
    const Probe = () => <Avatar initials="AD" color="#6366F1" size={36} name="Awa" ring={useRingDesign(filet)} />;
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    act(() => root.render(<Probe />));
    const before = { ring: host.querySelector('[data-avatar-ring]'), footprint: footprint(host) };

    await act(async () => {
      await preloadRingDesigns();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(before.ring).toBe(null);
    expect(host.querySelector('[data-avatar-ring]')?.getAttribute('data-avatar-ring')).toBe('filet');
    expect(footprint(host)).toBe(before.footprint);
    act(() => root.unmount());
    host.remove();
  });

  test('une fois les dessins chargés, un avatar monté ensuite porte son contour dès son premier rendu', async () => {
    const { useRingDesign, preloadRingDesigns } = await freshAuthorRing();
    await preloadRingDesigns();
    const Probe = () => <Avatar initials="AD" color="#6366F1" size={36} name="Awa" ring={useRingDesign(filet)} />;
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    act(() => root.render(<Probe />));

    expect(host.querySelector('[data-avatar-ring]')?.getAttribute('data-avatar-ring')).toBe('filet');
    act(() => root.unmount());
    host.remove();
  });
});
