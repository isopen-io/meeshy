import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { ChunkLoadError } from '@/lib/view/retryable-chunk';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubOnline } from '@/test-support/navigator-online';

import { loadScreenFailure, ScreenFailure } from './screen-failure';
import { SCREEN_FAILURE_WORDS } from './screen-failure-view';

/** L'état d'un écran qui ne vient pas (#12915) : une sortie qui marche, dans les sept langues. */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadScreenFailure();
});
afterEach(() => unmountAll());
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const press = async (failure: { readonly attempts: number; readonly online: boolean }): Promise<readonly string[]> => {
  const calls: string[] = [];
  const restore = stubOnline(failure.online);
  try {
    const root = await mount(
      <ScreenFailure
        error={new ChunkLoadError(new Error('introuvable'), failure.attempts, () => undefined)}
        retry={() => calls.push('retry')}
        reload={() => calls.push('reload')}
      />,
    );
    const button = root.querySelector('button');
    if (button === null) throw new Error('aucune sortie');
    act(() => button.click());
  } finally {
    restore();
  }
  return calls;
};

describe('« Réessayer »', () => {
  test('un premier échec redemande le fichier', async () => {
    expect(await press({ attempts: 1, online: true })).toEqual(['retry']);
  });

  test('un fichier perdu deux fois en ligne a quitté le serveur : la page se recharge', async () => {
    expect(await press({ attempts: 2, online: true })).toEqual(['reload']);
  });

  test('hors ligne, jamais de rechargement : il perdrait l’application ouverte', async () => {
    expect(await press({ attempts: 5, online: false })).toEqual(['retry']);
  });
});

test('chaque langue a ses propres mots, sans trou', () => {
  const errors = Object.values(SCREEN_FAILURE_WORDS).map((words) => words.error);
  expect(new Set(errors).size).toBe(7);
  for (const words of Object.values(SCREEN_FAILURE_WORDS)) for (const text of Object.values(words)) expect(text.trim()).not.toBe('');
});
