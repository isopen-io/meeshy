import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act } from 'react';

import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { loadLocalTimeCatalog } from '@/lib/i18n-local-time-catalog';
import { receiveLocalTimeZone } from '@/lib/local-time/local-time-live';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ConversationLocalTimeSection, MeLocalTimeRow, ProfileLocalTimeRow } from './local-time-panel';

/**
 * L'HEURE LOCALE D'UN AMI DANS LA FICHE, LE PROFIL ET « MOI » (#18739, TEL-03) — « Heure locale · 3:10 (UTC+9) »
 * n'existe que quand le fuseau est servi ET que son décalage diffère du mien ; « Partager mon heure locale avec mes
 * Amis » se coupe pour tous sur « Moi », bascule au geste et revient si le serveur refuse.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadLocalTimeCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const AWA = 'b'.repeat(24);
const AWA_PERSON = { id: AWA, username: 'awa', displayName: 'Awa' } as const;
const LRI = '⁦';
const PDI = '⁩';

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
const tokyoClock = (): string => new Intl.DateTimeFormat('fr', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Tokyo' }).format(Date.now());

function gateway(reply: (request: HttpRequest) => ApiResult<unknown>) {
  const calls: HttpRequest[] = [];
  const transport = {
    request: async <T,>(request: HttpRequest): Promise<ApiResult<T>> => {
      calls.push(request);
      return reply(request) as ApiResult<T>;
    },
  } as unknown as HttpTransport;
  return { deps: { source: 'gateway' as const, transport }, calls };
}

const tokyo = (): QueryClient => {
  const client = new QueryClient();
  receiveLocalTimeZone(client, { userId: AWA, timeZone: 'Asia/Tokyo' });
  return client;
};

describe('la fiche d’un direct', () => {
  test('« Heure locale » et « 3:10 (UTC+9) » quand l’heure diffère', async () => {
    const host = await mount(<ConversationLocalTimeSection userId={AWA} language="fr" client={tokyo()} mine="Europe/Paris" />);
    await settle();
    const row = host.querySelector('[data-conversation-local-time]');
    expect(row?.querySelector('[data-local-time-label]')?.textContent).toBe('Heure locale');
    expect(row?.querySelector('[data-local-time-value]')?.textContent).toBe(`${tokyoClock()} (${LRI}UTC+9${PDI})`);
    expect(row?.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe(`Heure locale · ${tokyoClock()} (${LRI}UTC+9${PDI})`);
  });

  test('la même heure, ou aucun fuseau servi : rien', async () => {
    const same = await mount(<ConversationLocalTimeSection userId={AWA} language="fr" client={tokyo()} mine="Asia/Seoul" />);
    const none = await mount(<ConversationLocalTimeSection userId={AWA} language="fr" client={new QueryClient()} mine="Europe/Paris" />);
    await settle();
    expect(same.innerHTML).toBe('');
    expect(none.innerHTML).toBe('');
  });
});

describe('le profil', () => {
  test('la même ligne, sur le profil de l’Ami', async () => {
    const host = await mount(<ProfileLocalTimeRow language="fr" person={AWA_PERSON} client={tokyo()} mine="Europe/Paris" />);
    await settle();
    expect(host.querySelector('[data-profile-local-time] [data-local-time-value]')?.textContent).toBe(`${tokyoClock()} (${LRI}UTC+9${PDI})`);
  });

  test('la même heure : rien', async () => {
    const host = await mount(<ProfileLocalTimeRow language="fr" person={AWA_PERSON} client={tokyo()} mine="Asia/Tokyo" />);
    await settle();
    expect(host.innerHTML).toBe('');
  });
});

describe('mon profil', () => {
  test('« Partager mon heure locale avec mes Amis » : actif par défaut, et le couper part au serveur', async () => {
    const { deps, calls } = gateway((request) => (request.method === 'PUT' ? { ok: true, data: request.body } : { ok: true, data: {} }));
    const host = await mount(<MeLocalTimeRow language="fr" deps={deps} client={new QueryClient()} />);
    await settle();
    const toggle = host.querySelector<HTMLButtonElement>('[data-local-time-global]');
    expect(toggle?.getAttribute('aria-checked')).toBe('true');
    expect(host.textContent).toContain('Partager mon heure locale avec mes Amis');
    await act(async () => toggle?.click());
    expect(host.querySelector('[data-local-time-global]')?.getAttribute('aria-checked')).toBe('false');
    await settle();
    expect(calls.find((call) => call.method === 'PUT')).toMatchObject({ path: '/api/v1/me/device/time-zone/settings', body: { sharingEnabled: false } });
    expect(host.querySelector('[data-local-time-global]')?.getAttribute('aria-checked')).toBe('false');
  });

  test('un refus du serveur ramène l’interrupteur, et le dit', async () => {
    const { deps } = gateway((request) => (request.method === 'PUT' ? { ok: false, status: 500, error: 'x' } : { ok: true, data: { sharingEnabled: true } }));
    const host = await mount(<MeLocalTimeRow language="fr" deps={deps} client={new QueryClient()} />);
    await settle();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-local-time-global]')?.click());
    await settle();
    expect(host.querySelector('[data-local-time-global]')?.getAttribute('aria-checked')).toBe('true');
    expect(host.textContent).toContain('Le réglage n’a pas pu être enregistré.');
  });

  test('hors ligne, il dit que le réglage n’est pas parti', async () => {
    const { deps } = gateway((request) => (request.method === 'PUT' ? { ok: false, status: 0, error: 'x' } : { ok: true, data: { sharingEnabled: false } }));
    const host = await mount(<MeLocalTimeRow language="fr" deps={deps} client={new QueryClient()} />);
    await settle();
    expect(host.querySelector('[data-local-time-global]')?.getAttribute('aria-checked')).toBe('false');
    await act(async () => host.querySelector<HTMLButtonElement>('[data-local-time-global]')?.click());
    await settle();
    expect(host.querySelector('[data-local-time-global]')?.getAttribute('aria-checked')).toBe('false');
    expect(host.textContent).toContain('Hors ligne : le réglage n’a pas été enregistré.');
  });
});
