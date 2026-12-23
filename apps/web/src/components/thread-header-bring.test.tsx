import { renderToStaticMarkup } from 'react-dom/server';
import { act } from 'react';
import { readFileSync } from 'node:fs';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { bringAvailabilityQueryKey, type BringAvailabilityView } from '@/lib/bring/bring-api';
import { createBringStore } from '@/lib/bring/bring-live';
import type { FeedbackPill, NotifyPill } from '@/lib/feedback/feedback-pill';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ThreadHeaderBring } from './thread-header-bring';

/**
 * LE BRING DANS L'EN-TÊTE D'UN DIRECT (#17442) — on le trouve depuis la
 * conversation : un toucher, la MÊME confirmation que la fiche, et ça sonne.
 * Tant que ça sonne, le même bouton annule.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click, settle } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadCirclesCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  unmountAll();
  appQueryClient.clear();
});

const PEER = 'u-ada';
const BUTTON = '[data-testid="conversation-header-bring"]';
const CONFIRM = '[data-confirm-dialog="bring-send"] [data-confirm="confirm"]';

const availability = (overrides: Partial<BringAvailabilityView> = {}): BringAvailabilityView => ({
  available: true,
  perDay: 1,
  remainingToday: 1,
  resetsAt: '2026-11-11T00:00:00.000Z',
  ...overrides,
});

const sent = { bringId: 'b9', toUserId: PEER, sentAt: '2026-11-10T10:00:00.000Z', expiresAt: new Date(Date.now() + 120_000).toISOString(), perDay: 1, remainingToday: 0 };

function scripted(responses: Readonly<Record<string, ApiResult<unknown>>>) {
  const requests: HttpRequest[] = [];
  const transport = (async () => ({ ok: true, data: null })) as unknown as HttpTransport;
  transport.request = (async (req: HttpRequest) => {
    requests.push(req);
    return responses[`${req.method} ${req.path}`] ?? { ok: false, status: 500, error: 'x' };
  }) as HttpTransport['request'];
  return { deps: { source: 'gateway' as const, transport }, requests };
}

const slot = (props: { readonly deps: ReturnType<typeof scripted>['deps']; readonly store?: ReturnType<typeof createBringStore>; readonly notify?: NotifyPill }) => (
  <ThreadHeaderBring language="fr" peerId={PEER} peerName="Ada" store={props.store ?? createBringStore()} deps={props.deps} notify={props.notify ?? (() => undefined)} />
);

describe('le Bring dans l’en-tête', () => {
  test('monté avant que le catalogue « Mes cercles » soit chargé : ne lève rien, puis paraît', async () => {
    const { deps } = scripted({ 'GET /api/v1/bring/u-ada': { ok: true, data: { userId: PEER, ...availability() } } });
    const node = await mount(<ThreadHeaderBring language="it" peerId={PEER} peerName="Ada" store={createBringStore()} deps={deps} />);
    await loadCirclesCatalog('it');
    await settle();
    await settle();
    expect(node.querySelector(BUTTON)).not.toBeNull();
  });

  test('ABSENT tant que la passerelle ne l’ouvre pas', async () => {
    const { deps, requests } = scripted({ 'GET /api/v1/bring/u-ada': { ok: true, data: { userId: PEER, ...availability({ available: false }) } } });
    const node = await mount(slot({ deps }));
    await settle();
    await settle();
    expect(requests.map((req) => `${req.method} ${req.path}`)).toContain('GET /api/v1/bring/u-ada');
    expect(node.querySelector(BUTTON)).toBeNull();
  });

  test('ouvert : un bouton de 44 px qui se nomme « Faire sonner le téléphone de Ada »', async () => {
    const { deps } = scripted({ 'GET /api/v1/bring/u-ada': { ok: true, data: { userId: PEER, ...availability() } } });
    const node = await mount(slot({ deps }));
    await settle();
    await settle();
    const button = node.querySelector<HTMLButtonElement>(BUTTON);
    expect(button).not.toBeNull();
    expect(button?.getAttribute('aria-label')).toBe('Faire sonner le téléphone de Ada, Restants aujourd’hui : 1');
    expect(button?.className).toContain('size-11');
  });

  test('il n’en reste qu’UN : une pastille « 1 » sur la cloche ; plusieurs ou sans limite : aucune, et aucun compte écrit (#24076)', async () => {
    appQueryClient.setQueryData(bringAvailabilityQueryKey(PEER), availability({ remainingToday: 1 }));
    const { deps } = scripted({});
    const last = await mount(slot({ deps }));
    expect(last.querySelector('[data-bring-badge]')?.textContent).toBe('1');
    expect(last.querySelector('[data-bring-badge]')?.getAttribute('aria-hidden')).toBe('true');
    unmountAll();
    appQueryClient.setQueryData(bringAvailabilityQueryKey(PEER), availability({ perDay: 3, remainingToday: 2 }));
    const several = await mount(slot({ deps }));
    expect(several.querySelector('[data-bring-badge]')).toBeNull();
    expect(several.querySelector(BUTTON)?.textContent).toBe('');
    expect(several.querySelector(BUTTON)?.getAttribute('aria-label')).toBe('Faire sonner le téléphone de Ada, Restants aujourd’hui : 2');
    unmountAll();
    appQueryClient.setQueryData(bringAvailabilityQueryKey(PEER), availability({ perDay: null, remainingToday: null }));
    const unlimited = await mount(slot({ deps }));
    expect(unlimited.querySelector('[data-bring-badge]')).toBeNull();
    unmountAll();
    appQueryClient.setQueryData(bringAvailabilityQueryKey(PEER), availability({ remainingToday: 0 }));
    const none = await mount(slot({ deps }));
    expect(none.querySelector('[data-bring-badge]')).toBeNull();
    expect(none.querySelector(BUTTON)?.getAttribute('aria-label')).toBe('Plus de Bring aujourd’hui vers Ada');
  });

  test('deux gestes : toucher ouvre la confirmation de la fiche, « Faire sonner » envoie', async () => {
    appQueryClient.setQueryData(bringAvailabilityQueryKey(PEER), availability());
    const store = createBringStore();
    const { deps, requests } = scripted({ 'POST /api/v1/bring/u-ada': { ok: true, data: sent } });
    const pills: FeedbackPill[] = [];
    const node = await mount(slot({ deps, store, notify: (pill) => pills.push(pill) }));
    await click(node.querySelector<HTMLButtonElement>(BUTTON));
    expect(requests.filter((req) => req.method === 'POST')).toHaveLength(0);
    expect(document.querySelector('[data-confirm-dialog="bring-send"]')?.textContent).toContain('Faire sonner le téléphone de Ada ?');
    await click(document.querySelector<HTMLButtonElement>(CONFIRM));
    expect(requests.filter((req) => req.method === 'POST')).toHaveLength(1);
    expect(store.getState().outgoing[PEER]?.bringId).toBe('b9');
    expect(node.querySelector(BUTTON)?.getAttribute('aria-label')).toBe('Annuler le Bring · Ça sonne chez Ada');
    expect(pills).toEqual([{ tone: 'success', text: 'Ça sonne chez Ada' }]);
  });

  test('tant que ça sonne, toucher annule chez le destinataire, sans confirmation', async () => {
    appQueryClient.setQueryData(bringAvailabilityQueryKey(PEER), availability({ remainingToday: 0 }));
    const store = createBringStore();
    store.getState().sent(sent);
    const { deps, requests } = scripted({ 'DELETE /api/v1/bring/b9': { ok: true, data: { bringId: 'b9', stopped: true } } });
    const node = await mount(slot({ deps, store }));
    await click(node.querySelector<HTMLButtonElement>(BUTTON));
    expect(store.getState().outgoing).toEqual({});
    expect(requests.map((req) => `${req.method} ${req.path}`)).toContain('DELETE /api/v1/bring/b9');
    expect(document.querySelector('[data-confirm-dialog="bring-send"]')).toBeNull();
  });

  test('quota épuisé : le bouton reste, dit le quota, et ne propose pas d’envoyer', async () => {
    appQueryClient.setQueryData(bringAvailabilityQueryKey(PEER), availability({ remainingToday: 0 }));
    const { deps, requests } = scripted({});
    const pills: FeedbackPill[] = [];
    const node = await mount(slot({ deps, notify: (pill) => pills.push(pill) }));
    const button = node.querySelector<HTMLButtonElement>(BUTTON);
    expect(button?.getAttribute('aria-label')).toBe('Plus de Bring aujourd’hui vers Ada');
    await click(button);
    expect(document.querySelector('[data-confirm-dialog="bring-send"]')).toBeNull();
    expect(pills).toEqual([{ tone: 'notice', text: 'Plus de Bring aujourd’hui vers Ada' }]);
    expect(requests.filter((req) => req.method === 'POST')).toHaveLength(0);
  });

  test('un refus « bloqué » retire le bouton, sans rien dire', async () => {
    appQueryClient.setQueryData(bringAvailabilityQueryKey(PEER), availability());
    const { deps } = scripted({ 'POST /api/v1/bring/u-ada': { ok: false, status: 403, error: 'x', code: 'BRING_BLOCKED' } });
    const pills: FeedbackPill[] = [];
    const node = await mount(slot({ deps, notify: (pill) => pills.push(pill) }));
    await click(node.querySelector<HTMLButtonElement>(BUTTON));
    await click(document.querySelector<HTMLButtonElement>(CONFIRM));
    expect(node.querySelector(BUTTON)).toBeNull();
    expect(pills).toEqual([]);
  });
});

describe('le disque du Bring répond à l’appui comme les autres disques d’en-tête (#18412)', () => {
  const DISC = `${BUTTON} [data-chrome-disc]`;

  test('au repos, aucun fond ni transition en ligne : la feuille dessine le disque et le fonce à l’appui', async () => {
    appQueryClient.setQueryData(bringAvailabilityQueryKey(PEER), availability());
    const html = renderToStaticMarkup(slot({ deps: scripted({}).deps }));
    const disc = /<span data-chrome-disc[^>]*>/.exec(html)?.[0] ?? '';
    expect(disc).toContain('data-chrome-disc');
    expect(disc).not.toContain('background');
    expect(disc).not.toMatch(/transition|duration-/);
  });

  test('tant que ça sonne, le disque se remplit du ton du danger', async () => {
    appQueryClient.setQueryData(bringAvailabilityQueryKey(PEER), availability({ remainingToday: 0 }));
    const store = createBringStore();
    store.getState().sent(sent);
    const node = await mount(slot({ deps: scripted({}).deps, store }));
    expect(node.querySelector<HTMLElement>(DISC)?.getAttribute('style') ?? '').toMatch(/background:\s*var\(--color-error\)/);
  });
});

describe('le Bring se sent, naît en pop et rebondit quand ça sonne, comme iOS', () => {
  test('toucher vibre moyen', async () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    appQueryClient.setQueryData(bringAvailabilityQueryKey(PEER), availability({ remainingToday: 0 }));
    const node = await mount(slot({ deps: scripted({}).deps }));
    await click(node.querySelector<HTMLButtonElement>(BUTTON));
    installHapticsDriver(null);
    expect(cues).toEqual(['medium']);
  });

  test('passer à « ça sonne » fait rebondir le disque', async () => {
    appQueryClient.setQueryData(bringAvailabilityQueryKey(PEER), availability());
    const store = createBringStore();
    const node = await mount(slot({ deps: scripted({}).deps, store }));
    const disc = node.querySelector<HTMLElement>(`${BUTTON} [data-chrome-disc]`);
    if (disc === null) throw new Error('disque absent');
    const played: Keyframe[][] = [];
    const inherited = disc.animate.bind(disc);
    disc.animate = (keyframes, options) => (played.push(keyframes as Keyframe[]), inherited(keyframes, options));
    await act(async () => {
      store.getState().sent(sent);
    });
    expect(played[0]?.map((frame) => frame.transform)).toEqual(['scale(0.92)', 'scale(1.06)', 'scale(1)']);
  });

  test('le bouton naît en pop sur la courbe de morphose, en fondu sous mouvement réduit', () => {
    const css = readFileSync(new URL('../styles/thread-scene.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\[data-thread-bring\]\s*\{\s*animation:\s*thread-chrome-pop var\(--motion-morph-duration\) var\(--motion-morph\)/);
    expect(css).toMatch(/@keyframes thread-chrome-pop/);
  });
});
