import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { callEngineFailureStore } from '@/lib/calls/call-engine-failure-store';
import { loadInterfaceCatalog, translate } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import CallEngineFailureLayer from './call-engine-failure-layer';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
afterEach(() => {
  unmountAll();
  callEngineFailureStore.setState({ retry: null });
});

describe('le toast de moteur absent', () => {
  test('rien à dire : rien rendu', async () => {
    const container = await mount(<CallEngineFailureLayer />);
    expect(container.querySelector('[data-call-engine-failure]')).toBeNull();
  });

  test('il dit l’échec, et « Réessayer » se retire puis rejoue le geste', async () => {
    let retried = 0;
    callEngineFailureStore.setState({ retry: () => void (retried += 1) });
    const container = await mount(<CallEngineFailureLayer />);
    expect(container.textContent).toContain('L’appel n’a pas pu démarrer');
    const button = container.querySelector<HTMLButtonElement>('[data-call-engine-retry]');
    expect(button?.textContent).toBe('Réessayer');
    act(() => button?.click());
    expect(retried).toBe(1);
    expect(callEngineFailureStore.getState().retry).toBeNull();
  });

  test('« Réessayer » et « Fermer » sont les mots de l’écran de fin d’appel', async () => {
    callEngineFailureStore.setState({ retry: () => undefined });
    const container = await mount(<CallEngineFailureLayer />);
    const retryLabel = container.querySelector('[data-call-engine-retry]')?.textContent;
    const closeLabel = container.querySelector('[data-call-engine-close]')?.textContent;
    expect([retryLabel, closeLabel]).toEqual([translate('fr', 'call.retry'), translate('fr', 'call.close')]);
  });

  test('« Fermer » retire le toast sans rejouer le geste', async () => {
    let retried = 0;
    callEngineFailureStore.setState({ retry: () => void (retried += 1) });
    const container = await mount(<CallEngineFailureLayer />);
    const close = container.querySelector<HTMLButtonElement>('[data-call-engine-close]');
    act(() => close?.click());
    expect(retried).toBe(0);
    expect(callEngineFailureStore.getState().retry).toBeNull();
  });
});
