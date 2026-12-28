import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { RAIL_CELL, RAILS_BESIDE_PILL_WIDTH, RAILS_PILL_CLEARANCE, RAILS_TOP, railLength, railsClearance } from '@/lib/calls/call-rails-clearance';
import { callViewport, DEFAULT_SELF_TILE, RAIL_YIELD, SELF_TILE_MARGIN, selfTileFootprint, selfTileStore, setSelfTileCorner, type SelfTileCorner } from '@/lib/calls/call-self-tile';
import type { ActiveCall, CallMember } from '@/lib/calls/call-store';
import { loadModeMotion } from '@/lib/calls/use-mode-motion';
import { loadCallControlsCatalog } from '@/lib/i18n-call-controls-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CallScreen } from './call-screen';
import { duoCornerView } from './call-stage';
import { STOW_REDUCED_MS } from '@/lib/calls/call-pill-motion';

/**
 * **LE RAIL « L'APPEL » NE RECOUVRE PLUS MA VIGNETTE** (#17327, #17429) — la
 * planche P2 pose ma vignette en haut à droite, au-dessus du rail. Le `(…)`
 * ouvert en duo vidéo, le rail du côté de ma vignette se décale (sous elle, au-
 * dessus d'elle en coin bas, ou à côté d'elle) ; l'autre rail ne bouge pas, et
 * sans vignette rien ne bouge. La géométrie est celle de `call-rails-clearance.ts`.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const camera = { kind: 'video', readyState: 'live', getCapabilities: () => ({}), getSettings: () => ({}), applyConstraints: async () => undefined };

/* Une piste vivante, sur le prototype de `MediaStream` que le DOM du témoin fournit : `srcObject` ne prend rien d'autre. */
const stream = (): MediaStream => Object.assign(Object.create(MediaStream.prototype) as MediaStream, { getVideoTracks: () => [camera], getAudioTracks: () => [], getTracks: () => [camera] });

const member = (overrides: Partial<CallMember> = {}): CallMember => ({ userId: 'u-peer', name: 'Awa', avatar: null, micMuted: false, cameraOn: true, screenSharing: false, weakNetwork: false, capturing: false, link: 'connected', ...overrides });

const call = (overrides: Partial<ActiveCall> = {}): ActiveCall => ({
  callId: 'call-rails-tile',
  conversationId: 'c-1',
  media: 'video',
  direction: 'outgoing',
  isGroup: false,
  title: 'Awa',
  avatar: null,
  callerName: null,
  phase: { kind: 'connected' },
  connectedAt: 0,
  endedDurationSec: null,
  micMuted: false,
  cameraOn: true,
  facing: 'user',
  screenSharing: false,
  members: { 'u-peer': member() },
  display: 'full',
  localStream: null,
  remoteStreams: {},
  captions: [],
  captionsMode: 'off',
  captionPeers: [],
  preview: null,
  previewed: false,
  transcription: 'idle',
  initiatorId: null,
  invitedBy: null,
  quality: null,
  ...overrides,
});

beforeAll(async () => {
  await loadCallControlsCatalog('fr');
  renderToStaticMarkup(<CallScreen call={call({ cameraOn: false, members: { 'u-peer': member({ cameraOn: false }) } })} canShare initiallyExpanded />);
  await import('./call-control-actions');
  await import('./call-rails');
  /* Ma vignette du coin vit dans son chunk (#17982) : l'écran ne la peint qu'une fois chargée, comme l'appel qui sonne la précharge. */
  await duoCornerView.load();
  await new Promise((resolve) => setTimeout(resolve, 0));
  /* Le cadre des rails arrivé, un second rendu amorce le contenu d'un rail, qu'il charge à son tour. */
  renderToStaticMarkup(<CallScreen call={call({ cameraOn: false, members: { 'u-peer': member({ cameraOn: false }) } })} canShare initiallyExpanded />);
  await new Promise((resolve) => setTimeout(resolve, 0));
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => selfTileStore.setState({ callId: null, scale: DEFAULT_SELF_TILE, corner: 'top-right' }));

const mount = (overrides: Partial<ActiveCall> = {}) => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(<CallScreen call={call({ localStream: stream(), remoteStreams: { 'u-peer': stream() }, ...overrides })} canShare initiallyExpanded />));
  const side = (name: 'leading' | 'trailing') => host.querySelector<HTMLElement>(`[data-call-rails] > [data-call-rail-slot="${name}"]`);
  const done = () => {
    act(() => root.unmount());
    host.remove();
  };
  return { host, side, done };
};

/** Ce que la loi demande pour ma vignette dans ce coin, à l'écran du témoin : « Mon image » porte Caméra, Retourner et Écran, « L'appel » ses six actions et le PiP absent. */
const expected = (corner: SelfTileCorner, counts: { readonly leading: number; readonly trailing: number }) => {
  const viewport = callViewport();
  const tile = selfTileFootprint({ layout: 'video-duo', cameraOn: true, swapped: false, framed: false, immersive: false, corner, scale: DEFAULT_SELF_TILE, viewport, topInset: 0 });
  return railsClearance({ tile, viewport, rtl: false, lengths: { leading: railLength(counts.leading), trailing: railLength(counts.trailing) } });
};

const railCount = (host: HTMLElement, family: 'mine' | 'call') => host.querySelectorAll(`[data-call-rail="${family}"] button`).length;

describe('CallScreen — les rails du duo laissent ma vignette visible (#17429)', () => {
  /* Debout (P2) : couchée, la fenêtre fait céder le coin à ma vignette (L2.8), et aucun rail ne bouge. */
  const real = { width: 0, height: 0 };
  const size = (width: number, height: number) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
    Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: height });
  };
  beforeEach(() => {
    Object.assign(real, { width: window.innerWidth, height: window.innerHeight });
    size(390, 844);
  });
  afterEach(() => size(real.width, real.height));

  test('ma vignette en haut à droite : le rail « l’appel » se pose SOUS elle, « mon image » ne bouge pas', () => {
    const view = mount();
    const counts = { leading: railCount(view.host, 'mine'), trailing: railCount(view.host, 'call') };
    expect(counts.trailing).toBeGreaterThan(0);
    const clearance = expected('top-right', counts);
    expect(clearance.trailing.top).toBeGreaterThan(0);
    expect(view.side('trailing')?.style.paddingTop).toBe(`${clearance.trailing.top}px`);
    expect(view.side('leading')?.style.paddingTop ?? '').toBe('');
    expect(view.side('leading')?.style.paddingBottom ?? '').toBe('');
    view.done();
  });

  test('glissée en bas à gauche, ma vignette décale le rail « mon image » au-dessus d’elle, « l’appel » revient au centre', () => {
    setSelfTileCorner('call-rails-tile', 'bottom-left');
    const view = mount();
    const counts = { leading: railCount(view.host, 'mine'), trailing: railCount(view.host, 'call') };
    const clearance = expected('bottom-left', counts);
    expect(clearance.leading.bottom).toBeGreaterThan(0);
    expect(view.side('leading')?.style.paddingBottom).toBe(`${clearance.leading.bottom}px`);
    expect(view.side('trailing')?.style.paddingTop ?? '').toBe('');
    view.done();
  });

  test('la zone des rails est celle que la loi mesure : 3,5 rem sous la zone sûre, 7 rem au-dessus d’elle, jusqu’en bas dès 35 rem', () => {
    const view = mount();
    const zone = view.host.querySelector('[data-call-rails]')?.className ?? '';
    expect(zone).toContain(`top-${RAILS_TOP / 4}`);
    expect(zone).toContain(`bottom-[${RAILS_PILL_CLEARANCE / 16}rem]`);
    expect(zone).toContain(`min-[${RAILS_BESIDE_PILL_WIDTH / 16}rem]:bottom-0`);
    view.done();
  });

  test('caméra coupée et l’autre sans image : aucune vignette, aucun rail ne bouge', () => {
    const view = mount({ cameraOn: false, members: { 'u-peer': member({ cameraOn: false }) }, remoteStreams: {} });
    expect(view.side('trailing')).not.toBeNull();
    expect(view.side('trailing')?.style.paddingTop ?? '').toBe('');
    expect(view.side('leading')?.style.paddingBottom ?? '').toBe('');
    view.done();
  });
});

describe('CallScreen — (…) nomme ce qu’il ouvre, à deux aussi', () => {
  test('aria-controls du (…) désigne les rails qu’il fait sortir', () => {
    const view = mount();
    const more = view.host.querySelector('[data-call-more]');
    expect(more?.getAttribute('aria-expanded')).toBe('true');
    const target = view.host.querySelector(`[id="${more?.getAttribute('aria-controls') ?? ''}"]`);
    expect(target).not.toBeNull();
    expect(target?.querySelectorAll('[data-call-rail]').length).toBe(2);
    view.done();
  });
});

describe('CallScreen — un rail qui défile s’efface en fondu à ses deux bords (facture #17406)', () => {
  test('le verre du rail reste entier ; ce qui défile dedans s’estompe en haut comme en bas, au-delà de ses 8 px de bord', () => {
    const view = mount();
    for (const family of ['mine', 'call']) {
      const rail = view.host.querySelector<HTMLElement>(`[data-call-rail="${family}"]`);
      expect(rail?.className).toContain('glass-call');
      expect(rail?.style.maskImage ?? '').toBe('');
      const scroller = rail?.querySelector<HTMLElement>('[data-call-rail-scroll]');
      expect(scroller?.className).toContain('overflow-y-auto');
      expect(scroller?.className).toContain('p-2');
      expect(scroller?.style.maskImage).toBe('linear-gradient(to bottom, transparent, #000 8px, #000 calc(100% - 8px), transparent)');
      expect(scroller?.querySelectorAll('button').length).toBeGreaterThan(0);
    }
    view.done();
  });
});

describe('CallScreen — la légende d’un bouton de rail tient dans sa cellule (#24247, `cellWidth` d’iOS)', () => {
  test('chaque bouton du rail prend la cellule de 64, et sa légende ne déborde jamais de cette cellule', () => {
    const view = mount();
    for (const family of ['mine', 'call']) {
      const scroller = view.host.querySelector<HTMLElement>(`[data-call-rail="${family}"] [data-call-rail-scroll]`);
      expect(scroller?.className).toContain(`[&>*]:w-${RAIL_CELL / 4}`);
      expect(scroller?.className).toContain('[&_[data-call-caption]]:max-w-full');
      expect(scroller?.querySelectorAll('[data-call-caption]').length).toBe(scroller?.querySelectorAll('button').length);
    }
    view.done();
  });
});

describe('CallScreen — tourner l’écran replace le rail (#17429)', () => {
  const resize = (width: number, height: number) =>
    act(() => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
      Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: height });
      window.dispatchEvent(new Event('resize'));
    });

  test('L2.8 (#17965) — du portrait au paysage, le rail « l’appel » quitte le dessous de ma vignette pour son bord, et ma vignette lui cède le coin ; (…) rangé, elle y revient', () => {
    const real = { width: window.innerWidth, height: window.innerHeight };
    resize(390, 844);
    const view = mount();
    const counts = { leading: railCount(view.host, 'mine'), trailing: railCount(view.host, 'call') };
    expect(view.side('trailing')?.style.paddingTop).toBe(`${expected('top-right', counts).trailing.top}px`);
    const frame = () => view.host.querySelector<HTMLElement>('[data-call-corner-frame]');
    expect(frame()?.style.left).toBe(`calc(100% - env(safe-area-inset-right) - ${SELF_TILE_MARGIN + 112}px)`);
    resize(568, 240);
    const turned = selfTileFootprint({ layout: 'video-duo', cameraOn: true, swapped: false, framed: false, immersive: false, corner: 'top-right', scale: DEFAULT_SELF_TILE, viewport: { width: 568, height: 240 }, topInset: 0 });
    expect(view.side('trailing')?.style.paddingTop ?? '').toBe('');
    expect(view.side('trailing')?.style.paddingInlineEnd ?? '').toBe('');
    expect(frame()?.style.height).toBe(`${turned?.height}px`);
    expect(frame()?.style.left).toBe(`calc(100% - env(safe-area-inset-right) - ${SELF_TILE_MARGIN + (turned?.width ?? 0) + RAIL_YIELD}px)`);
    act(() => (view.host.querySelector('[data-call-more]') as HTMLElement).click());
    expect(frame()?.style.left).toBe(`calc(100% - env(safe-area-inset-right) - ${SELF_TILE_MARGIN + (turned?.width ?? 0)}px)`);
    view.done();
    resize(real.width, real.height);
  });
});

describe('CallScreen — sous « Réduire les animations », les rails entrent et sortent en fondu, et répondent jusqu’au bout (#17643)', () => {
  const proto = (): { animate?: unknown } => HTMLElement.prototype as unknown as { animate?: unknown };
  const played: Array<{ rail: string | null; keyframes: Keyframe[]; duration: unknown }> = [];
  let before: PropertyDescriptor | undefined;
  let media: PropertyDescriptor | undefined;

  beforeAll(async () => {
    await loadModeMotion();
  });
  beforeEach(() => {
    before = Object.getOwnPropertyDescriptor(proto(), 'animate');
    media = Object.getOwnPropertyDescriptor(window, 'matchMedia');
    played.length = 0;
    Object.defineProperty(proto(), 'animate', {
      configurable: true,
      writable: true,
      value: function (this: HTMLElement, keyframes: Keyframe[], options: { duration: number }) {
        played.push({ rail: this.getAttribute('data-call-rail-side'), keyframes, duration: options.duration });
        return { cancel: () => undefined, finished: Promise.resolve(), onfinish: null };
      },
    });
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: true }) });
  });
  afterEach(() => {
    if (before === undefined) Reflect.deleteProperty(proto(), 'animate');
    else Object.defineProperty(proto(), 'animate', before);
    if (media === undefined) Reflect.deleteProperty(window, 'matchMedia');
    else Object.defineProperty(window, 'matchMedia', media);
  });

  const fades = () => played.filter((entry) => entry.rail !== null);

  test('ranger (…) joue, sur chaque rail, un fondu court d’opacité seule — la règle générale qui coupe les transitions CSS ne l’éteint pas', async () => {
    const view = mount();
    played.length = 0;
    act(() => (view.host.querySelector('[data-call-more]') as HTMLElement).click());
    expect(fades().map((entry) => [entry.rail, entry.duration, entry.keyframes.map((frame) => frame.opacity)])).toEqual([
      ['leading', STOW_REDUCED_MS, [1, 0]],
      ['trailing', STOW_REDUCED_MS, [1, 0]],
    ]);
    expect(fades().every((entry) => entry.keyframes.every((frame) => frame.transform === undefined))).toBe(true);
    view.done();
  });

  test('rouvrir (…) les ramène par le fondu inverse, toujours sans déplacement', async () => {
    const view = mount();
    act(() => (view.host.querySelector('[data-call-more]') as HTMLElement).click());
    played.length = 0;
    act(() => (view.host.querySelector('[data-call-more]') as HTMLElement).click());
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    });
    expect(fades().map((entry) => [entry.rail, entry.duration, entry.keyframes.map((frame) => frame.opacity)])).toEqual([
      ['leading', STOW_REDUCED_MS, [0, 1]],
      ['trailing', STOW_REDUCED_MS, [0, 1]],
    ]);
    expect(fades().every((entry) => entry.keyframes.every((frame) => frame.transform === undefined))).toBe(true);
    view.done();
  });

  test('un bouton touché pendant la sortie du rail répond : « Réagir » ouvre ses réactions', async () => {
    const view = mount();
    act(() => (view.host.querySelector('[data-call-more]') as HTMLElement).click());
    const react = view.host.querySelector<HTMLElement>('[data-call-rail-side="trailing"] [data-call-control="react"]');
    expect(react).not.toBeNull();
    expect(react?.closest('[inert], [aria-hidden="true"]')).toBeNull();
    expect(view.host.querySelector('[data-call-rail-side="trailing"] [data-call-control="journal"]')).toBeNull();
    await act(async () => {
      react?.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(view.host.querySelector('[data-call-screen]')?.getAttribute('data-call-layer')).toBe('panel');
    view.done();
  });
});

describe('CallScreen — colonne du journal ouverte (W1), le rail de fin longe ma vignette sans compter la colonne deux fois (W1.5, #17918)', () => {
  const resize = (width: number, height: number) =>
    act(() => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
      Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: height });
      window.dispatchEvent(new Event('resize'));
    });

  test('L2.8 — grand écran couché, journal en colonne, (…) ouvert : le rail « l’appel » reste au bord de la scène réduite, ma vignette lui cède le coin', async () => {
    const real = { width: window.innerWidth, height: window.innerHeight };
    resize(1400, 240);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(<CallScreen call={call({ localStream: stream(), remoteStreams: { 'u-peer': stream() }, captionsMode: 'translated' })} canShare wide />));
    await act(async () => {
      await import('./call-captions-panel');
    });
    act(() => host.querySelector<HTMLElement>('[data-call-control-pill] [data-call-captions-journal]')?.click());
    await act(async () => {});
    if (host.querySelector('[data-call-more]')?.getAttribute('aria-expanded') !== 'true') act(() => host.querySelector<HTMLElement>('[data-call-more]')?.click());
    await act(async () => {});
    expect(host.querySelector('[data-call-screen]')?.getAttribute('data-call-journal-dock')).toBe('column');
    const frame = host.querySelector<HTMLElement>('[data-call-corner-frame]');
    const trailing = host.querySelector<HTMLElement>('[data-call-rails] > [data-call-rail-slot="trailing"]');
    expect(trailing?.style.paddingTop ?? '').toBe('');
    expect(trailing?.style.paddingInlineEnd ?? '').toBe('');
    expect(frame?.style.left).toContain(`${SELF_TILE_MARGIN + Number.parseFloat(frame?.style.width ?? '0') + RAIL_YIELD}px`);
    act(() => root.unmount());
    host.remove();
    resize(real.width, real.height);
  });
});
