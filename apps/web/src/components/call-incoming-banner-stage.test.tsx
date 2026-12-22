import { act, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { callActions } from '@/lib/calls/call-actions';
import { callStore, forgetIncomingForm, incomingFormOf, type ActiveCall } from '@/lib/calls/call-store';
import { loadCallControlsCatalog } from '@/lib/i18n-call-controls-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import CallStageLayer, { incomingBannerView } from './call-stage-layer';

/**
 * LA BANNIÈRE EST LA SEULE SURFACE DE RÉPONSE d'une sonnerie reçue onglet visible (#23184) : elle n'est pas un chrome
 * optionnel. Son chunk vient AVEC le catalogue des contrôles qu'elle lit au premier rendu — un catalogue en retard la
 * retient, il ne la fait pas tomber —, et un chunk qui ne vient pas laisse « Refuser » et se retente, comme l'écran.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const ringing = (): ActiveCall =>
  ({
    callId: 'call-banniere-froide',
    conversationId: 'c-1',
    media: 'audio',
    direction: 'incoming',
    isGroup: false,
    title: 'Awa Ndiaye',
    avatar: null,
    peerKey: null,
    callerName: null,
    initiatorId: null,
    invitedBy: null,
    phase: { kind: 'incoming' },
    connectedAt: null,
    endedDurationSec: null,
    micMuted: false,
    cameraOn: false,
    facing: 'user',
    screenSharing: false,
    members: {},
    display: 'full',
    localStream: null,
    remoteStreams: {},
    captions: [],
    captionsMode: 'off',
    captionPeers: [],
    transcription: 'idle',
    quality: null,
    preview: null,
    previewed: false,
  }) as unknown as ActiveCall;

type BannerModule = { readonly default: ComponentType<{ readonly call: ActiveCall }> };

const realBanner = (): Promise<BannerModule> => import('./call-incoming-banner');

const deferred = <T,>() => {
  let settle: (value: T) => void = () => {};
  let fail: (error: unknown) => void = () => {};
  const promise = new Promise<T>((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });
  return { promise, settle, fail };
};

const saved = { ...callActions };
const pressed: string[] = [];
let host: HTMLDivElement;
let root: Root;
let originalError: typeof console.error;

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

beforeEach(() => {
  pressed.length = 0;
  for (const key of ['accept', 'decline', 'hangup', 'declineWaiting'] as const) {
    (callActions as Record<string, unknown>)[key] = () => void pressed.push(key);
  }
  originalError = console.error;
  console.error = () => {};
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  Object.assign(callActions, saved);
  console.error = originalError;
  forgetIncomingForm();
  callStore.setState({ call: null });
});

const settle = (ms = 20): Promise<void> => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));

const stage = async (props: Parameters<typeof CallStageLayer>[0]): Promise<void> => {
  const call = ringing();
  incomingFormOf(call, true);
  callStore.setState({ call });
  await act(async () => root.render(<CallStageLayer {...props} />));
  await settle();
};

const banner = (): Element | null => document.querySelector('[data-call-banner]');
const rescue = (): HTMLButtonElement | null => document.querySelector<HTMLButtonElement>('dialog[data-call-stage] [data-call-rescue]');

describe('la bannière attend le catalogue de ses contrôles (#23184)', () => {
  test('catalogue en retard : rien ne lève, et la bannière paraît quand il arrive — avec ses boutons', async () => {
    const catalog = deferred<unknown>();
    await stage({ incomingBanner: incomingBannerView({ loadBanner: realBanner, loadCatalog: () => catalog.promise }) });
    expect(banner()).toBeNull();
    await act(async () => {
      catalog.settle(await loadCallControlsCatalog('fr'));
    });
    await settle();
    expect(banner()).not.toBeNull();
    expect(document.querySelector('[data-call-banner-control="answer"]')).not.toBeNull();
    expect(document.querySelector('[data-call-banner-control="decline"]')).not.toBeNull();
  });

  test('le chunk arrive AVANT le catalogue : la bannière ne se peint pas sans lui, et ne tombe pas définitivement', async () => {
    const catalog = deferred<unknown>();
    const bannerChunk = realBanner();
    await bannerChunk;
    await stage({ incomingBanner: incomingBannerView({ loadBanner: () => bannerChunk, loadCatalog: () => catalog.promise }) });
    expect(banner()).toBeNull();
    await act(async () => {
      catalog.settle(await loadCallControlsCatalog('fr'));
    });
    await settle();
    expect(banner()).not.toBeNull();
  });

  test('en retard au-delà du délai : « Refuser » se peint à sa place, et se retire quand la bannière paraît', async () => {
    const catalog = deferred<unknown>();
    await stage({ incomingBanner: incomingBannerView({ loadBanner: realBanner, loadCatalog: () => catalog.promise }), bannerLateAfterMs: 5 });
    expect(rescue()?.getAttribute('aria-label')).toBe('Refuser');
    await act(async () => {
      catalog.settle(await loadCallControlsCatalog('fr'));
    });
    await settle();
    expect(banner()).not.toBeNull();
    expect(rescue()).toBeNull();
  });
});

describe('le chunk de la bannière qui ne vient pas (#25499, #25559)', () => {
  test('« Refuser » reste, et refuse', async () => {
    await stage({ incomingBanner: incomingBannerView({ loadBanner: () => Promise.reject(new Error('chunk indisponible')), loadCatalog: () => Promise.resolve() }) });
    expect(banner()).toBeNull();
    const button = rescue();
    expect(button?.getAttribute('aria-label')).toBe('Refuser');
    await act(async () => button?.click());
    await settle();
    expect(pressed).toEqual(['hangup']);
  });

  test('il se retente tant que la sonnerie dure : la bannière paraît au second essai', async () => {
    const attempts: string[] = [];
    const view = incomingBannerView({
      loadBanner: () => {
        attempts.push('import');
        return attempts.length === 1 ? Promise.reject(new Error('chunk indisponible')) : realBanner();
      },
      loadCatalog: () => loadCallControlsCatalog('fr'),
    });
    await stage({ incomingBanner: view, bannerRetryMs: 150 });
    expect(rescue()).not.toBeNull();
    await settle(300);
    expect(attempts).toEqual(['import', 'import']);
    expect(banner()).not.toBeNull();
    expect(rescue()).toBeNull();
  });
});

describe('préchargée avec l’étage', () => {
  test('une vue préchargée se peint au premier rendu, sans attendre', async () => {
    const view = incomingBannerView({ loadBanner: realBanner, loadCatalog: () => loadCallControlsCatalog('fr') });
    await view.preload();
    const call = ringing();
    incomingFormOf(call, true);
    callStore.setState({ call });
    act(() => root.render(<CallStageLayer incomingBanner={view} />));
    expect(banner()).not.toBeNull();
  });
});

describe('un seul secours pendant une sonnerie en bannière (#25902)', () => {
  const rescues = (): number => document.querySelectorAll('[data-call-rescue]').length;
  const slowScreen = () => incomingBannerView({ loadBanner: () => new Promise<BannerModule>(() => {}), loadCatalog: () => Promise.resolve() });
  const failedScreen = () => incomingBannerView({ loadBanner: () => Promise.reject(new Error('chunk indisponible')), loadCatalog: () => Promise.resolve() });
  const paintedBanner = () => incomingBannerView({ loadBanner: realBanner, loadCatalog: () => loadCallControlsCatalog('fr') });

  test('bannière peinte et écran en retard : aucun secours', async () => {
    await stage({ screen: slowScreen(), incomingBanner: paintedBanner(), bannerLateAfterMs: 5 });
    await settle(1100);
    expect(banner()).not.toBeNull();
    expect(rescues()).toBe(0);
  });

  test('bannière et écran en échec : un seul secours, qui refuse', async () => {
    await stage({ screen: failedScreen(), incomingBanner: failedScreen(), bannerLateAfterMs: 5 });
    await settle(1100);
    expect(rescues()).toBe(1);
    const button = rescue();
    expect(button?.getAttribute('aria-label')).toBe('Refuser');
    await act(async () => button?.click());
    await settle();
    expect(pressed).toEqual(['hangup']);
  });

  test('décroché avec l’écran en retard : le secours de l’écran dit « Raccrocher »', async () => {
    await stage({ screen: failedScreen(), incomingBanner: paintedBanner() });
    expect(rescues()).toBe(0);
    await act(async () => {
      const call = callStore.getState().call as ActiveCall;
      callStore.setState({ call: { ...call, phase: { kind: 'connecting' } } as unknown as ActiveCall });
    });
    await settle();
    expect(rescues()).toBe(1);
    expect(rescue()?.getAttribute('aria-label')).toBe('Raccrocher');
  });

  test('décroché pendant que l’écran est encore EN VOL : « Raccrocher » paraît à l’expiration du délai', async () => {
    await stage({ screen: slowScreen(), incomingBanner: paintedBanner() });
    await settle(1100);
    expect(rescues()).toBe(0);
    await act(async () => {
      const call = callStore.getState().call as ActiveCall;
      callStore.setState({ call: { ...call, phase: { kind: 'connecting' } } as unknown as ActiveCall });
    });
    await settle();
    expect(rescues()).toBe(1);
    expect(rescue()?.getAttribute('aria-label')).toBe('Raccrocher');
  });

  test('le secours parle la langue de l’interface, catalogue chargé ou non', async () => {
    const before = document.documentElement.lang;
    document.documentElement.lang = 'de';
    try {
      await stage({ screen: failedScreen(), incomingBanner: failedScreen(), bannerLateAfterMs: 5 });
      await settle(1100);
      expect(rescues()).toBe(1);
      expect(rescue()?.getAttribute('aria-label')).toBe('Ablehnen');
      expect(rescue()?.textContent).toBe('Ablehnen');
    } finally {
      document.documentElement.lang = before;
    }
  });
});
