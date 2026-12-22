import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { loadCircleNotifyCatalog } from '@/lib/i18n-circle-notify-catalog';
import type { SafeStorage } from '@/lib/storage';
import { SYNC_PILL_DEFAULTS } from '@/lib/view/sync-pill-filter';
import { createSyncPillPreferencesStore } from '@/lib/view/sync-pill-preferences';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { SyncPillSection } from './settings-sync-pill';

/** LA PASTILLE SE RÈGLE FAMILLE PAR FAMILLE (#25339) — miroir de `SyncPillSettingsSection` iOS. */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadCircleNotifyCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const memoire = (): SafeStorage => {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
};

const switchOf = (host: HTMLElement, field: string) => host.querySelector<HTMLButtonElement>(`[data-setting="syncPill-${field}"]`);

describe('SyncPillSection', () => {
  test('sept bascules, la frappe d’abord ; seule celle de l’Inbox est allumée parmi les trois de la frappe', async () => {
    const host = await mount(<SyncPillSection language="fr" store={createSyncPillPreferencesStore({ storage: memoire() })} />);
    const names = [...host.querySelectorAll('[role="switch"]')].map((node) => node.getAttribute('aria-label'));
    expect(names).toEqual([
      'Frappe dans mes conversations privées',
      'Frappe dans les groupes',
      'Frappe dans les communautés et canaux',
      'Connexion et hors ligne',
      'Envois en cours',
      'Annonces de mes proches',
      'Acte du Jeu',
    ]);
    expect(switchOf(host, 'typingInDirect')?.getAttribute('aria-checked')).toBe('true');
    expect(switchOf(host, 'typingInGroups')?.getAttribute('aria-checked')).toBe('false');
    expect(switchOf(host, 'typingInCommunities')?.getAttribute('aria-checked')).toBe('false');
  });

  test('allumer la frappe des groupes s’enregistre et se voit', async () => {
    const store = createSyncPillPreferencesStore({ storage: memoire() });
    const host = await mount(<SyncPillSection language="fr" store={store} />);
    await act(async () => switchOf(host, 'typingInGroups')?.click());
    expect(store.get()).toEqual({ ...SYNC_PILL_DEFAULTS, typingInGroups: true });
    expect(switchOf(host, 'typingInGroups')?.getAttribute('aria-checked')).toBe('true');
  });
});
