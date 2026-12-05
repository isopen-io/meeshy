import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { SettingsAnnounce } from './settings-announce';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, rerender, unmountAll } = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(unmountAll);

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

describe('l’annonce flottante des réglages', () => {
  test('la région polie reste montée ; vide, elle ne montre aucune pastille', async () => {
    const host = await mount(<SettingsAnnounce text="" data="data-settings-notice" />);
    const region = host.querySelector('[data-settings-notice]');
    expect(region?.getAttribute('role')).toBe('status');
    expect(region?.getAttribute('aria-live')).toBe('polite');
    expect(region?.querySelector('[data-layer-motion]')).toBeNull();
  });

  test('la pastille entre en mouvement, et reste le temps de sa sortie quand le texte s’efface', async () => {
    const host = await mount(<SettingsAnnounce text="" data="data-sessions-announce" />);
    await rerender(host, <SettingsAnnounce text="Session fermée" data="data-sessions-announce" />);
    const pill = host.querySelector('[data-sessions-announce] [data-layer-motion]');
    expect(pill?.textContent).toBe('Session fermée');
    expect(pill?.hasAttribute('data-leaving')).toBe(false);

    await rerender(host, <SettingsAnnounce text="" data="data-sessions-announce" />);
    expect(host.querySelector('[data-sessions-announce] [data-layer-motion]')?.hasAttribute('data-leaving')).toBe(true);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 250));
    });
    expect(host.querySelector('[data-sessions-announce] [data-layer-motion]')).toBeNull();
  });
});
