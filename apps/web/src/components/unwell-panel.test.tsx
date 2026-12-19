import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act } from 'react';

import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { loadUnwellCatalog } from '@/lib/i18n-unwell-catalog';
import { receiveUnwellState } from '@/lib/unwell/unwell-live';
import { localSinceText } from '@/lib/view/local-since';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ConversationUnwellSection, MeUnwellSection, ProfileUnwellRow } from './unwell-panel';

/**
 * « JE NE ME SENS PAS BIEN » DANS LA FICHE, LE PROFIL ET « MOI » (#18749) — l'accord se lit AVANT l'interrupteur, qui
 * n'est jamais pré-coché et porte la version LUE ; le geste est UN tap, sans texte, optimiste avec retour arrière ;
 * « Ça va mieux » le remplace une fois déclaré ; sans accord le bouton ouvre l'accord, sous 15 ans il n'existe pas. Chez
 * un Sang, « Ne se sent pas bien depuis … » quand l'état est servi, et l'interrupteur par personne, désactivé sans accord.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadUnwellCatalog('fr');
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

function gateway({ level = 'BLOOD', shared = true, consent = GIVEN, extra }: { readonly level?: string; readonly shared?: boolean; readonly consent?: Record<string, unknown>; readonly extra?: Route } = {}) {
  const calls: HttpRequest[] = [];
  const transport = {
    request: async <T,>(request: HttpRequest): Promise<ApiResult<T>> => {
      calls.push(request);
      const custom = extra?.(request);
      if (custom !== undefined) return custom as ApiResult<T>;
      if (request.path.endsWith('/unwell/settings') && request.path.includes('/relations/')) return { ok: true, data: { userId: AWA, shared, lockedByLevel: false } } as ApiResult<T>;
      if (request.path.endsWith('/health/unwell/settings')) return { ok: true, data: consent } as ApiResult<T>;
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

const ack = (overrides: Record<string, unknown> = {}) => ({ ok: true, data: { recorded: true, since: new Date(Date.now() - 60_000).toISOString(), expiresAt: new Date(Date.now() + 3_600_000).toISOString(), servedCount: 3, ...overrides } }) as const;

describe('« Moi » : l’accord', () => {
  test('ce qui part, à qui, combien de temps, ce que Meeshy voit, l’urgence et l’arrêt se lisent AVANT l’interrupteur, jamais coché', async () => {
    const { deps } = gateway({ consent: NOT_GIVEN });
    const host = await mount(<MeUnwellSection language="fr" deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-unwell-consent]') !== null);
    const text = host.querySelector('[data-unwell-consent-text]')?.textContent ?? '';
    for (const part of ['Ce qui part', 'à tous vos Sangs, présents et à venir', '12 heures au plus', 'pas chiffré de bout en bout', '112', 'Pour arrêter']) expect(text).toContain(part);
    const order = [...host.querySelectorAll('[data-unwell-consent-text], [data-unwell-consent]')].map((node) => (node.hasAttribute('data-unwell-consent') ? 'switch' : 'text'));
    expect(order).toEqual(['text', 'switch']);
    expect(host.querySelector('[data-unwell-consent]')?.getAttribute('aria-checked')).toBe('false');
  });

  test('l’activer envoie la version LUE au GET', async () => {
    const { deps, calls } = gateway({ consent: NOT_GIVEN, extra: (request) => (request.method === 'PUT' ? { ok: true, data: GIVEN } : undefined) });
    const host = await mount(<MeUnwellSection language="fr" deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-unwell-consent]') !== null);
    await click(host, '[data-unwell-consent]');
    expect(calls.find((call) => call.method === 'PUT')?.body).toEqual({ consented: true, version: VERSION });
    expect(host.querySelector('[data-unwell-consent]')?.getAttribute('aria-checked')).toBe('true');
  });

  test('un texte périmé se redemande : interrupteur éteint, et une phrase le dit', async () => {
    const { deps } = gateway({ consent: { ...GIVEN, consentVersion: '2026-10-01' } });
    const host = await mount(<MeUnwellSection language="fr" deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-unwell-consent]') !== null);
    expect(host.querySelector('[data-unwell-consent]')?.getAttribute('aria-checked')).toBe('false');
    expect(host.querySelector('[data-unwell-stale]')?.textContent).toBe('Le texte de l’accord a changé : relisez-le, puis réactivez l’alerte.');
  });

  test('sous 15 ans : le refus se dit, l’interrupteur se désactive, et aucun bouton n’est offert', async () => {
    const { deps } = gateway({ consent: NOT_GIVEN, extra: (request) => (request.method === 'PUT' ? { ok: false, status: 403, error: 'mineur', code: 'UNWELL_CONSENT_MINOR' } : undefined) });
    const host = await mount(<MeUnwellSection language="fr" deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-unwell-consent]') !== null);
    await click(host, '[data-unwell-consent]');
    expect(host.querySelector<HTMLButtonElement>('[data-unwell-consent]')?.disabled).toBe(true);
    expect(host.querySelector('[data-unwell-consent]')?.getAttribute('aria-checked')).toBe('false');
    expect(host.querySelector('[data-unwell-minor]')?.textContent).toContain('réservée aux 15 ans et plus');
    expect(host.querySelector('[data-unwell-gesture]')).toBeNull();
  });
});

describe('« Moi » : le geste', () => {
  test('UN tap, un état fermé : « Ça va mieux » prend sa place tout de suite, puis « Vos Sangs sont prévenus depuis … »', async () => {
    const answer = ack();
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const { deps, calls } = gateway({ extra: (request) => (request.method === 'POST' ? (held.then(() => answer) as unknown as ApiResult<unknown>) : undefined) });
    const host = await mount(<MeUnwellSection language="fr" deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-unwell-gesture="declare"]') !== null);
    expect(host.querySelector('[data-unwell-gesture="declare"]')?.textContent).toBe('Je ne me sens pas bien');
    await click(host, '[data-unwell-gesture="declare"]');
    expect(host.querySelector('[data-unwell-gesture="better"]')?.textContent).toBe('Ça va mieux');
    await act(async () => release());
    await until(() => host.querySelector('[data-unwell-sent]')?.textContent !== '');
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({ state: 'unwell' });
    expect(host.querySelector('[data-unwell-sent]')?.textContent).toBe(`Vos Sangs sont prévenus depuis ${localSinceText('fr', answer.data.since, { now: Date.now() })}`);
    expect(host.querySelector('[data-unwell-sent-count]')?.textContent).toBe('Sangs prévenus : 3');
  });

  test('un refus ramène le bouton d’avant, et le dit', async () => {
    const { deps } = gateway({ extra: (request) => (request.method === 'POST' ? { ok: false, status: 0, error: 'hors ligne' } : undefined) });
    const host = await mount(<MeUnwellSection language="fr" deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-unwell-gesture="declare"]') !== null);
    await click(host, '[data-unwell-gesture="declare"]');
    await until(() => host.querySelector('[data-unwell-problem]')?.textContent !== '');
    expect(host.querySelector('[data-unwell-gesture="declare"]')).not.toBeNull();
    expect(host.querySelector('[data-unwell-problem]')?.textContent).toBe('Hors ligne : rien n’a été envoyé.');
  });

  test('« Ça va mieux » lève le signal : `DELETE`, et le bouton revient', async () => {
    const { deps, calls } = gateway({ extra: (request) => (request.method === 'POST' ? ack() : request.method === 'DELETE' ? { ok: true, data: { cleared: true } } : undefined) });
    const host = await mount(<MeUnwellSection language="fr" deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-unwell-gesture="declare"]') !== null);
    await click(host, '[data-unwell-gesture="declare"]');
    await until(() => host.querySelector('[data-unwell-gesture="better"]') !== null);
    await click(host, '[data-unwell-gesture="better"]');
    await until(() => host.querySelector('[data-unwell-gesture="declare"]') !== null);
    expect(calls.some((call) => call.method === 'DELETE' && call.path === '/api/v1/me/health/unwell')).toBe(true);
    expect(host.querySelector('[data-unwell-status]')?.textContent).toBe('C’est noté : l’alerte est levée.');
  });

  test('sans accord, le bouton ouvre l’accord et n’envoie rien', async () => {
    const { deps, calls } = gateway({ consent: NOT_GIVEN });
    const host = await mount(<MeUnwellSection language="fr" deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-unwell-gesture="needs-consent"]') !== null);
    await click(host, '[data-unwell-gesture="needs-consent"]');
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
    expect(document.activeElement?.hasAttribute('data-unwell-consent')).toBe(true);
    expect(host.querySelector('[data-unwell-problem]')?.textContent).toBe('Activez d’abord l’accord ci-dessus.');
  });

  test('un accord que la passerelle ne reconnaît plus : retour arrière, et l’accord se relit', async () => {
    const { deps, calls } = gateway({ extra: (request) => (request.method === 'POST' ? { ok: false, status: 403, error: 'accord', code: 'UNWELL_CONSENT_REQUIRED' } : undefined) });
    const host = await mount(<MeUnwellSection language="fr" deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-unwell-gesture="declare"]') !== null);
    const reads = () => calls.filter((call) => call.method === 'GET' && call.path.endsWith('/health/unwell/settings')).length;
    const before = reads();
    await click(host, '[data-unwell-gesture="declare"]');
    await until(() => reads() > before);
    expect(host.querySelector('[data-unwell-problem]')?.textContent).toBe('Votre accord est nécessaire : activez-le ci-dessus.');
  });
});

describe('chez un Sang', () => {
  test('la fiche : « Ne se sent pas bien depuis … », et l’interrupteur coché par défaut sous l’accord', async () => {
    const client = new QueryClient();
    const since = new Date(Date.now() - 600_000).toISOString();
    receiveUnwellState(client, { userId: AWA, since, expiresAt: new Date(Date.now() + 3_600_000).toISOString() }, Date.now());
    const { deps } = gateway();
    const host = await mount(<ConversationUnwellSection userId={AWA} name="Awa" language="fr" deps={deps} client={client} />);
    await until(() => host.querySelector('[data-unwell-share]') !== null);
    const detail = host.querySelector('[data-unwell-detail]');
    expect(detail?.textContent).toBe(`Ne se sent pas bien depuis ${localSinceText('fr', since, { now: Date.now() })}`);
    expect(detail?.getAttribute('aria-label')).toBe(detail?.textContent ?? '');
    expect(host.querySelector('[data-unwell-share]')?.getAttribute('aria-checked')).toBe('true');
  });

  test('sous le Sang, sans état : rien', async () => {
    const { deps } = gateway({ level: 'CLOSE' });
    const host = await mount(<ConversationUnwellSection userId={AWA} name="Awa" language="fr" deps={deps} client={new QueryClient()} />);
    await settle();
    await settle();
    expect(host.innerHTML).toBe('');
  });

  test('le profil, sans accord global : l’interrupteur est désactivé, et une phrase le dit', async () => {
    const { deps, calls } = gateway({ consent: NOT_GIVEN, shared: false });
    const host = await mount(<ProfileUnwellRow language="fr" person={AWA_PERSON} deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-unwell-needs-consent]') !== null);
    expect(host.querySelector<HTMLButtonElement>('[data-unwell-share]')?.disabled).toBe(true);
    expect(host.querySelector('[data-unwell-needs-consent]')?.textContent).toBe('Donnez d’abord votre accord dans votre profil, sous « Prévenir mes Sangs si je ne me sens pas bien ».');
    await click(host, '[data-unwell-share]');
    expect(calls.some((call) => call.method === 'PUT')).toBe(false);
  });

  test('une exclusion écrite mais au relais inachevé (`UNWELL_BUSY`) garde l’interrupteur, le dit, et se rejoue', async () => {
    let puts = 0;
    const { deps, calls } = gateway({
      extra: (request) => {
        if (request.method !== 'PUT') return undefined;
        puts += 1;
        return puts === 1 ? { ok: false, status: 503, error: 'occupé', code: 'UNWELL_BUSY' } : { ok: true, data: { userId: AWA, shared: false, lockedByLevel: false } };
      },
    });
    const host = await mount(<ProfileUnwellRow language="fr" person={AWA_PERSON} deps={deps} client={new QueryClient()} retryMs={200} />);
    await until(() => host.querySelector('[data-unwell-share]:not([disabled])') !== null);
    await click(host, '[data-unwell-share]');
    expect(host.querySelector('[data-unwell-share]')?.getAttribute('aria-checked')).toBe('false');
    /* JUMEAU EXACT de `steps-panel.test.tsx` (#21667) : l'attente du message
       de refus était NUE et courait contre un rejeu de 10 ms. Même correctif —
       un délai d'un ordre de grandeur au-dessus d'un tour de rendu, et le
       message attendu comme un ÉVÉNEMENT. Trouvé en rejouant une fenêtre de
       201 fichiers dans l'ordre de la CI, où il tombe comme son jumeau. */
    await until(() => host.querySelector('[data-unwell-problem]')?.textContent === 'Réessayez dans un instant.');
    expect(host.querySelector('[data-unwell-problem]')?.textContent).toBe('Réessayez dans un instant.');
    await until(() => calls.filter((call) => call.method === 'PUT').length === 2);
    await until(() => host.querySelector('[data-unwell-problem]')?.textContent === '');
    expect(calls.filter((call) => call.method === 'PUT').map((call) => call.body)).toEqual([{ shared: false }, { shared: false }]);
    expect(host.querySelector('[data-unwell-share]')?.getAttribute('aria-checked')).toBe('false');
  });

  test('exclure une personne bascule au geste ; un refus le ramène et le dit', async () => {
    const { deps, calls } = gateway({ extra: (request) => (request.method === 'PUT' ? { ok: false, status: 0, error: 'hors ligne' } : undefined) });
    const host = await mount(<ProfileUnwellRow language="fr" person={AWA_PERSON} deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-unwell-share]:not([disabled])') !== null);
    await click(host, '[data-unwell-share]');
    await until(() => host.querySelector('[data-unwell-problem]')?.textContent !== '');
    expect(calls.find((call) => call.method === 'PUT')?.body).toEqual({ shared: false });
    expect(host.querySelector('[data-unwell-share]')?.getAttribute('aria-checked')).toBe('true');
    expect(host.querySelector('[data-unwell-problem]')?.textContent).toBe('Hors ligne : rien n’a été envoyé.');
  });
});
