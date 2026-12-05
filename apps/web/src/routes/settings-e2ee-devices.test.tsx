import { QueryClient } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { E2EE_DEVICES_QUERY_KEY, type E2eeDevice } from '@/lib/api/e2ee-devices';
import type { ApiResult } from '@/lib/api/http';
import { loadSessionsCatalog } from '@/lib/i18n-sessions-catalog';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { LAYER_MOTION_MS } from '@/lib/view/layer-presence';
import { act } from 'react';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { pressEffectOf } from '@/test-support/style-effects';

import { SettingsE2eeDevicesScreen, type E2eeDevicesScreenDeps } from './settings-e2ee-devices';
import { avecHorsLigne, stubOnline } from '../test-support/navigator-online';

/**
 * RÉGLAGES › SÉCURITÉ › MES APPAREILS CHIFFRÉS (#13013, jumelle web de #13009) —
 * la liste servie, le retrait optimiste qui se défait sur un refus, l'état
 * honnête de CE navigateur (ou de la coque), et les états dessinés.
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

const device = (overrides: Partial<E2eeDevice>): E2eeDevice => ({
  deviceId: 1,
  platform: 'ios',
  label: null,
  enrolledAt: '2026-10-20T09:00:00.000Z',
  lastSeenAt: '2026-10-25T08:00:00.000Z',
  current: false,
  registrationId: 4242,
  ...overrides,
});

const served = (): readonly E2eeDevice[] => [
  device({ deviceId: 1, label: 'iPhone de Awa', lastSeenAt: '2026-10-25T08:00:00.000Z' }),
  device({ deviceId: 2, platform: 'macos', label: null, lastSeenAt: '2026-10-24T08:00:00.000Z' }),
];

function harness(overrides: Partial<E2eeDevicesScreenDeps> = {}, host: 'browser' | 'android-shell' = 'browser') {
  const calls: string[] = [];
  const server = { state: served() };
  const deps: E2eeDevicesScreenDeps = {
    load: async () => ({ ok: true, data: server.state, status: 200 }),
    retire: async ({ deviceId, registrationId }) => {
      calls.push(`retire:${deviceId}:${registrationId}`);
      server.state = server.state.filter((row) => row.deviceId !== deviceId);
      return { ok: true, data: { deviceId, retired: true, signedOut: true }, status: 200 };
    },
    ...overrides,
  };
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const element = (
    <SettingsE2eeDevicesScreen language="fr" deps={deps} queryClient={queryClient} host={host} now={() => new Date('2026-10-25T12:00:00.000Z')} />
  );
  return { element, calls, queryClient };
}

const confirmButton = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[data-confirm-dialog] button')].find((button) => button.textContent === label) ?? null;

describe('la liste', () => {
  test('chaque appareil se nomme — son nom déclaré, sinon sa plateforme — avec un retrait étiqueté', async () => {
    const { element } = harness();
    const host = await mount(element);
    await settle();
    const cards = [...host.querySelectorAll('[data-e2ee-device]')];
    expect(cards.map((card) => card.getAttribute('data-e2ee-device'))).toEqual(['1', '2']);
    expect(cards[0]?.textContent).toContain('iPhone de Awa');
    expect(cards[1]?.textContent).toContain('Mac');
    expect(cards[0]?.querySelector('[data-e2ee-device-heading] [data-e2ee-device-retire]')?.getAttribute('aria-label')).toBe('Retirer l’appareil iPhone de Awa');
  });

  test('chaque appareil dit sa plateforme, son numéro, quand le chiffrement a été activé et sa dernière activité', async () => {
    const { element } = harness();
    const host = await mount(element);
    await settle();
    const fields = [...(host.querySelector('[data-e2ee-device="1"]')?.querySelectorAll('[data-e2ee-device-field]') ?? [])].map((field) =>
      field.getAttribute('data-e2ee-device-field'),
    );
    expect(fields).toEqual(['platform', 'enrolled', 'lastSeen']);
    const more = [...(host.querySelector('[data-e2ee-device="1"]')?.querySelectorAll('button') ?? [])].find((button) => button.textContent === 'Plus');
    await click(more ?? null);
    expect(host.querySelector('[data-e2ee-device="1"] [data-e2ee-device-field="number"]')?.textContent).toContain('1');
    expect(host.querySelector('[data-e2ee-device="1"] [data-e2ee-device-field="platform"]')?.textContent).toContain('iPhone ou iPad');
  });

  test('l’appareil de cette session est marqué et ne se retire pas d’ici', async () => {
    const { element } = harness({ load: async () => ({ ok: true, data: [device({ deviceId: 3, current: true })], status: 200 }) });
    const host = await mount(element);
    await settle();
    const card = host.querySelector('[data-e2ee-device="3"]');
    expect(card?.textContent).toContain('Cet appareil');
    expect(card?.querySelector('[data-e2ee-device-retire]')).toBeNull();
  });

  test('cache d’abord : une liste en cache se peint au premier rendu, sans squelette', async () => {
    const { element, queryClient } = harness({ load: () => new Promise<ApiResult<readonly E2eeDevice[]>>(() => undefined) });
    queryClient.setQueryData(E2EE_DEVICES_QUERY_KEY, served());
    const host = await mount(element);
    expect(host.querySelector('[data-e2ee-devices-loading]')).toBeNull();
    expect(host.querySelectorAll('[data-e2ee-device]')).toHaveLength(2);
  });
});

describe('ce navigateur', () => {
  test('dit qu’il ne lit pas les conversations chiffrées de bout en bout, et où les lire', async () => {
    const { element } = harness();
    const host = await mount(element);
    await settle();
    expect(host.querySelector('[data-e2ee-devices-here]')?.textContent).toBe(
      'Ce navigateur ne lit pas les conversations chiffrées de bout en bout — ouvrez-les dans l’application Meeshy installée.',
    );
  });

  test('dans la coque Android, parle de l’application, pas d’un navigateur', async () => {
    const { element } = harness({}, 'android-shell');
    const host = await mount(element);
    await settle();
    const here = host.querySelector('[data-e2ee-devices-here]')?.textContent ?? '';
    expect(here).toContain('Cette application ne lit pas encore');
    expect(here).not.toContain('navigateur');
  });
});

describe('les états dessinés', () => {
  test('cache vide : un squelette annoncé', async () => {
    const { element } = harness({ load: () => new Promise<ApiResult<readonly E2eeDevice[]>>(() => undefined) });
    const host = await mount(element);
    expect(host.querySelector('[data-e2ee-devices-loading]')?.getAttribute('aria-label')).toBe('Chargement des appareils chiffrés…');
    expect(host.querySelectorAll('[data-e2ee-devices-loading] [data-kit-skeleton]')).toHaveLength(2);
  });

  test('le retour du réseau fait sortir le bandeau en fondu, puis le retire', async () => {
    const { element } = harness({ load: async () => ({ ok: false, status: 0, error: 'réseau' }) });
    const host = await whileOfflineMount(element);
    expect(host.querySelector('[data-e2ee-devices-offline]')).not.toBeNull();
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    expect(host.querySelector('[data-e2ee-devices-offline]')?.closest('[data-layer-motion]')?.hasAttribute('data-leaving')).toBe(true);
    await afterExit();
    expect(host.querySelector('[data-e2ee-devices-offline]')).toBeNull();
  });

  test('hors ligne, un échec réseau ne redit pas la coupure : le bandeau la dit, la carte garde « Réessayer »', async () => {
    await whileOffline(async () => {
      const { element } = harness({ load: async () => ({ ok: false, status: 0, error: 'réseau' }) });
      const host = await mount(element);
      await settle();
      const banner = host.querySelector('[data-e2ee-devices-offline]')?.textContent ?? '';
      expect(banner).not.toBe('');
      expect(host.textContent?.split(banner).length).toBe(2);
      expect(host.querySelector('[data-e2ee-devices-error] button')?.textContent).toBe('Réessayer');
    });
  });

  test('en ligne, un échec réseau garde sa phrase sur la carte', async () => {
    const { element } = harness({ load: async () => ({ ok: false, status: 0, error: 'réseau' }) });
    const host = await mount(element);
    await settle();
    expect(host.querySelector('[data-e2ee-devices-error] span')?.textContent).not.toBe('');
  });

  test('erreur : la cause et « Réessayer »', async () => {
    const { element } = harness({ load: async () => ({ ok: false, status: 500, error: 'panne' }) });
    const host = await mount(element);
    await settle();
    const error = host.querySelector('[data-e2ee-devices-error]');
    expect(error?.getAttribute('data-e2ee-devices-error')).toBe('unavailable');
    expect(error?.textContent).toContain('Réessayer');
  });

  test('session expirée : le dit, sans « Réessayer »', async () => {
    const { element } = harness({ load: async () => ({ ok: false, status: 401, error: 'expirée' }) });
    const host = await mount(element);
    await settle();
    const error = host.querySelector('[data-e2ee-devices-error]');
    expect(error?.textContent).toContain('Reconnectez-vous');
    expect(error?.querySelector('button')).toBeNull();
  });

  test('vide : dit comment activer le chiffrement, jamais une liste blanche', async () => {
    const { element } = harness({ load: async () => ({ ok: true, data: [], status: 200 }) });
    const host = await mount(element);
    await settle();
    expect(host.querySelector('[data-e2ee-devices-empty]')?.textContent).toContain('Aucun appareil chiffré');
  });
});

describe('retirer', () => {
  test('confirmation qui nomme l’appareil, sortie en fondu, appel, annonce, haptique de réussite', async () => {
    const cues = recordCues();
    const { element, calls } = harness();
    const host = await mount(element);
    await settle();
    const retire = host.querySelector<HTMLButtonElement>('[data-e2ee-device="1"] [data-e2ee-device-retire]');
    if (retire !== null) await click(retire);
    expect(calls).toEqual([]);
    expect(document.querySelector('[data-confirm-dialog="retire-e2ee-device"]')?.textContent).toContain('iPhone de Awa sera déconnecté');
    const confirm = confirmButton('Retirer cet appareil');
    if (confirm !== null) await click(confirm);
    expect(host.querySelector('[data-e2ee-device="1"]')?.hasAttribute('data-leaving')).toBe(true);
    await afterExit();
    expect(calls).toEqual(['retire:1:4242']);
    expect(host.querySelector('[data-e2ee-device="1"]')).toBeNull();
    expect(host.querySelector('[data-e2ee-devices-announce]')?.textContent).toBe('Appareil retiré');
    expect(host.querySelector('[data-e2ee-devices-announce]')?.getAttribute('data-announce-tone')).toBe('neutral');
    expect(host.querySelector('[data-e2ee-devices-announce]')?.parentElement?.className).toContain('relative');
    expect(cues).toContain('success');
  });

  test('un refus remet la ligne, le dit, et vibre l’avertissement', async () => {
    const cues = recordCues();
    const { element } = harness({ retire: async () => ({ ok: false, status: 500, error: 'panne' }) });
    const host = await mount(element);
    await settle();
    const retire = host.querySelector<HTMLButtonElement>('[data-e2ee-device="2"] [data-e2ee-device-retire]');
    if (retire !== null) await click(retire);
    const confirm = confirmButton('Retirer cet appareil');
    if (confirm !== null) await click(confirm);
    await afterExit();
    expect(host.querySelector('[data-e2ee-device="2"]')).not.toBeNull();
    expect(host.querySelector('[data-e2ee-device="2"]')?.hasAttribute('data-leaving')).toBe(false);
    expect(host.querySelector('[data-e2ee-devices-announce]')?.textContent).toBe('L’appareil n’a pas pu être retiré. Réessayez.');
    expect(host.querySelector('[data-e2ee-devices-announce]')?.getAttribute('data-announce-tone')).toBe('error');
    expect(cues).toContain('warning');
  });

  test('un refus ne remet QUE l’appareil retiré, à sa place, sur la relecture arrivée entre-temps ; il rentre en fondu', async () => {
    const answers: Array<(result: { ok: false; status: number; error: string }) => void> = [];
    const { element, queryClient } = harness({ retire: () => new Promise((resolve) => answers.push(resolve)) });
    const host = await mount(element);
    await settle();
    const retire = host.querySelector<HTMLButtonElement>('[data-e2ee-device="1"] [data-e2ee-device-retire]');
    if (retire !== null) await click(retire);
    const confirm = confirmButton('Retirer cet appareil');
    if (confirm !== null) await click(confirm);
    await afterExit();
    await act(async () => {
      queryClient.setQueryData<readonly E2eeDevice[]>(E2EE_DEVICES_QUERY_KEY, (before) => [...(before ?? []), device({ deviceId: 3, label: 'iPad' })]);
    });
    await act(async () => answers[0]?.({ ok: false, status: 500, error: 'panne' }));
    await settle();
    expect([...host.querySelectorAll('[data-e2ee-device]')].map((card) => card.getAttribute('data-e2ee-device')).sort()).toEqual(['1', '2', '3']);
    const returned = host.querySelector('[data-e2ee-device="1"]');
    expect(returned?.hasAttribute('data-layer-motion')).toBe(true);
    expect(returned?.hasAttribute('data-leaving')).toBe(false);
  });

  test('un appareil déjà retiré ailleurs (404) est un succès', async () => {
    const { element } = harness({ retire: async () => ({ ok: false, status: 404, error: 'introuvable' }) });
    const host = await mount(element);
    await settle();
    const retire = host.querySelector<HTMLButtonElement>('[data-e2ee-device="2"] [data-e2ee-device-retire]');
    if (retire !== null) await click(retire);
    const confirm = confirmButton('Retirer cet appareil');
    if (confirm !== null) await click(confirm);
    await afterExit();
    expect(host.querySelector('[data-e2ee-devices-announce]')?.textContent).toBe('Appareil retiré');
  });
});

describe('une liste confirmée, une génération nommée', () => {
  test('une liste venue du cache ne propose pas encore le retrait : il attend sa relecture dans cet écran', async () => {
    const { element, queryClient } = harness({ load: () => new Promise<ApiResult<readonly E2eeDevice[]>>(() => undefined) });
    queryClient.setQueryData(E2EE_DEVICES_QUERY_KEY, served());
    const host = await mount(element);
    const buttons = [...host.querySelectorAll<HTMLButtonElement>('[data-e2ee-device-retire]')];
    expect(buttons).toHaveLength(2);
    expect(buttons.every((button) => button.disabled)).toBe(true);
  });

  test('une fois relue, la liste propose le retrait', async () => {
    const { element, queryClient } = harness();
    queryClient.setQueryData(E2EE_DEVICES_QUERY_KEY, served());
    const host = await mount(element);
    await settle();
    expect([...host.querySelectorAll<HTMLButtonElement>('[data-e2ee-device-retire]')].every((button) => !button.disabled)).toBe(true);
  });

  test('un appareil sans génération servie ne se retire pas d’ici', async () => {
    const { element } = harness({ load: async () => ({ ok: true, data: [device({ deviceId: 5, registrationId: null })], status: 200 }) });
    const host = await mount(element);
    await settle();
    expect(host.querySelector('[data-e2ee-device="5"] [data-e2ee-device-retire]')).toBeNull();
  });

  test('un appareil qui a changé (409) remet la liste à jour et le dit', async () => {
    const loads = { count: 0 };
    const fresh = [device({ deviceId: 1, label: 'iPhone neuf', registrationId: 777 })];
    const { element } = harness({
      load: async () => {
        loads.count += 1;
        return { ok: true, data: loads.count === 1 ? served() : fresh, status: 200 };
      },
      retire: async () => ({ ok: false, status: 409, error: 'changé', code: 'E2EE_DEVICE_CHANGED' }),
    });
    const host = await mount(element);
    await settle();
    const retire = host.querySelector<HTMLButtonElement>('[data-e2ee-device="1"] [data-e2ee-device-retire]');
    if (retire !== null) await click(retire);
    const confirm = confirmButton('Retirer cet appareil');
    if (confirm !== null) await click(confirm);
    await afterExit();
    await settle();
    expect(loads.count).toBe(2);
    expect(host.querySelector('[data-e2ee-device="1"]')?.textContent).toContain('iPhone neuf');
    expect(host.querySelector('[data-e2ee-devices-announce]')?.textContent).toBe(
      'Cet appareil a changé depuis l’affichage de la liste : elle a été rechargée. Vérifiez-la avant de retirer.',
    );
  });
});

describe('les gestes enfoncent', () => {
  test('les gestes de retrait enfoncent au toucher', async () => {
    const { element } = harness();
    const host = await mount(element);
    await settle();
    for (const selector of ['[data-e2ee-device-retire]']) expect(pressEffectOf(host.querySelector(selector))).toBe('scale');
  });

  test('« Réessayer » enfonce et vibre léger', async () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    try {
      const { element } = harness({ load: async () => ({ ok: false, status: 500, error: 'panne' }) });
      const host = await mount(element);
      await settle();
      const retry = host.querySelector<HTMLButtonElement>('[data-e2ee-devices-error] button');
      expect(pressEffectOf(retry)).toBe('scale');
      await click(retry);
      expect(cues).toEqual(['light']);
    } finally {
      installHapticsDriver(null);
    }
  });
});

describe('réessayer se voit', () => {
  test('le toucher remet le squelette, et un nouveau refus remonte l’erreur', async () => {
    const answers: Array<(result: ApiResult<readonly E2eeDevice[]>) => void> = [];
    let calls = 0;
    const { element } = harness({
      load: () => {
        calls += 1;
        if (calls === 1) return Promise.resolve({ ok: false, status: 500, error: 'panne' });
        return new Promise<ApiResult<readonly E2eeDevice[]>>((resolve) => answers.push(resolve));
      },
    });
    const host = await mount(element);
    await settle();
    await click(host.querySelector<HTMLButtonElement>('[data-e2ee-devices-error] button'));
    expect(host.querySelector('[data-e2ee-devices-loading]')).not.toBeNull();
    expect(host.querySelector('[data-e2ee-devices-error]')).toBeNull();
    answers[0]?.({ ok: false, status: 500, error: 'panne' });
    await settle();
    expect(host.querySelector('[data-e2ee-devices-error]')).not.toBeNull();
  });
});
