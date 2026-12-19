import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act } from 'react';

import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { loadSleepCatalog } from '@/lib/i18n-sleep-catalog';
import { receiveSleepState } from '@/lib/sleep/sleep-live';
import { sleepClockText } from '@/lib/sleep/sleep-view';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ConversationSleepSection, MeSleepSection, ProfileSleepRow } from './sleep-panel';

/**
 * LE SOMMEIL DANS LA FICHE, LE PROFIL ET « MOI » (#18740) — « Dort depuis … » n'existe que pendant un état servi ;
 * « Partager mon sommeil » vit chez un Proche, un Sang ou entre deux comptes de l'équipe, jamais pré-coché, et reste
 * désactivé tant que l'accord global n'est pas donné ; l'accord global se donne sur « Moi » avec la version LUE, et la
 * correction à la main part en `source: 'manual'`. Chaque réglage bascule au geste et revient si le serveur refuse.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadSleepCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const AWA = 'b'.repeat(24);
const AWA_PERSON = { id: AWA, username: 'awa', displayName: 'Awa' } as const;
const VERSION = '2026-11-30';
const GIVEN = { consentedAt: '2026-11-30T08:00:00.000Z', consentVersion: VERSION, currentVersion: VERSION };
const NOT_GIVEN = { consentedAt: null, consentVersion: null, currentVersion: VERSION };

type Route = (request: HttpRequest) => ApiResult<unknown> | undefined;

function gateway({
  level,
  accessLevel = level,
  shared = false,
  consent = GIVEN,
  extra,
}: {
  readonly level: string;
  readonly accessLevel?: string;
  readonly shared?: boolean;
  readonly consent?: Record<string, unknown>;
  readonly extra?: Route;
}) {
  const calls: HttpRequest[] = [];
  const transport = {
    request: async <T,>(request: HttpRequest): Promise<ApiResult<T>> => {
      calls.push(request);
      const custom = extra?.(request);
      if (custom !== undefined) return custom as ApiResult<T>;
      if (request.path.endsWith('/sleep/settings') && request.path.includes('/relations/')) return { ok: true, data: { userId: AWA, shared } } as ApiResult<T>;
      if (request.path.endsWith('/device/sleep/settings')) return { ok: true, data: consent } as ApiResult<T>;
      if (request.method === 'GET' && /\/relations$/.test(request.path)) return { ok: true, data: [{ userId: AWA, effectiveLevel: level, grantedByMe: level }] } as ApiResult<T>;
      if (request.method === 'GET' && request.path.endsWith(`/relations/${AWA}`)) return { ok: true, data: { userId: AWA, effectiveLevel: level, accessLevel } } as ApiResult<T>;
      return { ok: false, status: 500, error: 'inattendu' };
    },
  } as unknown as HttpTransport;
  return { deps: { source: 'gateway' as const, transport }, calls };
}

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 5)));

const until = async (ready: () => boolean, timeoutMs = 2_000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!ready() && Date.now() < deadline) await settle();
};

const click = async (host: HTMLElement, selector: string): Promise<void> => {
  await act(async () => host.querySelector<HTMLButtonElement>(selector)?.click());
  await settle();
};

describe('la fiche d’un direct', () => {
  test('un Proche qui dort : « Dort depuis … », et l’interrupteur NON coché', async () => {
    const client = new QueryClient();
    const since = new Date(Date.now() - 3_600_000).toISOString();
    receiveSleepState(client, { userId: AWA, state: 'asleep', since, source: 'inferred', expiresAt: new Date(Date.now() + 3_600_000).toISOString() }, Date.now());
    const { deps } = gateway({ level: 'CLOSE' });
    const host = await mount(<ConversationSleepSection userId={AWA} name="Awa" language="fr" deps={deps} client={client} />);
    await until(() => host.querySelector('[data-sleep-share]') !== null);
    const detail = host.querySelector('[data-sleep-detail]');
    expect(detail?.textContent).toBe(`Dort depuis ${sleepClockText('fr', since)}`);
    expect(detail?.getAttribute('aria-label')).toBe(detail?.textContent ?? '');
    expect(host.querySelector('[data-sleep-share]')?.getAttribute('aria-checked')).toBe('false');
  });

  test('deux comptes de l’équipe : l’interrupteur est offert, au niveau d’accès servi', async () => {
    const { deps } = gateway({ level: 'FRIEND', accessLevel: 'BLOOD' });
    const host = await mount(<ConversationSleepSection userId={AWA} name="Awa" language="fr" deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-sleep-share]') !== null);
    expect(host.querySelector('[data-sleep-share]')).not.toBeNull();
  });

  test('sous Proche, sans état : rien', async () => {
    const { deps } = gateway({ level: 'FRIEND' });
    const host = await mount(<ConversationSleepSection userId={AWA} name="Awa" language="fr" deps={deps} client={new QueryClient()} />);
    await settle();
    await settle();
    expect(host.innerHTML).toBe('');
  });

  test('un état expiré ne se dit pas', async () => {
    const client = new QueryClient();
    receiveSleepState(client, { userId: AWA, state: 'awake', since: new Date(Date.now() - 60_000).toISOString(), source: 'manual', expiresAt: new Date(Date.now() + 40).toISOString() }, Date.now());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 80)));
    const { deps } = gateway({ level: 'FRIEND' });
    const host = await mount(<ConversationSleepSection userId={AWA} name="Awa" language="fr" deps={deps} client={client} />);
    await settle();
    expect(host.innerHTML).toBe('');
  });
});

describe('le profil d’un Proche', () => {
  test('ouvrir « Partager mon sommeil » bascule au geste et part en `{ shared: true }`', async () => {
    const { deps, calls } = gateway({ level: 'CLOSE', extra: (request) => (request.method === 'PUT' ? { ok: true, data: { userId: AWA, shared: true } } : undefined) });
    const host = await mount(<ProfileSleepRow language="fr" person={AWA_PERSON} deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-sleep-share]:not([disabled])') !== null);
    await click(host, '[data-sleep-share]');
    expect(calls.find((call) => call.method === 'PUT')?.body).toEqual({ shared: true });
    expect(host.querySelector('[data-sleep-share]')?.getAttribute('aria-checked')).toBe('true');
  });

  test('sans accord global, l’interrupteur est désactivé et une phrase le dit', async () => {
    const { deps, calls } = gateway({ level: 'BLOOD', consent: NOT_GIVEN });
    const host = await mount(<ProfileSleepRow language="fr" person={AWA_PERSON} deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-sleep-needs-consent]') !== null);
    const toggle = host.querySelector<HTMLButtonElement>('[data-sleep-share]');
    expect(toggle?.disabled).toBe(true);
    expect(host.querySelector('[data-sleep-needs-consent]')?.textContent).toBe('Donnez d’abord votre accord dans votre profil, sous « Partager mon sommeil ».');
    await click(host, '[data-sleep-share]');
    expect(calls.some((call) => call.method === 'PUT')).toBe(false);
  });

  test('un refus du serveur ramène l’interrupteur, et le dit', async () => {
    const { deps } = gateway({ level: 'CLOSE', extra: (request) => (request.method === 'PUT' ? { ok: false, status: 0, error: 'hors ligne' } : undefined) });
    const host = await mount(<ProfileSleepRow language="fr" person={AWA_PERSON} deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-sleep-share]:not([disabled])') !== null);
    await click(host, '[data-sleep-share]');
    expect(host.querySelector('[data-sleep-share]')?.getAttribute('aria-checked')).toBe('false');
    expect(host.textContent).toContain('Hors ligne : le réglage n’a pas été enregistré.');
  });
});

describe('mon profil, « Partager mon sommeil »', () => {
  test('le texte dit quoi, à qui, et comment le retirer ; l’interrupteur n’est jamais pré-coché ; aucune correction sans accord', async () => {
    const { deps } = gateway({ level: 'NONE', consent: NOT_GIVEN });
    const host = await mount(<MeSleepSection language="fr" deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-sleep-global]') !== null);
    expect(host.querySelector('[data-sleep-global]')?.getAttribute('aria-checked')).toBe('false');
    expect(host.textContent).toContain('Ce qui est partagé : si vous dormez ou êtes réveillé·e, et depuis quand, déduit de la charge de nuit de votre téléphone.');
    expect(host.textContent).toContain('À qui : seulement les Proches et les Sangs à qui vous l’ouvrez, un par un.');
    expect(host.textContent).toContain('Pour le retirer, coupez ici : c’est immédiat.');
    expect(host.querySelector('[data-sleep-manual]')).toBeNull();
  });

  test('donner l’accord envoie la version LUE au GET, et bascule au geste', async () => {
    const consent = { consentedAt: null, consentVersion: null, currentVersion: '2026-12-24' };
    const { deps, calls } = gateway({
      level: 'NONE',
      consent,
      extra: (request) => (request.method === 'PUT' ? { ok: true, data: { consentedAt: '2026-12-24T08:00:00.000Z', consentVersion: '2026-12-24', currentVersion: '2026-12-24' } } : undefined),
    });
    const host = await mount(<MeSleepSection language="fr" deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-sleep-global]') !== null);
    await click(host, '[data-sleep-global]');
    expect(calls.find((call) => call.method === 'PUT')?.body).toEqual({ consented: true, version: '2026-12-24' });
    expect(host.querySelector('[data-sleep-global]')?.getAttribute('aria-checked')).toBe('true');
  });

  test('un accord donné sur un texte périmé ne vaut pas : l’interrupteur est décoché', async () => {
    const { deps } = gateway({ level: 'NONE', consent: { consentedAt: '2026-11-01T08:00:00.000Z', consentVersion: '2026-11-01', currentVersion: VERSION } });
    const host = await mount(<MeSleepSection language="fr" deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-sleep-global]') !== null);
    expect(host.querySelector('[data-sleep-global]')?.getAttribute('aria-checked')).toBe('false');
  });

  test('sous 15 ans : l’interrupteur revient, et un message le dit — jamais un plantage', async () => {
    const { deps } = gateway({ level: 'NONE', consent: NOT_GIVEN, extra: (request) => (request.method === 'PUT' ? { ok: false, status: 403, error: 'x', code: 'SLEEP_CONSENT_MINOR' } : undefined) });
    const host = await mount(<MeSleepSection language="fr" deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-sleep-global]') !== null);
    await click(host, '[data-sleep-global]');
    expect(host.querySelector('[data-sleep-global]')?.getAttribute('aria-checked')).toBe('false');
    expect(host.querySelector('[data-sleep-settings-problem]')?.textContent).toBe('Ce partage est réservé aux 15 ans et plus.');
  });

  test('retirer l’accord part en `{ consented: false }`', async () => {
    const { deps, calls } = gateway({ level: 'NONE', extra: (request) => (request.method === 'PUT' ? { ok: true, data: NOT_GIVEN } : undefined) });
    const host = await mount(<MeSleepSection language="fr" deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-sleep-global]') !== null);
    await click(host, '[data-sleep-global]');
    expect(calls.find((call) => call.method === 'PUT')?.body).toEqual({ consented: false });
    expect(host.querySelector('[data-sleep-global]')?.getAttribute('aria-checked')).toBe('false');
  });

  test('« Je suis réveillé·e » part en correction à la main, et le dit', async () => {
    const { deps, calls } = gateway({ level: 'NONE', extra: (request) => (request.method === 'POST' ? { ok: true, data: { recorded: true } } : undefined) });
    const host = await mount(<MeSleepSection language="fr" deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-sleep-manual="awake"]') !== null);
    const before = Date.now();
    await click(host, '[data-sleep-manual="awake"]');
    const sent = calls.find((call) => call.method === 'POST');
    expect(sent?.path).toBe('/api/v1/me/device/sleep');
    expect(sent?.body).toMatchObject({ state: 'awake', source: 'manual' });
    expect(Date.parse((sent?.body as { since: string }).since)).toBeGreaterThanOrEqual(before - 1_000);
    expect(host.querySelector('[data-sleep-manual-status]')?.textContent).toBe('C’est noté.');
  });

  test('une correction refusée le dit', async () => {
    const { deps } = gateway({ level: 'NONE', extra: (request) => (request.method === 'POST' ? { ok: false, status: 503, error: 'x', code: 'SLEEP_BUSY' } : undefined) });
    const host = await mount(<MeSleepSection language="fr" deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-sleep-manual="asleep"]') !== null);
    await click(host, '[data-sleep-manual="asleep"]');
    expect(host.querySelector('[data-sleep-settings-problem]')?.textContent).toBe('Réessayez dans un instant.');
  });
});
