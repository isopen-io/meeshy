import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';

import { fixtureMyProfile } from '@/lib/api/fixtures-profile';
import { MY_PROFILE_QUERY_KEY } from '@/lib/api/profile';
import { appQueryClient, CACHE_SCHEMA, createAppQueryClient } from '@/lib/api/query-client';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import ProfileScreen from './profile';

/**
 * UN PROFIL RANGÉ PAR LA VERSION D'AVANT (#19342) — sans ville, sans cercle de ville, sans voix. Il est relu du
 * stockage sous le MÊME `CACHE_SCHEMA`, et la fiche s'affiche : ce qu'il ne dit pas est absent, jamais vide.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const NEW_KEYS = ['city', 'cityCircle', 'voicePublic', 'voiceSampleUrl', 'voiceSampleDurationMs'];
const BUSTER = `2.0.0-test:${CACHE_SCHEMA}:u1`;

let root: Root | null = null;

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/me' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  appQueryClient.clear();
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const memoryStorage = () => {
  const raw = new Map<string, string>();
  return {
    getItem: (key: string) => raw.get(key) ?? null,
    setItem: (key: string, value: string) => void raw.set(key, value),
    removeItem: (key: string) => void raw.delete(key),
  };
};

const previousShape = () => ({
  ...Object.fromEntries(Object.entries(fixtureMyProfile()).filter(([key]) => !NEW_KEYS.includes(key))),
  displayName: 'Profil Rangé Avant',
});

test('un profil rangé avant la ville et la voix se relit, et la fiche s’affiche sans champ vide', async () => {
  const storage = memoryStorage();
  const before = createAppQueryClient({ storage, buster: BUSTER });
  before.setQueryData(MY_PROFILE_QUERY_KEY, previousShape());
  before.persist();

  const reread: unknown = createAppQueryClient({ storage, buster: BUSTER }).getQueryData(MY_PROFILE_QUERY_KEY);
  expect(reread).toEqual(previousShape());
  /* L'écran lit le client de l'application, jamais celui du contexte. */
  appQueryClient.setQueryData(MY_PROFILE_QUERY_KEY, reread);

  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <QueryClientProvider client={appQueryClient}>
        <ProfileScreen />
      </QueryClientProvider>,
    );
  });
  for (let round = 0; round < 3 || (appQueryClient.isFetching() > 0 && round < 200); round += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  expect(container.textContent).toContain('Profil Rangé Avant');
  expect(container.querySelector('[data-profile-tab]')).not.toBeNull();
  expect(container.querySelector('[data-vitrine-voice]')).toBeNull();
  expect(container.textContent).not.toMatch(/undefined|null|NaN/);
});
