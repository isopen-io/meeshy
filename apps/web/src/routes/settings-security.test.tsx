import { QueryClient } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { SESSIONS_QUERY_KEY, type ActiveSession, type ActiveSessions } from '@/lib/api/account-security';
import type { ApiResult } from '@/lib/api/http';
import { loadSessionsCatalog } from '@/lib/i18n-sessions-catalog';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { LAYER_MOTION_MS } from '@/lib/view/layer-presence';
import { act } from 'react';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { entranceAnimationOf, pressEffectOf } from '@/test-support/style-effects';

import { SettingsSecurityScreen, type SecurityScreenDeps } from './settings-security';
import { avecHorsLigne, stubOnline } from '../test-support/navigator-online';

/**
 * SÉCURITÉ > SESSIONS (#6720) — la courante en tête et sans geste, tout ce que
 * la passerelle sait de chaque session, l'attribution DB-IP, la fermeture
 * optimiste qui se défait sur un refus, et les états dessinés.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click, settle } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadSessionsCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  unmountAll();
  installHapticsDriver(null);
});

const afterExit = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, LAYER_MOTION_MS + 40)));

const recordCues = () => {
  const cues: HapticCue[] = [];
  installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
  return cues;
};

const whileOfflineMount = async (element: Parameters<typeof mount>[0]) => {
  const rendre = stubOnline(false);
  try {
    const host = await mount(element);
    await settle();
    return host;
  } finally {
    rendre();
  }
};

const whileOffline = avecHorsLigne;

const session = (overrides: Partial<ActiveSession>): ActiveSession => ({
  id: 's',
  deviceType: 'desktop',
  deviceVendor: null,
  deviceModel: null,
  deviceName: null,
  osName: 'macOS',
  osVersion: '15.2',
  browserName: 'Chrome',
  browserVersion: '141',
  isMobile: false,
  appVersion: '2.13.0',
  appBuild: null,
  platform: 'web',
  loginMethod: 'password',
  ipAddress: '203.0.113.7',
  country: 'SN',
  city: 'Dakar',
  location: 'Dakar, SN',
  timezone: 'Africa/Dakar',
  createdAt: '2026-10-01T08:00:00.000Z',
  lastActivityAt: '2026-10-08T11:00:00.000Z',
  isCurrent: false,
  isTrusted: false,
  ...overrides,
});

const GEO = { text: 'IP Geolocation by DB-IP', url: 'https://db-ip.com', approximate: true };

const served = (): ActiveSessions => ({
  sessions: [session({ id: 'autre', deviceName: 'Pixel 7', platform: 'android-shell' }), session({ id: 'ici', isCurrent: true })],
  geolocation: GEO,
});

function harness(overrides: Partial<SecurityScreenDeps> = {}) {
  const calls: string[] = [];
  /* Le serveur simulé RETIENT ce qu'il ferme : la relecture qui suit une fermeture le reflète. */
  const server = { state: served() };
  const deps: SecurityScreenDeps = {
    load: async () => ({ ok: true, data: server.state, status: 200 }),
    revoke: async (id) => {
      calls.push(`revoke:${id}`);
      server.state = { ...server.state, sessions: server.state.sessions.filter((s) => s.id !== id) };
      return { ok: true, data: {}, status: 200 };
    },
    revokeOthers: async () => {
      calls.push('others');
      server.state = { ...server.state, sessions: server.state.sessions.filter((s) => s.isCurrent) };
      return { ok: true, data: 1, status: 200 };
    },
    ...overrides,
  };
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const element = <SettingsSecurityScreen language="fr" deps={deps} queryClient={queryClient} now={() => new Date('2026-10-08T12:00:00.000Z')} />;
  return { element, calls, queryClient };
}

describe('la liste', () => {
  test('la courante en tête, SANS bouton de fermeture ; les autres en ont un, en fin de leur titre', async () => {
    const { element } = harness();
    const host = await mount(element);
    await settle();
    const cards = [...host.querySelectorAll('[data-session]')];
    expect(cards.map((card) => card.getAttribute('data-session'))).toEqual(['ici', 'autre']);
    expect(cards[0]?.querySelector('[data-session-revoke]')).toBeNull();
    const revoke = cards[1]?.querySelector('[data-session-heading] [data-session-revoke]');
    expect(revoke?.textContent).toBe('Déconnecter');
    expect(revoke?.getAttribute('aria-label')).toBe('Déconnecter Pixel 7');
  });

  test('« Cet appareil », puis « Autres appareils », leurs sessions et « Déconnecter les autres », l’attribution en dernier', async () => {
    const { element } = harness();
    const host = await mount(element);
    await settle();
    const order = [...host.querySelectorAll('[data-sessions-subtitle], [data-session], [data-sessions-revoke-others], [data-sessions-attribution]')].map(
      (node) => node.getAttribute('data-sessions-subtitle') ?? node.getAttribute('data-session') ?? (node.hasAttribute('data-sessions-revoke-others') ? 'déconnecter-les-autres' : 'attribution'),
    );
    expect(order).toEqual(['current', 'ici', 'others', 'autre', 'déconnecter-les-autres', 'attribution']);
    expect([...host.querySelectorAll('[data-sessions-subtitle]')].map((node) => node.textContent)).toEqual(['Cet appareil', 'Autres appareils']);
    expect(host.querySelector('[data-session="ici"]')?.textContent).not.toContain('Cet appareil');
  });

  test('chaque session dit tout ce que la passerelle sait, la ville « approximative »', async () => {
    const { element } = harness();
    const host = await mount(element);
    await settle();
    const card = host.querySelector('[data-session="autre"]');
    const keys = () => [...(card?.querySelectorAll('[data-session-field]') ?? [])].map((field) => field.getAttribute('data-session-field'));
    expect(keys()).toEqual(['place', 'opened', 'lastActive']);
    await click([...(card?.querySelectorAll('button') ?? [])].find((button) => button.textContent === 'Plus') ?? null);
    expect([...keys()].sort()).toEqual(['app', 'browser', 'ip', 'lastActive', 'method', 'opened', 'place', 'platform', 'system', 'timezone']);
    expect(card?.querySelector('[data-session-field="place"]')?.textContent).toContain('approximatif');
    expect(card?.querySelector('[data-session-field="ip"] dd')?.getAttribute('dir')).toBe('ltr');
  });

  test('« Plus » tourne son chevron, répond au toucher et fait entrer les champs en fondu', async () => {
    const cues = recordCues();
    const { element } = harness();
    const host = await mount(element);
    await settle();
    const card = host.querySelector('[data-session="autre"]');
    const more = [...(card?.querySelectorAll('button') ?? [])].find((button) => button.textContent === 'Plus') ?? null;
    expect(more?.querySelector('.settings-caret')?.hasAttribute('data-open')).toBe(false);
    await click(more);
    expect(cues).toEqual(['light']);
    expect(more?.querySelector('.settings-caret')?.hasAttribute('data-open')).toBe(true);
    const revealed = card?.querySelector('[data-session-field="ip"]');
    expect(revealed?.hasAttribute('data-more-revealed')).toBe(true);
    expect(revealed?.parentElement?.tagName).toBe('DL');
    expect(entranceAnimationOf(revealed?.querySelector('dt'))).toBe('settings-more-in');
    expect(entranceAnimationOf(revealed?.querySelector('dd'))).toBe('settings-more-in');
    expect(card?.querySelector('[data-session-field="place"]')?.hasAttribute('data-more-revealed')).toBe(false);
    expect(entranceAnimationOf(card?.querySelector('[data-session-field="place"] dt'))).toBeNull();
  });

  test('le (i) du lieu dit d’où il vient, et la fiche reste une liste de termes et de définitions', async () => {
    const { element } = harness();
    const host = await mount(element);
    await settle();
    const place = host.querySelector('[data-session="autre"] [data-session-field="place"]');
    const button = place?.querySelector('button');
    expect(button?.getAttribute('aria-label')).toBe('D’où vient ce lieu ?');
    expect(host.querySelector(`[id="${button?.getAttribute('aria-controls') ?? ''}"]`)?.textContent).toBe('Lieux approximatifs, déduits de l’adresse IP.');
    expect([...(place?.children ?? [])].map((child) => child.tagName)).toEqual(['DT', 'DD']);
  });

  test('l’attribution DB-IP servie est un lien vers db-ip.com', async () => {
    const { element } = harness();
    const host = await mount(element);
    await settle();
    const link = host.querySelector<HTMLAnchorElement>('[data-sessions-attribution] a');
    expect(link?.textContent).toBe('IP Geolocation by DB-IP');
    expect(link?.getAttribute('href')).toBe('https://db-ip.com');
    expect(link?.getAttribute('rel')).toContain('noopener');
  });

  test('cache d’abord : une liste en cache se peint au premier rendu, sans squelette', async () => {
    const { element, queryClient } = harness({ load: () => new Promise<ApiResult<ActiveSessions>>(() => undefined) });
    queryClient.setQueryData(SESSIONS_QUERY_KEY, served());
    const host = await mount(element);
    expect(host.querySelector('[data-sessions-loading]')).toBeNull();
    expect(host.querySelectorAll('[data-session]')).toHaveLength(2);
  });
});

describe('les états dessinés', () => {
  test('cache vide : un squelette annoncé', async () => {
    const { element } = harness({ load: () => new Promise<ApiResult<ActiveSessions>>(() => undefined) });
    const host = await mount(element);
    expect(host.querySelector('[data-sessions-loading]')?.getAttribute('aria-label')).toBe('Chargement des sessions…');
    expect(host.querySelectorAll('[data-sessions-loading] [data-kit-skeleton]')).toHaveLength(2);
    expect(host.querySelector('[data-sessions-loading] .motion-safe\\:animate-pulse')).toBeNull();
  });

  test('le retour du réseau fait sortir le bandeau en fondu, puis le retire', async () => {
    const { element } = harness({ load: async () => ({ ok: false, status: 0, error: 'réseau' }) });
    const host = await whileOfflineMount(element);
    expect(host.querySelector('[data-sessions-offline]')).not.toBeNull();
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    expect(host.querySelector('[data-sessions-offline]')?.closest('[data-layer-motion]')?.hasAttribute('data-leaving')).toBe(true);
    await afterExit();
    expect(host.querySelector('[data-sessions-offline]')).toBeNull();
  });

  test('hors ligne, un échec réseau ne redit pas la coupure : le bandeau la dit, la carte garde « Réessayer »', async () => {
    await whileOffline(async () => {
      const { element } = harness({ load: async () => ({ ok: false, status: 0, error: 'réseau' }) });
      const host = await mount(element);
      await settle();
      const banner = host.querySelector('[data-sessions-offline]')?.textContent ?? '';
      expect(banner).not.toBe('');
      expect(host.textContent?.split(banner).length).toBe(2);
      expect(host.querySelector('[data-sessions-error] button')?.textContent).toBe('Réessayer');
    });
  });

  test('en ligne, un échec réseau garde sa phrase sur la carte', async () => {
    const { element } = harness({ load: async () => ({ ok: false, status: 0, error: 'réseau' }) });
    const host = await mount(element);
    await settle();
    expect(host.querySelector('[data-sessions-error] span')?.textContent).not.toBe('');
  });

  test('erreur : la cause et « Réessayer »', async () => {
    const { element } = harness({ load: async () => ({ ok: false, status: 500, error: 'panne' }) });
    const host = await mount(element);
    await settle();
    const error = host.querySelector('[data-sessions-error]');
    expect(error?.getAttribute('data-sessions-error')).toBe('unavailable');
    expect(error?.textContent).toContain('Réessayer');
  });

  test('vide : dit, jamais une liste blanche', async () => {
    const { element } = harness({ load: async () => ({ ok: true, data: { sessions: [], geolocation: null }, status: 200 }) });
    const host = await mount(element);
    await settle();
    expect(host.querySelector('[data-sessions-empty]')?.textContent).toContain('Aucune session active');
  });

  test('seul appareil : ni « Autres appareils » ni « Déconnecter les autres », et rien de plus à lire', async () => {
    const { element } = harness({ load: async () => ({ ok: true, data: { sessions: [session({ id: 'ici', isCurrent: true })], geolocation: GEO }, status: 200 }) });
    const host = await mount(element);
    await settle();
    expect(host.querySelector('[data-sessions-revoke-others]')).toBeNull();
    expect(host.querySelector('[data-sessions-subtitle="others"]')).toBeNull();
    expect(host.querySelector('[data-sessions-alone]')).toBeNull();
  });
});

describe('réessayer se voit', () => {
  test('le toucher remet le squelette, et un nouveau refus remonte l’erreur', async () => {
    const answers: Array<(result: ApiResult<ActiveSessions>) => void> = [];
    let calls = 0;
    const { element } = harness({
      load: () => {
        calls += 1;
        if (calls === 1) return Promise.resolve({ ok: false, status: 500, error: 'panne' });
        return new Promise<ApiResult<ActiveSessions>>((resolve) => answers.push(resolve));
      },
    });
    const host = await mount(element);
    await settle();
    await click(host.querySelector<HTMLButtonElement>('[data-sessions-error] button'));
    expect(host.querySelector('[data-sessions-loading]')).not.toBeNull();
    expect(host.querySelector('[data-sessions-error]')).toBeNull();
    answers[0]?.({ ok: false, status: 500, error: 'panne' });
    await settle();
    expect(host.querySelector('[data-sessions-error]')).not.toBeNull();
  });
});

describe('fermer', () => {
  test('une session : confirmation, sortie en fondu, appel, annonce, haptique de réussite', async () => {
    const cues = recordCues();
    const { element, calls } = harness();
    const host = await mount(element);
    await settle();
    const revoke = host.querySelector<HTMLButtonElement>('[data-session="autre"] [data-session-revoke]');
    if (revoke !== null) await click(revoke);
    expect(calls).toEqual([]);
    const dialog = document.querySelector('[data-confirm-dialog="revoke-session"]');
    expect(dialog?.textContent).toContain('Pixel 7');
    const confirm = [...(dialog?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find((button) => button.textContent === 'Fermer cette session') ?? null;
    if (confirm !== null) await click(confirm);
    expect(host.querySelector('[data-session="autre"]')?.hasAttribute('data-leaving')).toBe(true);
    await afterExit();
    expect(calls).toEqual(['revoke:autre']);
    expect(host.querySelector('[data-session="autre"]')).toBeNull();
    expect(cues).toContain('success');
    expect(host.querySelector('[data-sessions-announce]')?.textContent).toBe('Session fermée');
    expect(host.querySelector('[data-sessions-announce]')?.getAttribute('data-announce-tone')).toBe('neutral');
    expect(host.querySelector('[data-sessions-announce]')?.parentElement?.className).toContain('relative');
  });

  test('un refus remet la ligne, le dit, et vibre l’avertissement', async () => {
    const cues = recordCues();
    const { element } = harness({ revoke: async () => ({ ok: false, status: 500, error: 'panne' }), load: async () => ({ ok: true, data: served(), status: 200 }) });
    const host = await mount(element);
    await settle();
    const revoke = host.querySelector<HTMLButtonElement>('[data-session="autre"] [data-session-revoke]');
    if (revoke !== null) await click(revoke);
    const confirm = [...document.querySelectorAll<HTMLButtonElement>('[data-confirm-dialog] button')].find((button) => button.textContent === 'Fermer cette session') ?? null;
    if (confirm !== null) await click(confirm);
    await afterExit();
    expect(host.querySelector('[data-session="autre"]')).not.toBeNull();
    expect(host.querySelector('[data-session="autre"]')?.hasAttribute('data-leaving')).toBe(false);
    expect(host.querySelector('[data-sessions-announce]')?.textContent).toBe('La session n’a pas pu être fermée. Réessayez.');
    expect(host.querySelector('[data-sessions-announce]')?.getAttribute('data-announce-tone')).toBe('error');
    expect(cues).toContain('warning');
  });

  test('un refus ne remet QUE la ligne retirée, à sa place, sur la relecture arrivée entre-temps ; elle rentre en fondu', async () => {
    const answers: Array<(result: { ok: false; status: number; error: string }) => void> = [];
    const { element, queryClient } = harness({ revoke: () => new Promise((resolve) => answers.push(resolve)) });
    const host = await mount(element);
    await settle();
    const revoke = host.querySelector<HTMLButtonElement>('[data-session="autre"] [data-session-revoke]');
    if (revoke !== null) await click(revoke);
    const confirm = [...document.querySelectorAll<HTMLButtonElement>('[data-confirm-dialog] button')].find((button) => button.textContent === 'Fermer cette session') ?? null;
    if (confirm !== null) await click(confirm);
    await afterExit();
    await act(async () => {
      queryClient.setQueryData<ActiveSessions>(SESSIONS_QUERY_KEY, (before) =>
        before === undefined ? before : { ...before, sessions: [...before.sessions, session({ id: 'neuf', deviceName: 'iPad' })] },
      );
    });
    await act(async () => answers[0]?.({ ok: false, status: 500, error: 'panne' }));
    await settle();
    expect([...host.querySelectorAll('[data-session]')].map((card) => card.getAttribute('data-session')).sort()).toEqual(['autre', 'ici', 'neuf']);
    const returned = host.querySelector('[data-session="autre"]');
    expect(returned?.hasAttribute('data-layer-motion')).toBe(true);
    expect(returned?.hasAttribute('data-leaving')).toBe(false);
  });

  test('les autres appareils : la courante reste, le nombre fermé est dit', async () => {
    const { element, calls } = harness();
    const host = await mount(element);
    await settle();
    const others = host.querySelector<HTMLButtonElement>('[data-sessions-revoke-others]');
    if (others !== null) await click(others);
    const confirm = [...document.querySelectorAll<HTMLButtonElement>('[data-confirm-dialog] button')].find((button) => button.textContent === 'Déconnecter les autres appareils') ?? null;
    if (confirm !== null) await click(confirm);
    await afterExit();
    expect(calls).toEqual(['others']);
    expect([...host.querySelectorAll('[data-session]')].map((card) => card.getAttribute('data-session'))).toEqual(['ici']);
    expect(host.querySelector('[data-sessions-announce]')?.textContent).toBe('Une session fermée');
  });
});

describe('le chiffrement de bout en bout', () => {
  test('« Mes appareils chiffrés » se pousse depuis la Sécurité, à l’adresse de son volet', async () => {
    const { element } = harness();
    const host = await mount(element);
    await settle();
    const row = host.querySelector<HTMLAnchorElement>('[data-settings-e2ee-devices-row]');
    expect(row?.textContent).toContain('Mes appareils chiffrés');
    expect(row?.getAttribute('href')).toContain('volet=appareils-chiffres');
  });

  test('« Mes appareils chiffrés » enfonce et vibre léger comme toute rangée qui pousse un écran', async () => {
    const cues = recordCues();
    const { element } = harness();
    const host = await mount(element);
    await settle();
    const row = host.querySelector<HTMLAnchorElement>('[data-settings-e2ee-devices-row]');
    expect(pressEffectOf(row)).toBe('scale');
    row?.addEventListener('click', (event) => event.preventDefault(), { once: true });
    await click(row);
    expect(cues).toEqual(['light']);
  });
});

describe('les gestes enfoncent', () => {
  test('les gestes de retrait enfoncent au toucher', async () => {
    const { element } = harness();
    const host = await mount(element);
    await settle();
    for (const selector of ['[data-session-revoke]', '[data-sessions-revoke-others]']) expect(pressEffectOf(host.querySelector(selector))).toBe('scale');
  });

  test('« Réessayer » enfonce et vibre léger', async () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    try {
      const { element } = harness({ load: async () => ({ ok: false, status: 500, error: 'panne' }) });
      const host = await mount(element);
      await settle();
      const retry = host.querySelector<HTMLButtonElement>('[data-sessions-error] button');
      expect(pressEffectOf(retry)).toBe('scale');
      await click(retry);
      expect(cues).toEqual(['light']);
    } finally {
      installHapticsDriver(null);
    }
  });
});
