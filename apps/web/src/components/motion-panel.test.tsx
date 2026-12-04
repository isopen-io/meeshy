import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act } from 'react';

import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { loadMotionCatalog } from '@/lib/i18n-motion-catalog';
import { receiveMotionState } from '@/lib/motion/motion-states';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ConversationMotionSection, MeMotionSection, ProfileMotionRow } from './motion-panel';

/**
 * LE MODE DE DÉPLACEMENT DANS LA FICHE, LE PROFIL ET « MOI » (#18742) — « En voiture depuis … » n'existe que pendant
 * un état servi ; « Partager mon mode de déplacement » vit chez un Sang (ou entre deux comptes de l'équipe), JAMAIS
 * pré-coché, et désactivé avec une phrase quand la coupure globale est active ; la coupure globale se règle dans
 * « Moi », texte lu avant l'interrupteur. Chaque réglage bascule au geste et revient si le serveur refuse.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadMotionCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const AWA = 'b'.repeat(24);
const AWA_PERSON = { id: AWA, username: 'awa', displayName: 'Awa' } as const;

type Route = (request: HttpRequest) => ApiResult<unknown> | undefined;

function gateway({
  level,
  accessLevel = level,
  shared = false,
  sharingEnabled = true,
  extra,
}: {
  readonly level: string;
  readonly accessLevel?: string;
  readonly shared?: boolean;
  readonly sharingEnabled?: boolean;
  readonly extra?: Route;
}) {
  const calls: HttpRequest[] = [];
  const transport = {
    request: async <T,>(request: HttpRequest): Promise<ApiResult<T>> => {
      calls.push(request);
      const custom = extra?.(request);
      if (custom !== undefined) return custom as ApiResult<T>;
      if (request.path.endsWith('/motion/settings') && request.path.includes('/relations/')) return { ok: true, data: { userId: AWA, shared, lockedByLevel: false } } as ApiResult<T>;
      if (request.path.endsWith('/device/motion/settings')) return { ok: true, data: { sharingEnabled } } as ApiResult<T>;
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

const driving = (client: QueryClient): void =>
  receiveMotionState(client, { userId: AWA, mode: 'automotive', since: new Date(Date.now() - 12 * 60_000 - 5_000).toISOString(), expiresAt: new Date(Date.now() + 600_000).toISOString() }, Date.now());

describe('la fiche d’un direct', () => {
  test('un Sang en voiture : « En voiture depuis 12 min », et l’interrupteur NON coché', async () => {
    const client = new QueryClient();
    driving(client);
    const { deps } = gateway({ level: 'BLOOD' });
    const host = await mount(<ConversationMotionSection userId={AWA} name="Awa" language="fr" deps={deps} client={client} />);
    await until(() => host.querySelector('[data-motion-share]') !== null);
    const detail = host.querySelector('[data-motion-detail="automotive"]');
    expect(detail?.textContent).toBe('En voiture depuis 12 min');
    expect(detail?.getAttribute('aria-label')).toBe('En voiture depuis 12 min');
    expect(detail?.querySelector('[data-motion-glyph="automotive"]')?.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelector('[data-motion-share]')?.getAttribute('aria-checked')).toBe('false');
  });

  test('deux comptes de l’équipe : l’interrupteur est offert, au niveau d’accès servi', async () => {
    const { deps } = gateway({ level: 'FRIEND', accessLevel: 'BLOOD' });
    const host = await mount(<ConversationMotionSection userId={AWA} name="Awa" language="fr" deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-motion-share]') !== null);
    expect(host.querySelector('[data-motion-share]')).not.toBeNull();
  });

  test('un Proche, sans état : rien, et l’accord par personne n’est pas même demandé', async () => {
    const { deps, calls } = gateway({ level: 'CLOSE' });
    const host = await mount(<ConversationMotionSection userId={AWA} name="Awa" language="fr" deps={deps} client={new QueryClient()} />);
    await settle();
    await settle();
    expect(host.innerHTML).toBe('');
    expect(calls.some((call) => call.path.endsWith('/motion/settings'))).toBe(false);
  });

  test('un état servi se dit même hors Sang (le serveur l’a servi), sans interrupteur', async () => {
    const client = new QueryClient();
    driving(client);
    const { deps } = gateway({ level: 'CLOSE' });
    const host = await mount(<ConversationMotionSection userId={AWA} name="Awa" language="fr" deps={deps} client={client} />);
    await until(() => host.querySelector('[data-motion-detail]') !== null);
    await settle();
    expect(host.querySelector('[data-motion-share]')).toBeNull();
  });
});

describe('le profil d’un Sang', () => {
  test('ouvrir le partage bascule au geste et part en `{ shared: true }`', async () => {
    const { deps, calls } = gateway({ level: 'BLOOD', extra: (request) => (request.method === 'PUT' ? { ok: true, data: { userId: AWA, shared: true } } : undefined) });
    const host = await mount(<ProfileMotionRow language="fr" person={AWA_PERSON} deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-motion-share]:not([disabled])') !== null);
    await click(host, '[data-motion-share]');
    const put = calls.find((call) => call.method === 'PUT');
    expect(put?.path).toBe(`/api/v1/relations/${AWA}/motion/settings`);
    expect(put?.body).toEqual({ shared: true });
    expect(host.querySelector('[data-motion-share]')?.getAttribute('aria-checked')).toBe('true');
  });

  test('coupure globale active : l’interrupteur est désactivé, et une phrase le dit', async () => {
    const { deps, calls } = gateway({ level: 'BLOOD', sharingEnabled: false });
    const host = await mount(<ProfileMotionRow language="fr" person={AWA_PERSON} deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-motion-global-off]') !== null);
    expect(host.querySelector<HTMLButtonElement>('[data-motion-share]')?.disabled).toBe(true);
    expect(host.querySelector('[data-motion-global-off]')?.textContent).toBe('Coupé pour tous dans votre profil.');
    await click(host, '[data-motion-share]');
    expect(calls.some((call) => call.method === 'PUT')).toBe(false);
  });

  test('un refus du serveur ramène l’interrupteur, et le dit', async () => {
    const { deps } = gateway({ level: 'BLOOD', extra: (request) => (request.method === 'PUT' ? { ok: false, status: 0, error: 'hors ligne' } : undefined) });
    const host = await mount(<ProfileMotionRow language="fr" person={AWA_PERSON} deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-motion-share]:not([disabled])') !== null);
    await click(host, '[data-motion-share]');
    expect(host.querySelector('[data-motion-share]')?.getAttribute('aria-checked')).toBe('false');
    expect(host.querySelector('[data-motion-settings-problem]')?.textContent).toBe('Hors ligne : le réglage n’a pas été enregistré.');
  });
});

describe('mon profil, « Partager mon mode de déplacement »', () => {
  test('le texte dit quoi, à qui, et comment l’arrêter, avant l’interrupteur — actif par défaut', async () => {
    const { deps } = gateway({ level: 'NONE', extra: (request) => (request.path.endsWith('/device/motion/settings') ? { ok: true, data: {} } : undefined) });
    const host = await mount(<MeMotionSection language="fr" deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-motion-global]') !== null);
    expect(host.querySelector('[data-motion-global]')?.getAttribute('aria-checked')).toBe('true');
    const text = host.querySelector('[data-motion-consent-text]')?.textContent ?? '';
    expect(text).toContain('Ce qui est partagé : à pied, à vélo, en voiture, en transport ou immobile, et depuis quand, lu par votre téléphone. Jamais où.');
    expect(text).toContain('À qui : seulement les Sangs à qui vous l’ouvrez, un par un.');
    expect(text).toContain('Pour l’arrêter, coupez ici : c’est immédiat.');
  });

  test('couper part en `{ sharingEnabled: false }`, au geste', async () => {
    const { deps, calls } = gateway({ level: 'NONE', extra: (request) => (request.method === 'PUT' ? { ok: true, data: { sharingEnabled: false } } : undefined) });
    const host = await mount(<MeMotionSection language="fr" deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-motion-global]') !== null);
    await click(host, '[data-motion-global]');
    expect(calls.find((call) => call.method === 'PUT')?.body).toEqual({ sharingEnabled: false });
    expect(host.querySelector('[data-motion-global]')?.getAttribute('aria-checked')).toBe('false');
  });

  test('un refus « occupé » ramène l’interrupteur et dit de réessayer', async () => {
    const { deps } = gateway({ level: 'NONE', extra: (request) => (request.method === 'PUT' ? { ok: false, status: 503, error: 'x', code: 'MOTION_BUSY' } : undefined) });
    const host = await mount(<MeMotionSection language="fr" deps={deps} client={new QueryClient()} />);
    await until(() => host.querySelector('[data-motion-global]') !== null);
    await click(host, '[data-motion-global]');
    expect(host.querySelector('[data-motion-global]')?.getAttribute('aria-checked')).toBe('true');
    expect(host.querySelector('[data-motion-settings-problem]')?.textContent).toBe('Réessayez dans un instant.');
  });
});
