import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { PublicProfileView } from '@/lib/api/public-profile';
import { publicProfileQueryKey } from '@/lib/api/public-profile';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { loadVoiceRightsCatalog } from '@/lib/i18n-voice-rights-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { UserProfileView } from './user-profile';

/**
 * **LA VITRINE D'UN AUTRE, CÂBLÉE** (#19337) — les sections elles-mêmes se prouvent dans
 * `profile-vitrine-parts.test.tsx` et `profile-live-section.test.tsx` ; ici : ce que la fiche servie porte arrive
 * à sa place, et une fiche bloquée ne le montre plus.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/u/kwame-mensah' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadVoiceRightsCatalog('fr'), import('./profile-vitrine-parts'), import('./profile-live-section'), import('@/components/kit/meeshy-living-banner')]);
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
  sessionStore.getState().clearSession();
});

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });

const KEY = publicProfileQueryKey('kwame-mensah');

async function mountWith(change: (view: PublicProfileView) => PublicProfileView): Promise<HTMLDivElement> {
  sessionStore.getState().establish({ user: { id: 'u-lecteur', username: 'lecteur', displayName: 'Lecteur' }, token: 't', sessionToken: 's', expiresIn: 3600 });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  await act(async () => {
    root.render(
      <QueryClientProvider client={appQueryClient}>
        <UserProfileView username="kwame-mensah" />
      </QueryClientProvider>,
    );
  });
  await settle();
  await settle();
  act(() => {
    appQueryClient.setQueryData<PublicProfileView>(KEY, (view) => (view === undefined ? view : change(view)));
  });
  await settle();
  await settle();
  return container;
}

const SERVED = { banner: null, voicePublic: true, voiceSampleUrl: 'https://static.test/v.webm', languages: ['fr', 'pt'], city: 'Lisbonne' } as const;
const withServed = (view: PublicProfileView): PublicProfileView => {
  const { decor: _decor, ...profile } = view.profile;
  return { ...view, profile: { ...profile, ...SERVED } };
};

describe('la Vitrine d’un autre', () => {
  test('ses langues et sa ville servies se lisent sous son identité, sa voix avant ses chiffres', async () => {
    const el = await mountWith(withServed);
    expect(el.querySelector('[data-vitrine-facts]')?.textContent).toContain('Lisbonne');
    expect(el.querySelectorAll('[data-vitrine-fact="language"]').length).toBe(2);
    const voice = el.querySelector('[data-vitrine-voice]');
    const figures = el.querySelector('[data-profile-stats]');
    expect(voice).not.toBeNull();
    expect((voice?.compareDocumentPosition(figures as Node) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });

  test('sans photo ni design, sa bannière est vivante', async () => {
    const el = await mountWith(withServed);
    expect(el.querySelector('[data-user-banner] [data-kit-banner]')).not.toBeNull();
  });

  test('rien de servi : ni puce, ni voix, ni cadenas à leur place', async () => {
    const el = await mountWith((view) => view);
    expect(el.querySelector('[data-vitrine-facts]')).toBeNull();
    expect(el.querySelector('[data-vitrine-voice]')).toBeNull();
    expect(el.querySelector('[data-vitrine-live]')).toBeNull();
    expect(el.querySelector('[data-kit-locked-row]')).toBeNull();
  });

  test('une fiche que j’ai bloquée ne montre ni ses puces ni sa voix', async () => {
    const el = await mountWith((view) => ({ ...withServed(view), blockedByViewer: true }));
    expect(el.querySelector('[data-vitrine-facts]')).toBeNull();
    expect(el.querySelector('[data-vitrine-voice]')).toBeNull();
  });
});
