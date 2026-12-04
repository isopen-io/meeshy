import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act } from 'react';

import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { CALL_AVAILABILITY_MINE_QUERY_KEY, receiveCallAvailabilityState } from '@/lib/call-availability/call-availability-live';
import { untilClockText } from '@/lib/call-availability/call-availability-view';
import { loadCallAvailabilityCatalog } from '@/lib/i18n-call-availability-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ConversationCallAvailabilitySection, MeCallAvailabilitySection, ProfileCallAvailabilityRow } from './call-availability-panel';

/**
 * « DISPO POUR UN APPEL » DANS « MOI », LA FICHE ET LE PROFIL (#18743) — deux choix d'un tap (« 1 heure », « Ce soir »),
 * sans accord à donner : le geste vaut accord. Une fois posé, « Dispo jusqu'à 18:30 » et « Plus dispo ». Chaque geste est
 * optimiste, revient en arrière sur un refus et le dit. Chez un Ami (et au-dessus), « Dispo pour un appel jusqu'à … »
 * quand l'état est servi, et « Lui montrer quand je suis dispo pour un appel », coché par défaut.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadCallAvailabilityCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const AWA = 'b'.repeat(24);
const AWA_PERSON = { id: AWA, username: 'awa', displayName: 'Awa' } as const;
const NOT_POSED = { available: false, since: null, availableUntil: null };

type Route = (request: HttpRequest) => ApiResult<unknown> | undefined;

function gateway({ level = 'FRIEND', shared = true, mine = NOT_POSED, extra }: { readonly level?: string; readonly shared?: boolean; readonly mine?: Record<string, unknown>; readonly extra?: Route } = {}) {
  const calls: HttpRequest[] = [];
  const transport = {
    request: async <T,>(request: HttpRequest): Promise<ApiResult<T>> => {
      calls.push(request);
      const custom = extra?.(request);
      if (custom !== undefined) return custom as ApiResult<T>;
      if (request.path.endsWith('/call-availability/settings')) return { ok: true, data: { userId: AWA, shared } } as ApiResult<T>;
      if (request.method === 'GET' && request.path.endsWith('/me/call-availability')) return { ok: true, data: mine } as ApiResult<T>;
      if (request.method === 'GET' && /\/relations$/.test(request.path)) return { ok: true, data: [{ userId: AWA, effectiveLevel: level, grantedByMe: level }] } as ApiResult<T>;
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

const inOneHour = () => new Date(Date.now() + 3_600_000).toISOString();

/** Un fuseau fixe où il est, maintenant, `hour` heures locales (Etc/GMT inverse le signe). */
const zoneAtLocalHour = (hour: number): string => {
  const offset = ((((hour - new Date().getUTCHours()) % 24) + 36) % 24) - 12;
  return offset === 0 ? 'Etc/GMT' : `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`;
};
const EVENING_ZONE = zoneAtLocalHour(19);

describe('« Moi » : poser', () => {
  test('deux choix d’un tap, nommés en entier, et la phrase qui dit qui le voit', async () => {
    const { deps } = gateway();
    const host = await mount(<MeCallAvailabilitySection language="fr" deps={deps} client={new QueryClient()} timeZone={EVENING_ZONE} />);
    await until(() => host.querySelector('[data-call-availability-pose="hour"]') !== null);
    expect(host.querySelector('[data-call-availability-pose="hour"]')?.textContent).toBe('1 heure');
    expect(host.querySelector('[data-call-availability-pose="hour"]')?.getAttribute('aria-label')).toBe('Dispo pour un appel pendant 1 heure');
    expect(host.querySelector('[data-call-availability-pose="evening"]')?.textContent).toBe('Ce soir');
    expect(host.querySelector('[data-call-availability-explain]')?.textContent).toBe('Vos Amis le voient, et chacun peut être exclu depuis sa fiche. Ça s’éteint tout seul.');
    expect(host.querySelector('[data-call-availability-stop]')).toBeNull();
  });

  test('« 1 heure » : PUT avec la durée et le fuseau, « Dispo jusqu’à … » tout de suite, puis l’heure servie', async () => {
    const served = inOneHour();
    let answer: (result: ApiResult<unknown>) => void = () => undefined;
    const { deps, calls } = gateway();
    const pending = new Promise<ApiResult<unknown>>((resolve) => (answer = resolve));
    const transport = deps.transport as unknown as { request: (request: HttpRequest) => Promise<ApiResult<unknown>> };
    const base = transport.request;
    transport.request = async (request) => (request.method === 'PUT' ? (calls.push(request), pending) : base(request));
    const host = await mount(<MeCallAvailabilitySection language="fr" deps={deps} client={new QueryClient()} timeZone={EVENING_ZONE} />);
    await until(() => host.querySelector('[data-call-availability-pose="hour"]') !== null);
    await click(host, '[data-call-availability-pose="hour"]');
    expect(host.querySelector('[data-call-availability-mine]')?.textContent?.startsWith('Dispo jusqu’à ')).toBe(true);
    expect(host.querySelector('[data-call-availability-stop]')?.textContent).toBe('Plus dispo');
    const put = calls.find((call) => call.method === 'PUT');
    expect(put?.path).toBe('/api/v1/me/call-availability');
    expect((put?.body as { until: string }).until).toBe('hour');
    expect(typeof (put?.body as { timezone: string }).timezone).toBe('string');
    await act(async () => answer({ ok: true, data: { recorded: true, since: new Date().toISOString(), availableUntil: served, servedCount: 2 } }));
    await settle();
    expect(host.querySelector('[data-call-availability-mine]')?.textContent).toBe(`Dispo jusqu’à ${untilClockText('fr', served)}`);
  });

  test('un refus ramène les deux choix, et le dit', async () => {
    const { deps } = gateway({ extra: (request) => (request.method === 'PUT' ? { ok: false, status: 0, error: 'hors ligne' } : undefined) });
    const host = await mount(<MeCallAvailabilitySection language="fr" deps={deps} client={new QueryClient()} timeZone={EVENING_ZONE} />);
    await until(() => host.querySelector('[data-call-availability-pose="evening"]') !== null);
    await click(host, '[data-call-availability-pose="evening"]');
    await until(() => host.querySelector('[data-call-availability-problem]')?.textContent !== '');
    expect(host.querySelector('[data-call-availability-problem]')?.textContent).toBe('Hors ligne : rien n’a été enregistré.');
    expect(host.querySelector('[data-call-availability-pose="evening"]')).not.toBeNull();
    expect(host.querySelector('[data-call-availability-mine]')).toBeNull();
  });
});

describe('« Moi » : « Ce soir » seulement s’il finit à minuit (#21597)', () => {
  test('la nuit, seul « 1 heure » est proposé', async () => {
    const { deps } = gateway();
    const host = await mount(<MeCallAvailabilitySection language="fr" deps={deps} client={new QueryClient()} timeZone={zoneAtLocalHour(2)} />);
    await until(() => host.querySelector('[data-call-availability-pose="hour"]') !== null);
    expect(host.querySelector('[data-call-availability-pose="evening"]')).toBeNull();
  });

  test('le matin aussi : « Ce soir » finirait avant minuit', async () => {
    const { deps } = gateway();
    const host = await mount(<MeCallAvailabilitySection language="fr" deps={deps} client={new QueryClient()} timeZone={zoneAtLocalHour(8)} />);
    await until(() => host.querySelector('[data-call-availability-pose="hour"]') !== null);
    expect(host.querySelector('[data-call-availability-pose="evening"]')).toBeNull();
  });
});

describe('« Moi » : relire et éteindre', () => {
  test('mon statut posé ailleurs se relit, et « Plus dispo » l’éteint par DELETE', async () => {
    const until1 = inOneHour();
    const { deps, calls } = gateway({
      mine: { available: true, since: new Date().toISOString(), availableUntil: until1 },
      extra: (request) => (request.method === 'DELETE' ? { ok: true, data: { cleared: true } } : undefined),
    });
    const client = new QueryClient();
    const host = await mount(<MeCallAvailabilitySection language="fr" deps={deps} client={client} />);
    await until(() => host.querySelector('[data-call-availability-mine]') !== null);
    expect(host.querySelector('[data-call-availability-mine]')?.textContent).toBe(`Dispo jusqu’à ${untilClockText('fr', until1)}`);
    await click(host, '[data-call-availability-stop]');
    expect(calls.some((call) => call.method === 'DELETE' && call.path === '/api/v1/me/call-availability')).toBe(true);
    expect(host.querySelector('[data-call-availability-pose="hour"]')).not.toBeNull();
    expect(host.querySelector('[data-call-availability-status]')?.textContent).toBe('Vous n’êtes plus dispo pour un appel.');
    expect(client.getQueryData(CALL_AVAILABILITY_MINE_QUERY_KEY)).toBeNull();
  });

  test('cache d’abord : un statut tenu s’affiche avant toute réponse', async () => {
    const client = new QueryClient();
    const until1 = inOneHour();
    client.setQueryData(CALL_AVAILABILITY_MINE_QUERY_KEY, { since: new Date().toISOString(), until: until1 });
    const never = { request: () => new Promise<never>(() => undefined) } as unknown as HttpTransport;
    const host = await mount(<MeCallAvailabilitySection language="fr" deps={{ source: 'gateway', transport: never }} client={client} />);
    await until(() => host.querySelector('[data-call-availability-mine]') !== null);
    expect(host.querySelector('[data-call-availability-mine]')?.textContent).toBe(`Dispo jusqu’à ${untilClockText('fr', until1)}`);
  });

  test('un refus de l’extinction ramène le statut, et le dit', async () => {
    const { deps } = gateway({
      mine: { available: true, since: new Date().toISOString(), availableUntil: inOneHour() },
      extra: (request) => (request.method === 'DELETE' ? { ok: false, status: 500, error: 'x' } : undefined),
    });
    const host = await mount(<MeCallAvailabilitySection language="fr" deps={deps} client={new QueryClient()} timeZone={EVENING_ZONE} />);
    await until(() => host.querySelector('[data-call-availability-stop]') !== null);
    await click(host, '[data-call-availability-stop]');
    await until(() => host.querySelector('[data-call-availability-problem]')?.textContent !== '');
    expect(host.querySelector('[data-call-availability-problem]')?.textContent).toBe('Ça n’a pas pu être enregistré.');
    expect(host.querySelector('[data-call-availability-stop]')).not.toBeNull();
  });
});

describe('chez un Ami', () => {
  test('la fiche : « Dispo pour un appel jusqu’à … », et l’interrupteur coché par défaut', async () => {
    const client = new QueryClient();
    const until1 = inOneHour();
    receiveCallAvailabilityState(client, { userId: AWA, since: new Date().toISOString(), until: until1 }, Date.now());
    const { deps } = gateway();
    const host = await mount(<ConversationCallAvailabilitySection userId={AWA} name="Awa" language="fr" deps={deps} client={client} />);
    await until(() => host.querySelector('[data-call-availability-share]') !== null);
    const detail = host.querySelector('[data-call-availability-detail]');
    expect(detail?.textContent).toBe(`Dispo pour un appel jusqu’à ${untilClockText('fr', until1)}`);
    expect(detail?.getAttribute('aria-label')).toBe(detail?.textContent ?? '');
    expect(host.querySelector('[data-call-availability-share]')?.getAttribute('aria-checked')).toBe('true');
    expect(host.textContent).toContain('Lui montrer quand je suis dispo pour un appel');
  });

  test('sous Ami, sans état : rien', async () => {
    const { deps, calls } = gateway({ level: 'ACQUAINTANCE' });
    const host = await mount(<ConversationCallAvailabilitySection userId={AWA} name="Awa" language="fr" deps={deps} client={new QueryClient()} />);
    await settle();
    await settle();
    expect(host.innerHTML).toBe('');
    expect(calls.some((call) => call.path.endsWith('/call-availability/settings'))).toBe(false);
  });

  test('exclure une personne bascule au geste ; un refus le ramène et le dit', async () => {
    const { deps, calls } = gateway({ extra: (request) => (request.method === 'PUT' ? { ok: false, status: 0, error: 'hors ligne' } : undefined) });
    const host = await mount(<ProfileCallAvailabilityRow language="fr" person={AWA_PERSON} deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-call-availability-share]') !== null);
    await click(host, '[data-call-availability-share]');
    await until(() => host.querySelector('[data-call-availability-problem]')?.textContent !== '');
    expect(calls.find((call) => call.method === 'PUT')?.body).toEqual({ shared: false });
    expect(host.querySelector('[data-call-availability-share]')?.getAttribute('aria-checked')).toBe('true');
    expect(host.querySelector('[data-call-availability-problem]')?.textContent).toBe('Hors ligne : rien n’a été enregistré.');
  });

  test('une exclusion au relais inachevé (`CALL_AVAILABILITY_BUSY`) garde l’interrupteur, le dit, et se rejoue', async () => {
    let puts = 0;
    const { deps, calls } = gateway({
      extra: (request) => {
        if (request.method !== 'PUT') return undefined;
        puts += 1;
        return puts === 1 ? { ok: false, status: 503, error: 'occupé', code: 'CALL_AVAILABILITY_BUSY' } : { ok: true, data: { userId: AWA, shared: false } };
      },
    });
    const host = await mount(<ProfileCallAvailabilityRow language="fr" person={AWA_PERSON} deps={deps} client={new QueryClient()} retryMs={10} />);
    await until(() => host.querySelector('[data-call-availability-share]') !== null);
    await click(host, '[data-call-availability-share]');
    expect(host.querySelector('[data-call-availability-share]')?.getAttribute('aria-checked')).toBe('false');
    await until(() => calls.filter((call) => call.method === 'PUT').length === 2);
    await until(() => host.querySelector('[data-call-availability-problem]')?.textContent === '');
    expect(calls.filter((call) => call.method === 'PUT').map((call) => call.body)).toEqual([{ shared: false }, { shared: false }]);
    expect(host.querySelector('[data-call-availability-share]')?.getAttribute('aria-checked')).toBe('false');
  });
});
