import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { APP_PREFERENCES_QUERY_KEY } from '@/lib/api/app-preferences';
import { fixtureAppPreferences, fixturePatchAppPreferences } from '@/lib/api/fixtures-app-preferences';
import { appQueryClient } from '@/lib/api/query-client';
import { NOTIFICATIONS_PANEL, PRIVACY_PANEL, settingsPanelIn } from '@/lib/settings/panels';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage, setInterfaceLanguage } from '@/lib/interface-language';
import { isLicencesCatalogLoaded } from '@/lib/i18n-licences-catalog';
import { isDeviceTranslationCatalogLoaded } from '@/lib/i18n-device-translation-catalog';
import { suggestedRepliesEnabledFromCache } from '@/lib/api/app-preferences-live';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import SettingsScreen from './settings';
import { leaveReadsOffline } from '@/test-support/real-gateway-guard';

leaveReadsOffline('/me/permissions');

/**
 * LES VOLETS, MONTÉS (#21807) — l'adresse ouvre le volet, ses bascules y
 * vivent, et un réglage désigné par `?reglage=` ouvre le volet qui le porte.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();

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
  mounter.unmountAll();
  appQueryClient.clear();
  at('/');
});

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const until = async (ready: () => boolean) => {
  for (let i = 0; i < 120 && !ready(); i += 1) await act(settle);
  expect(ready()).toBe(true);
};

const at = (path: string): void => {
  const happyDom: unknown = Reflect.get(window, 'happyDOM');
  const setUrl: unknown = typeof happyDom === 'object' && happyDom !== null ? Reflect.get(happyDom, 'setURL') : undefined;
  if (typeof setUrl === 'function') Reflect.apply(setUrl, happyDom, [`http://localhost${path}`]);
};

const screen = () => (
  <QueryClientProvider client={appQueryClient}>
    <SettingsScreen />
  </QueryClientProvider>
);

const switches = (host: HTMLElement) => [...host.querySelectorAll('[role="switch"]')].map((node) => node.getAttribute('data-setting'));

describe('les volets des réglages', () => {
  test('l’accueil ne déroule plus les bascules de confidentialité ni de notification', async () => {
    at('/settings');
    const host = await mounter.mount(screen());
    await until(() => host.querySelector('[data-settings-notifications]') !== null);
    expect(switches(host).filter((key) => key === 'pushEnabled' || key === 'showOnlineStatus')).toEqual([]);
    expect(host.querySelector('[data-settings-privacy]')?.getAttribute('href')).toBe('/settings?volet=confidentialite');
  });

  test('`?volet=notifications` ouvre le volet : son titre, son retour, ses bascules dans l’ordre d’iOS', async () => {
    at('/settings?volet=notifications');
    const host = await mounter.mount(screen());
    await until(() => host.querySelector('[data-setting="pushEnabled"]') !== null);
    expect(host.querySelector('h1')?.textContent).toBe('Notifications');
    expect(host.querySelector('header a')?.getAttribute('href')).toBe('/settings');
    expect(switches(host).slice(0, 3)).toEqual(['pushEnabled', 'emailEnabled', 'soundEnabled']);
    expect(switches(host)).toHaveLength(41);
    expect(host.querySelector('#settings-notifications')?.textContent).toBe('GÉNÉRAL');
  });

  test('`?volet=medias` ouvre le volet des médias : son titre, ses politiques, la galerie', async () => {
    at('/settings?volet=medias');
    const host = await mounter.mount(screen());
    await until(() => host.querySelector('[data-media-download="image"]') !== null);
    expect(host.querySelector('[data-settings-volet]')?.getAttribute('data-settings-volet')).toBe('medias');
    expect(host.querySelector('h1')?.textContent).toBe('Médias');
    expect(host.querySelector('header a')?.getAttribute('href')).toBe('/settings');
  });

  test('`?volet=confidentialite` porte les neuf bascules de confidentialité (Analytique et la ville des publications comprises) et celle, locale, de l’adresse IP', async () => {
    at('/settings?volet=confidentialite');
    const host = await mounter.mount(screen());
    await until(() => host.querySelector('[data-setting="showOnlineStatus"]') !== null);
    expect(host.querySelector('h1')?.textContent).toBe('Confidentialité');
    expect(switches(host)).toHaveLength(10);
    expect(host.querySelector('[data-setting="attachCityToPublications"]')).not.toBeNull();
    expect(host.querySelector('#settings-privacy')?.textContent).toBe('VISIBILITÉ');
  });

  test('un cache persisté avant la ville des publications la montre ACTIVÉE, son défaut, sans attendre la relecture', async () => {
    const { attachCityToPublications: _absent, ...before } = fixtureAppPreferences();
    appQueryClient.setQueryData(APP_PREFERENCES_QUERY_KEY, before, { updatedAt: Date.now() });
    at('/settings?volet=confidentialite');
    const host = await mounter.mount(screen());
    await until(() => host.querySelector('[data-setting="attachCityToPublications"]') !== null);
    expect(host.querySelector('[data-setting="attachCityToPublications"]')?.getAttribute('aria-checked')).toBe('true');
  });

  test('un réglage désigné qui vit dans un volet ouvre ce volet', async () => {
    at('/settings?reglage=bringEnabled');
    const host = await mounter.mount(screen());
    await until(() => host.querySelector('[data-setting="bringEnabled"]') !== null);
    expect(host.querySelector('[data-settings-volet]')?.getAttribute('data-settings-volet')).toBe('notifications');
  });

  test('chaque bascule d’un volet, désignée par l’adresse, rouvre ce volet', async () => {
    for (const [panel, first] of [
      [NOTIFICATIONS_PANEL, 'pushEnabled'],
      [PRIVACY_PANEL, 'showOnlineStatus'],
    ] as const) {
      at(`/settings?volet=${panel}`);
      const host = await mounter.mount(screen());
      await until(() => host.querySelector(`[data-setting="${first}"]`) !== null);
      const keys = switches(host);
      expect(keys.length).toBeGreaterThan(0);
      expect(keys.filter((key) => key === null || settingsPanelIn(`?reglage=${key}`) !== panel)).toEqual([]);
      mounter.unmountAll();
    }
  });
});

describe('changer la langue de l’interface', () => {
  test('l’écran remonté dans la nouvelle langue rend le focus au sélecteur, pas au haut de page', async () => {
    at('/settings');
    const host = await mounter.mount(screen());
    await until(() => host.querySelector('select[data-interface-language]') !== null);
    const select = host.querySelector<HTMLSelectElement>('select[data-interface-language]');
    try {
      await act(async () => {
        if (select === null) return;
        select.value = 'en';
        select.dispatchEvent(new Event('change', { bubbles: true }));
        await settle();
      });
      await until(() => currentInterfaceLanguage() === 'en');
      mounter.unmountAll();
      const again = await mounter.mount(screen());
      await until(() => document.activeElement === again.querySelector('select[data-interface-language]'));
    } finally {
      await setInterfaceLanguage('fr');
    }
  });
});

describe('le pli des réglages', () => {
  test('ses libellés se préparent avant qu’on le déplie : la rangée des licences n’arrive pas en retard', async () => {
    at('/settings');
    const host = await mounter.mount(screen());
    await until(() => host.querySelector('[data-settings-notifications]') !== null);
    await until(() => isDeviceTranslationCatalogLoaded('fr') && isLicencesCatalogLoaded('fr'));
  });
});

describe('le thème', () => {
  test('choisir un thème passe par une transition de vue : l’écran change en fondu, pas d’un coup', async () => {
    at('/settings');
    const started: string[] = [];
    const documentHost = document as unknown as { startViewTransition?: (update: () => void) => { finished: Promise<void> } };
    const original = documentHost.startViewTransition;
    documentHost.startViewTransition = (update) => {
      started.push(document.documentElement.getAttribute('data-theme-crossfade') ?? 'absent');
      update();
      return { finished: Promise.resolve() };
    };
    try {
      const host = await mounter.mount(screen());
      await until(() => host.querySelector('[data-theme-choice="dark"]') !== null);
      await mounter.click(host.querySelector<HTMLElement>('[data-theme-choice="dark"]'));
      expect(started).toEqual(['']);
      expect(host.querySelector('[data-theme-choice="dark"]')?.getAttribute('aria-checked')).toBe('true');
    } finally {
      if (original === undefined) delete documentHost.startViewTransition;
      else documentHost.startViewTransition = original;
    }
  });
});

describe('l’annonce des réglages', () => {
  test('l’accueil et chaque volet montent l’annonce partagée de l’application, dans un hôte qui la porte', async () => {
    for (const path of ['/settings', '/settings?volet=notifications', '/settings?volet=confidentialite', '/settings?volet=medias']) {
      at(path);
      const host = await mounter.mount(screen());
      await until(() => host.querySelector('[data-settings-notice]') !== null);
      const region = host.querySelector('[data-settings-notice]');
      expect(region?.tagName).toBe('P');
      expect(region?.getAttribute('role')).toBe('status');
      expect(region?.className).toBe('sr-only');
      expect(region?.parentElement?.className).toContain('relative');
      mounter.unmountAll();
    }
  });
});

describe('les réponses suggérées, montées (#22911)', () => {
  test('on les trouve sans déplier les annexes ; un toucher les coupe à l’instant, puis l’écrit au compte', async () => {
    try {
      at('/settings');
      const host = await mounter.mount(screen());
      const toggle = () => host.querySelector<HTMLElement>('[data-setting="suggestedRepliesEnabled"]');
      await until(() => toggle() !== null && toggle()?.hasAttribute('disabled') === false);
      expect(host.querySelector('[data-settings-annex]')?.getAttribute('aria-expanded')).toBe('false');
      expect(toggle()?.getAttribute('aria-checked')).toBe('true');
      await mounter.click(toggle());
      expect(toggle()?.getAttribute('aria-checked')).toBe('false');
      expect(suggestedRepliesEnabledFromCache()).toBe(false);
      await until(() => fixtureAppPreferences().suggestedRepliesEnabled === false);
      expect(toggle()?.getAttribute('aria-checked')).toBe('false');
    } finally {
      fixturePatchAppPreferences({ suggestedRepliesEnabled: true });
    }
  });
});
