import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act } from 'react';

import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { loadStepsCatalog } from '@/lib/i18n-steps-catalog';
import { receiveStepsState } from '@/lib/steps/steps-live';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ConversationStepsSection, MeStepsSection, ProfileStepsRow } from './steps-panel';

/**
 * MES PAS DU JOUR DANS LA FICHE, LE PROFIL ET « MOI » (#18750) — l'accord se lit AVANT l'interrupteur, qui n'est jamais
 * pré-coché et porte la version LUE ; un texte périmé se redemande ; sous 15 ans, une phrase et l'interrupteur
 * désactivé ; un retrait que la passerelle n'a pas fini d'effacer se rejoue. Chez un Sang, « 6 400 pas · 4,2 km
 * aujourd'hui » quand l'état est servi, et « Partager mes pas du jour avec Awa », coché par défaut sous l'accord,
 * désactivé avec une phrase sans lui. Aucun geste : le web ne compte pas de pas.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadStepsCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const AWA = 'b'.repeat(24);
const AWA_PERSON = { id: AWA, username: 'awa', displayName: 'Awa' } as const;
const VERSION = '2026-12-04';
const GIVEN = { consentedAt: '2026-12-04T08:00:00.000Z', consentVersion: VERSION, currentVersion: VERSION };
const NOT_GIVEN = { consentedAt: null, consentVersion: null, currentVersion: VERSION };
const NBSP = /[  ]/g;

type Route = (request: HttpRequest) => ApiResult<unknown> | undefined;

function gateway({ level = 'BLOOD', shared = true, consent = GIVEN, extra }: { readonly level?: string; readonly shared?: boolean; readonly consent?: Record<string, unknown>; readonly extra?: Route } = {}) {
  const calls: HttpRequest[] = [];
  const transport = {
    request: async <T,>(request: HttpRequest): Promise<ApiResult<T>> => {
      calls.push(request);
      const custom = extra?.(request);
      if (custom !== undefined) return custom as ApiResult<T>;
      if (request.path.endsWith('/activity/settings') && request.path.includes('/relations/')) return { ok: true, data: { userId: AWA, shared, lockedByLevel: false } } as ApiResult<T>;
      if (request.path.endsWith('/device/activity/settings')) return { ok: true, data: consent } as ApiResult<T>;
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

const servedState = () => ({
  userId: AWA,
  day: '2026-12-04',
  steps: 6400,
  distanceMeters: 4200,
  updatedAt: new Date(Date.now() - 600_000).toISOString(),
  expiresAt: new Date(Date.now() + 6 * 3_600_000).toISOString(),
});

describe('« Moi » : l’accord', () => {
  test('ce qui part, à qui, combien de temps, ce que Meeshy voit, d’où viennent les pas et l’arrêt se lisent AVANT l’interrupteur, jamais coché', async () => {
    const { deps } = gateway({ consent: NOT_GIVEN });
    const host = await mount(<MeStepsSection language="fr" deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-steps-consent]') !== null);
    const text = host.querySelector('[data-steps-consent-text]')?.textContent ?? '';
    for (const part of ['le nombre de pas et la distance du jour', 'à tous vos Sangs, présents et à venir', 'la journée seulement', 'pas chiffrés de bout en bout', 'jamais par ce navigateur', 'Pour arrêter']) expect(text).toContain(part);
    const order = [...host.querySelectorAll('[data-steps-consent-text], [data-steps-consent]')].map((node) => (node.hasAttribute('data-steps-consent') ? 'switch' : 'text'));
    expect(order).toEqual(['text', 'switch']);
    expect(host.querySelector('[data-steps-consent]')?.getAttribute('aria-checked')).toBe('false');
  });

  test('l’activer envoie la version LUE au GET, tout de suite coché', async () => {
    const { deps, calls } = gateway({ consent: NOT_GIVEN, extra: (request) => (request.method === 'PUT' ? { ok: true, data: GIVEN } : undefined) });
    const host = await mount(<MeStepsSection language="fr" deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-steps-consent]') !== null);
    await click(host, '[data-steps-consent]');
    expect(calls.find((call) => call.method === 'PUT')?.body).toEqual({ consented: true, version: VERSION });
    expect(host.querySelector('[data-steps-consent]')?.getAttribute('aria-checked')).toBe('true');
  });

  test('un refus ramène l’interrupteur et le dit', async () => {
    const { deps } = gateway({ consent: NOT_GIVEN, extra: (request) => (request.method === 'PUT' ? { ok: false, status: 0, error: 'hors ligne' } : undefined) });
    const host = await mount(<MeStepsSection language="fr" deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-steps-consent]') !== null);
    await click(host, '[data-steps-consent]');
    await until(() => host.querySelector('[data-steps-problem]')?.textContent !== '');
    expect(host.querySelector('[data-steps-consent]')?.getAttribute('aria-checked')).toBe('false');
    expect(host.querySelector('[data-steps-problem]')?.textContent).toBe('Hors ligne : rien n’a été enregistré.');
  });

  test('un texte périmé se redemande : interrupteur éteint, et une phrase le dit', async () => {
    const { deps } = gateway({ consent: { ...GIVEN, consentVersion: '2026-11-01' } });
    const host = await mount(<MeStepsSection language="fr" deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-steps-consent]') !== null);
    expect(host.querySelector('[data-steps-consent]')?.getAttribute('aria-checked')).toBe('false');
    expect(host.querySelector('[data-steps-stale]')?.textContent).toBe('Le texte de l’accord a changé : relisez-le, puis réactivez le partage.');
  });

  test('sous 15 ans : le refus se dit, et l’interrupteur se désactive', async () => {
    const { deps } = gateway({ consent: NOT_GIVEN, extra: (request) => (request.method === 'PUT' ? { ok: false, status: 403, error: 'mineur', code: 'ACTIVITY_CONSENT_MINOR' } : undefined) });
    const host = await mount(<MeStepsSection language="fr" deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-steps-consent]') !== null);
    await click(host, '[data-steps-consent]');
    expect(host.querySelector<HTMLButtonElement>('[data-steps-consent]')?.disabled).toBe(true);
    expect(host.querySelector('[data-steps-consent]')?.getAttribute('aria-checked')).toBe('false');
    expect(host.querySelector('[data-steps-minor]')?.textContent).toBe('Ce partage est réservé aux 15 ans et plus.');
  });

  test('un retrait que la passerelle n’a pas fini d’effacer (`ACTIVITY_BUSY`) reste coupé et se rejoue', async () => {
    let puts = 0;
    const { deps, calls } = gateway({
      extra: (request) => {
        if (request.method !== 'PUT') return undefined;
        puts += 1;
        return puts === 1 ? { ok: false, status: 503, error: 'occupé', code: 'ACTIVITY_BUSY' } : { ok: true, data: NOT_GIVEN };
      },
    });
    const host = await mount(<MeStepsSection language="fr" deps={deps} client={new QueryClient()} retryMs={10} />);
    await until(() => host.querySelector('[data-steps-consent]')?.getAttribute('aria-checked') === 'true');
    await click(host, '[data-steps-consent]');
    expect(host.querySelector('[data-steps-consent]')?.getAttribute('aria-checked')).toBe('false');
    await until(() => calls.filter((call) => call.method === 'PUT').length === 2);
    expect(calls.filter((call) => call.method === 'PUT').map((call) => call.body)).toEqual([{ consented: false }, { consented: false }]);
    await until(() => host.querySelector('[data-steps-problem]')?.textContent === '');
    expect(host.querySelector('[data-steps-consent]')?.getAttribute('aria-checked')).toBe('false');
  });
});

describe('chez un Sang', () => {
  test('la fiche : « 6 400 pas · 4,2 km aujourd’hui », forme lue, et l’interrupteur coché par défaut sous l’accord', async () => {
    const client = new QueryClient();
    receiveStepsState(client, servedState(), Date.now());
    const { deps } = gateway();
    const host = await mount(<ConversationStepsSection userId={AWA} name="Awa" language="fr" deps={deps} client={client} />);
    await until(() => host.querySelector('[data-steps-share]') !== null);
    const detail = host.querySelector('[data-steps-detail]');
    expect(detail?.querySelector('[data-steps-text]')?.textContent?.replace(NBSP, ' ')).toBe('6 400 pas · 4,2 km aujourd’hui');
    expect(detail?.getAttribute('aria-label')?.replace(NBSP, ' ')).toBe('Awa a fait 6 400 pas aujourd’hui, 4,2 kilomètres');
    const share = host.querySelector('[data-steps-share]');
    expect(share?.getAttribute('aria-checked')).toBe('true');
    expect(share?.getAttribute('aria-label')).toBe('Partager mes pas du jour avec Awa');
  });

  test('sous le Sang, sans état : rien, et aucun réglage n’est lu', async () => {
    const { deps, calls } = gateway({ level: 'CLOSE' });
    const host = await mount(<ConversationStepsSection userId={AWA} name="Awa" language="fr" deps={deps} client={new QueryClient()} />);
    await settle();
    await settle();
    expect(host.innerHTML).toBe('');
    expect(calls.some((call) => call.path.includes('/activity/'))).toBe(false);
  });

  test('le profil, sans accord global : l’interrupteur est désactivé, et une phrase le dit', async () => {
    const { deps, calls } = gateway({ consent: NOT_GIVEN, shared: false });
    const host = await mount(<ProfileStepsRow language="fr" person={AWA_PERSON} deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-steps-needs-consent]') !== null);
    expect(host.querySelector<HTMLButtonElement>('[data-steps-share]')?.disabled).toBe(true);
    expect(host.querySelector('[data-steps-needs-consent]')?.textContent).toBe('Donnez d’abord votre accord dans votre profil, sous « Partager mes pas du jour ».');
    await click(host, '[data-steps-share]');
    expect(calls.some((call) => call.method === 'PUT')).toBe(false);
  });

  test('une exclusion écrite mais au relais inachevé (`ACTIVITY_BUSY`) garde l’interrupteur, le dit, et se rejoue', async () => {
    let puts = 0;
    const { deps, calls } = gateway({
      extra: (request) => {
        if (request.method !== 'PUT') return undefined;
        puts += 1;
        return puts === 1 ? { ok: false, status: 503, error: 'occupé', code: 'ACTIVITY_BUSY' } : { ok: true, data: { userId: AWA, shared: false, lockedByLevel: false } };
      },
    });
    /* `retryMs` était à 10 ms, et l'attente du message était un `expect` NU :
       une COURSE entre le rendu du refus et le rejeu, perdue 3 fois sur 12 sur
       cette machine (#21667). Le délai est porté à un ordre de grandeur
       au-dessus d'un tour de rendu, et le message s'ATTEND comme un événement
       — le rejeu ne peut plus l'effacer avant qu'on l'ait vu, et le voir ne
       dépend plus de la vitesse de l'hôte. */
    const host = await mount(<ProfileStepsRow language="fr" person={AWA_PERSON} deps={deps} client={new QueryClient()} retryMs={200} />);
    await until(() => host.querySelector('[data-steps-share]:not([disabled])') !== null);
    await click(host, '[data-steps-share]');
    expect(host.querySelector('[data-steps-share]')?.getAttribute('aria-checked')).toBe('false');
    await until(() => host.querySelector('[data-steps-problem]')?.textContent === 'Réessayez dans un instant.');
    expect(host.querySelector('[data-steps-problem]')?.textContent).toBe('Réessayez dans un instant.');
    await until(() => calls.filter((call) => call.method === 'PUT').length === 2);
    await until(() => host.querySelector('[data-steps-problem]')?.textContent === '');
    expect(calls.filter((call) => call.method === 'PUT').map((call) => call.body)).toEqual([{ shared: false }, { shared: false }]);
    expect(host.querySelector('[data-steps-share]')?.getAttribute('aria-checked')).toBe('false');
  });

  test('exclure une personne bascule au geste ; un refus le ramène et le dit', async () => {
    const { deps, calls } = gateway({ extra: (request) => (request.method === 'PUT' ? { ok: false, status: 0, error: 'hors ligne' } : undefined) });
    const host = await mount(<ProfileStepsRow language="fr" person={AWA_PERSON} deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-steps-share]:not([disabled])') !== null);
    await click(host, '[data-steps-share]');
    await until(() => host.querySelector('[data-steps-problem]')?.textContent !== '');
    expect(calls.find((call) => call.method === 'PUT')?.body).toEqual({ shared: false });
    expect(host.querySelector('[data-steps-share]')?.getAttribute('aria-checked')).toBe('true');
    expect(host.querySelector('[data-steps-problem]')?.textContent).toBe('Hors ligne : rien n’a été enregistré.');
  });
});
