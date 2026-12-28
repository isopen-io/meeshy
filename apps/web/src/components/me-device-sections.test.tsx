import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';
import * as meEndpoints from '@meeshy/shared/api/endpoints/me';

import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { createMyDeviceSettingsDeps } from '@/lib/api/my-device-settings';
import { appQueryClient } from '@/lib/api/query-client';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { MeDeviceSections } from './me-device-sections';

/**
 * **OUVRIR L'ÉCRAN MOI** (#26646) — les panneaux arrivent chacun de leur chunk ; leurs réglages, eux, en une réponse.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  appQueryClient.clear();
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  unmountAll();
  appQueryClient.clear();
});

describe('la section « Mon téléphone » et ses accords', () => {
  test('une lecture de réglages à l’ouverture, pas dix', async () => {
    const reads: string[] = [];
    const transport = {
      request: async ({ path }: HttpRequest) => {
        reads.push(path);
        const domains = new URLSearchParams(path.split('?')[1]).get('domains');
        return { ok: true, data: domains === null ? {} : { domains: Object.fromEntries(domains.split(',').map((domain) => [domain, { sharingEnabled: true }])) } };
      },
    } as unknown as HttpTransport;
    const deps = createMyDeviceSettingsDeps({ deps: { source: 'gateway', transport } });
    const host = await mount(<MeDeviceSections language="fr" deps={deps} />);
    for (let tick = 0; tick < 20; tick += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

    expect(host.querySelector('#me-battery, [id^="me-"]')).not.toBeNull();
    expect(reads.filter((path) => path.includes('/me/'))).toHaveLength(1);
  });
});

const ON = { sharingEnabled: true };
const OFF = { sharingEnabled: false };
const AGREED = { currentVersion: 'v1', consentVersion: 'v1', consentedAt: '2026-10-01T00:00:00.000Z' };
const WITHDRAWN = { currentVersion: 'v1', consentVersion: null, consentedAt: null };
const AVAILABLE = { available: true, since: new Date().toISOString(), availableUntil: new Date(Date.now() + 3_600_000).toISOString() };

/** Ce que chaque route sert : tout partagé, puis tout coupé (ce que je viens de faire, ici ou sur un autre appareil). */
const SETTINGS: Readonly<Record<string, { readonly domain: string; readonly on: unknown; readonly off: unknown }>> = {
  [meEndpoints.deviceBatterySettings]: { domain: 'battery', on: ON, off: OFF },
  [meEndpoints.deviceReachabilitySettings]: { domain: 'reachability', on: ON, off: OFF },
  [meEndpoints.deviceCallSettings]: { domain: 'call', on: ON, off: OFF },
  [meEndpoints.deviceTimeZoneSettings]: { domain: 'time-zone', on: ON, off: OFF },
  [meEndpoints.deviceMotionSettings]: { domain: 'motion', on: ON, off: OFF },
  [meEndpoints.deviceSleepSettings]: { domain: 'sleep', on: AGREED, off: WITHDRAWN },
  [meEndpoints.deviceActivitySettings]: { domain: 'activity', on: AGREED, off: WITHDRAWN },
  [meEndpoints.healthUnwellSettings]: { domain: 'unwell', on: AGREED, off: WITHDRAWN },
  [meEndpoints.callAvailability]: { domain: 'call-availability', on: AVAILABLE, off: { available: false } },
  [meEndpoints.wellnessSettings]: { domain: 'wellness', on: { delayHours: 12 }, off: { delayHours: null } },
};
const SWITCHES = ['battery-global', 'phone-reachability-global', 'phone-call-global', 'local-time-global', 'motion-global', 'sleep-global', 'steps-consent', 'unwell-consent'] as const;

const served = (path: string, state: 'on' | 'off'): ApiResult<unknown> => {
  if (!path.includes('?domains=')) return { ok: true, data: SETTINGS[path]?.[state] ?? null };
  const domains = new URLSearchParams(path.split('?')[1]).get('domains')?.split(',') ?? [];
  const blocks = Object.values(SETTINGS).map((one) => [one.domain, one[state]] as const);
  return { ok: true, data: { domains: Object.fromEntries(blocks.filter(([domain]) => domains.includes(domain))) } };
};

const waits = (ms: number) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
const delay = (): HTMLSelectElement | null => document.querySelector('[data-inactivity-delay]');
const availability = (): string | null => {
  if (document.querySelector('[data-call-availability-stop]') !== null) return 'true';
  return document.querySelector('[data-call-availability-pose]') === null ? null : 'false';
};
const shown = (): Readonly<Record<string, string | null>> => ({
  ...Object.fromEntries(SWITCHES.map((marker) => [marker, document.querySelector(`[data-${marker}]`)?.getAttribute('aria-checked') ?? null])),
  'call-availability': availability(),
  inactivity: delay()?.value ?? null,
});
const everyRow = (checked: string, hours: string) => ({ ...Object.fromEntries(SWITCHES.map((marker) => [marker, checked])), 'call-availability': checked, inactivity: hours });
const ALL_ON = everyRow('true', '12');
const ALL_OFF = everyRow('false', 'off');

/** L'écran Moi, une relecture partie que la passerelle ne rend qu'après mes gestes : je coupe tout pendant qu'elle vole. */
async function cutWhileRereading({ write, reread }: { readonly write: (path: string) => ApiResult<unknown>; readonly reread: 'on' | 'off' }): Promise<void> {
  let release = (): void => undefined;
  const late = new Promise<void>((resolve) => {
    release = resolve;
  });
  let slow = false;
  let reads = 0;
  const transport = {
    request: async ({ path, method }: HttpRequest) => {
      if (method !== 'GET') return write(path);
      reads += 1;
      if (!slow) return served(path, 'on');
      const answer = served(path, reread);
      await late;
      return answer;
    },
  } as unknown as HttpTransport;
  await mount(<MeDeviceSections language="fr" deps={createMyDeviceSettingsDeps({ deps: { source: 'gateway', transport } })} />);
  for (let tick = 0; tick < 60 && (shown()['call-availability'] !== 'true' || Object.values(shown()).includes(null)); tick += 1) await waits(50);
  expect(shown()).toEqual(ALL_ON);

  slow = true;
  const before = reads;
  void appQueryClient.invalidateQueries({ type: 'active' });
  for (let tick = 0; tick < 60 && reads === before; tick += 1) await waits(20);
  for (const marker of SWITCHES) await act(async () => document.querySelector<HTMLButtonElement>(`[data-${marker}]`)?.click());
  await act(async () => document.querySelector<HTMLButtonElement>('[data-call-availability-stop]')?.click());
  await act(async () => {
    const select = delay();
    if (select === null) return;
    select.value = 'off';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  release();
  for (let tick = 0; tick < 10; tick += 1) await waits(20);
}

describe('ce que je coupe pendant une relecture encore en vol (#26646)', () => {
  test('reste coupé : la réponse partie avant mon geste ne le rallume pas', async () => {
    await cutWhileRereading({ write: (path) => served(path, 'off'), reread: 'on' });
    expect(shown()).toEqual(ALL_OFF);
  });

  test('refusé, dit ce que la passerelle tient : déjà coupé depuis un autre appareil', async () => {
    await cutWhileRereading({ write: () => ({ ok: false, status: 500, error: 'Erreur interne' }), reread: 'off' });
    expect(shown()).toEqual(ALL_OFF);
  });
});
