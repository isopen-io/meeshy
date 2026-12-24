import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { callActions } from '@/lib/calls/call-actions';
import { bannerHandoffStore, releaseBannerHold, takeForm } from '@/lib/calls/call-bubble-handoff';
import { callStore, forgetIncomingForm, incomingFormOf, type ActiveCall } from '@/lib/calls/call-store';
import { loadCallControlsCatalog } from '@/lib/i18n-call-controls-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { patchPrototype } from '@/test-support/prototype-patch';

import { CallBubble } from './call-bubble';
import CallStageLayer, { incomingBannerView } from './call-stage-layer';

/**
 * **DÉCROCHÉE PAR LE BOUTON VERT, LA BANNIÈRE DEVIENT LA FORME RÉDUITE** (#24401, `CallBannerAnswerMorph` d'iOS) :
 * elle laisse son cadre à la vignette (vidéo) ou au bandeau (audio), et sa carte reste, muette, tant que la forme
 * n'est pas partie de lui ; son verre s'efface alors en fondu.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const ringing = (overrides: Partial<ActiveCall> = {}): ActiveCall => ({
  callId: 'call-releve',
  conversationId: 'c-1',
  media: 'video',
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
  ...overrides,
});

const saved = { ...callActions };
let host: HTMLDivElement;
let root: Root;
let rendre: () => void = () => undefined;

const RECT = { left: 12, top: 8, width: 366, height: 220, right: 378, bottom: 228, x: 12, y: 8, toJSON: () => ({}) } as DOMRect;

/** Ce que le moteur fait au décroché : la phase part en connexion, puis l'appel prend sa forme réduite. */
const engine = {
  accept: (): void => callStore.setState((state) => ({ call: state.call === null ? null : { ...state.call, phase: { kind: 'connecting' } } })),
  collapse: (): void => callStore.setState((state) => ({ call: state.call === null ? null : { ...state.call, display: 'bubble' } })),
  minimize: (): void => callStore.setState((state) => ({ call: state.call === null ? null : { ...state.call, display: 'pill' } })),
  dock: (): void => callStore.setState((state) => ({ call: state.call === null ? null : { ...state.call, display: 'pill' } })),
};

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadCallControlsCatalog('fr'), import('./call-incoming-banner')]);
});

afterAll(async () => {
  bannerHandoffStore.setState(bannerHandoffStore.getInitialState());
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const fades: Keyframe[][] = [];

beforeEach(() => {
  fades.length = 0;
  Object.assign(callActions, engine);
  const rect = patchPrototype(HTMLElement.prototype, 'getBoundingClientRect', { configurable: true, value: () => RECT });
  const animate = patchPrototype(HTMLElement.prototype, 'animate', {
    configurable: true,
    value: (frames: Keyframe[]) => (fades.push(frames), { finished: new Promise(() => undefined), cancel: () => undefined }),
  });
  rendre = () => {
    animate();
    rect();
  };
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  rendre();
  Object.assign(callActions, saved);
  releaseBannerHold();
  takeForm('bubble');
  takeForm('pill');
  forgetIncomingForm();
  callStore.setState({ call: null });
});

const banner = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-call-banner]');

const ringAndShow = async (call: ActiveCall): Promise<void> => {
  incomingFormOf(call, true);
  callStore.setState({ call });
  const view = incomingBannerView({ loadBanner: () => import('./call-incoming-banner') });
  await act(async () => root.render(<CallStageLayer incomingBanner={view} />));
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
};

const answer = async (): Promise<void> => {
  await act(async () => document.querySelector<HTMLButtonElement>('[data-call-incoming-accept]')?.click());
};

describe('décrocher depuis la bannière (#24401)', () => {
  test('vidéo : la vignette reçoit le cadre de la bannière, une seule fois', async () => {
    await ringAndShow(ringing());
    Object.assign(callActions, { collapse: () => undefined });
    await answer();
    expect(takeForm('bubble', Date.now(), 'call-releve')).toEqual({ left: 12, top: 8, width: 366, height: 220 });
    expect(takeForm('bubble', Date.now(), 'call-releve')).toBeNull();
  });

  test('audio : la bannière se retire sans relève, comme sur iOS (`answersInVideo`) — le bandeau paraît à sa place', async () => {
    await ringAndShow(ringing({ media: 'audio' }));
    Object.assign(callActions, { dock: () => undefined });
    await answer();
    expect(takeForm('pill', Date.now(), 'call-releve')).toBeNull();
    expect(bannerHandoffStore.getState().held).toBeNull();
    expect(banner()).toBeNull();
  });

  test('vidéo décrochée caméra coupée (#26271) : ni relève ni carte retenue, l’appel part au bandeau', async () => {
    await ringAndShow(ringing());
    await act(async () => document.querySelector<HTMLButtonElement>('[data-call-banner-control="camera"]')?.click());
    await answer();
    expect(takeForm('bubble', Date.now(), 'call-releve')).toBeNull();
    expect(bannerHandoffStore.getState().held).toBeNull();
    expect(callStore.getState().call?.display).toBe('pill');
    expect(banner()).toBeNull();
  });

  test('le cadre d’un appel remplacé entre-temps est périmé : rien ne part de lui', async () => {
    await ringAndShow(ringing());
    Object.assign(callActions, { collapse: () => undefined });
    await answer();
    expect(takeForm('bubble', Date.now(), 'call-suivant')).toBeNull();
    expect(takeForm('bubble', Date.now(), 'call-releve')).toBeNull();
  });

  test('la carte reste, muette, tant que la forme n’est pas partie de son cadre', async () => {
    await ringAndShow(ringing());
    Object.assign(callActions, { collapse: () => callStore.setState((state) => ({ call: state.call === null ? null : { ...state.call, display: 'bubble' } })) });
    await act(async () => bannerHandoffStore.setState(bannerHandoffStore.getInitialState()));
    await answer();
    expect(banner()).not.toBeNull();
    expect(banner()?.closest('[data-call-banner-frame]')?.hasAttribute('inert')).toBe(true);
    await act(async () => releaseBannerHold());
    expect(banner()).toBeNull();
  });

  test('la forme posée, le verre de la carte s’efface en fondu et ses contrôles ne se montrent plus', async () => {
    await ringAndShow(ringing());
    await answer();
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 40))));
    expect(document.querySelector('[data-call-banner-handed]')).not.toBeNull();
    expect(fades.some((frames) => JSON.stringify(frames) === JSON.stringify([{ opacity: 1 }, { opacity: 0 }]))).toBe(true);
  });

  test('un fondu interrompu rend la carte : rien ne la retient au-delà de la relève', async () => {
    await ringAndShow(ringing());
    const cut = patchPrototype(HTMLElement.prototype, 'animate', {
      configurable: true,
      value: () => {
        const finished = Promise.reject(new DOMException('cancelled', 'AbortError'));
        finished.catch(() => undefined);
        return { finished, cancel: () => undefined };
      },
    });
    try {
      await answer();
      await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 40))));
      expect(bannerHandoffStore.getState().held).toBeNull();
      expect(banner()).toBeNull();
    } finally {
      cut();
    }
  });

  test('l’appel fini avant que la forme paraisse : la carte se démonte', async () => {
    await ringAndShow(ringing());
    Object.assign(callActions, { collapse: () => undefined });
    await answer();
    await act(async () => callStore.setState((state) => ({ call: state.call === null ? null : { ...state.call, phase: { kind: 'ended' } as ActiveCall['phase'] } })));
    expect(banner()).toBeNull();
  });
});

describe('la vignette qui arrive n’est jamais vide (#24401)', () => {
  test('l’avatar tient la place jusqu’à la première image de l’autre', async () => {
    const stream = { getVideoTracks: () => [{ readyState: 'live' }], getTracks: () => [], getAudioTracks: () => [] } as unknown as MediaStream;
    const sink = patchPrototype(HTMLMediaElement.prototype, 'srcObject', { configurable: true, get: () => null, set: () => undefined });
    const call = ringing({
      phase: { kind: 'connected' },
      display: 'bubble',
      members: { 'u-a': { userId: 'u-a', name: 'Awa', avatar: null, micMuted: false, cameraOn: true, screenSharing: false, weakNetwork: false, capturing: false, link: 'connected' } },
      remoteStreams: { 'u-a': stream },
    });
    await act(async () => root.render(<CallBubble call={call} />));
    const body = (): HTMLElement => host.querySelector<HTMLElement>('[data-call-bubble-body]') as HTMLElement;
    const video = (): HTMLVideoElement => body().querySelector('video') as HTMLVideoElement;
    expect(body().textContent).toContain('AN');
    expect(video().className).toContain('opacity-0');
    await act(async () => void video().dispatchEvent(new Event('loadeddata')));
    expect(body().textContent).not.toContain('AN');
    expect(video().className).not.toContain('opacity-0');
    sink();
  });

  test('la caméra de l’autre coupée puis rallumée : l’avatar revient jusqu’à sa nouvelle première image', async () => {
    const stream = { getVideoTracks: () => [{ readyState: 'live' }], getTracks: () => [], getAudioTracks: () => [] } as unknown as MediaStream;
    const sink = patchPrototype(HTMLMediaElement.prototype, 'srcObject', { configurable: true, get: () => null, set: () => undefined });
    const member = { userId: 'u-a', name: 'Awa', avatar: null, micMuted: false, cameraOn: true, screenSharing: false, weakNetwork: false, capturing: false, link: 'connected' } as const;
    const withCamera = (cameraOn: boolean): ActiveCall => ringing({ phase: { kind: 'connected' }, display: 'bubble', members: { 'u-a': { ...member, cameraOn } }, remoteStreams: { 'u-a': stream } });
    try {
      await act(async () => root.render(<CallBubble call={withCamera(true)} />));
      const body = (): HTMLElement => host.querySelector<HTMLElement>('[data-call-bubble-body]') as HTMLElement;
      await act(async () => void body().querySelector('video')?.dispatchEvent(new Event('loadeddata')));
      expect(body().textContent).not.toContain('AN');
      await act(async () => root.render(<CallBubble call={withCamera(false)} />));
      await act(async () => root.render(<CallBubble call={withCamera(true)} />));
      expect(body().textContent).toContain('AN');
      expect(body().querySelector('video')?.className).toContain('opacity-0');
    } finally {
      sink();
    }
  });
});
