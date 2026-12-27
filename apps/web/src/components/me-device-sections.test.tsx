import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import type { HttpRequest, HttpTransport } from '@/lib/api/http';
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

afterEach(() => unmountAll());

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
