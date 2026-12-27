import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { callActions } from '@/lib/calls/call-actions';
import { takeBanner } from '@/lib/calls/call-bubble-handoff';
import { forgetIncomingForm, incomingChoiceOf, incomingFormOf } from '@/lib/calls/call-store';
import { callStore, type ActiveCall } from '@/lib/calls/call-store';
import { loadCallControlsCatalog } from '@/lib/i18n-call-controls-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { patchGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { patchPrototype } from '@/test-support/prototype-patch';

import CallIncomingBanner from './call-incoming-banner';
import CallStageLayer from './call-stage-layer';

/**
 * **LA GRANDE BANNIÈRE D'UN APPEL ENTRANT AU PREMIER PLAN** (#23184, jumelle de `CallInAppBannerView.swift`) :
 * qui appelle, les contrôles de la phase entrante, et un glissé qui RANGE sans jamais couper l'appel.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const ringing = (overrides: Partial<ActiveCall> = {}): ActiveCall => ({
  callId: 'call-1',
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
  ...overrides,
});

type Said = { readonly name: string; readonly args: readonly unknown[] };
const said: Said[] = [];
const names = (): string[] => said.map((entry) => entry.name);
const saved = { ...callActions };
let host: HTMLDivElement;
let root: Root;

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadCallControlsCatalog('fr')]);
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

beforeEach(() => {
  said.length = 0;
  for (const key of ['accept', 'decline', 'hangup', 'minimize', 'dock', 'collapse', 'expand', 'toggleMic'] as const) {
    (callActions as Record<string, unknown>)[key] = (...args: unknown[]) => void said.push({ name: key, args });
  }
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  Object.assign(callActions, saved);
  forgetIncomingForm();
  callStore.setState({ call: null });
});

const mount = (call: ActiveCall): void => void act(() => root.render(<CallIncomingBanner call={call} />));
const control = (name: string): HTMLButtonElement => host.querySelector<HTMLButtonElement>(`[data-call-banner-control="${name}"]`) as HTMLButtonElement;
const controlsShown = (): string[] => [...host.querySelectorAll('[data-call-banner-control]')].map((element) => element.getAttribute('data-call-banner-control') ?? '');

const pointer = (type: string, clientY: number, timeStamp: number): Event => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, { clientY: { value: clientY }, pointerId: { value: 1 }, timeStamp: { value: timeStamp } });
  return event;
};

/** Un glissé de la poignée : du point 0 à `dy`, en `ms` millisecondes. */
const drag = (dy: number, ms = 400): void => {
  const handle = host.querySelector('[data-call-banner-handle]') as HTMLElement;
  act(() => void handle.dispatchEvent(pointer('pointerdown', 300, 0)));
  act(() => void handle.dispatchEvent(pointer('pointermove', 300 + dy, ms - 16)));
  act(() => void handle.dispatchEvent(pointer('pointerup', 300 + dy, ms)));
};

describe('ce que la bannière dit et porte', () => {
  test('une boîte d’alerte nommée : l’état et l’appelant, avec sa poignée et son indice', () => {
    mount(ringing());
    const banner = host.querySelector('[data-call-banner]') as HTMLElement;
    expect(banner.getAttribute('role')).toBe('alertdialog');
    expect(banner.getAttribute('aria-label')).toBe('Appel entrant — Awa Ndiaye');
    expect(host.querySelector('[data-call-banner-name]')?.textContent).toBe('Awa Ndiaye');
    expect(host.querySelector('[data-call-banner-status]')?.textContent).toBe('Appel entrant');
    expect((host.querySelector('#call-banner-hint') as HTMLElement).textContent).toContain('ranger');
  });

  test('un appel vidéo porte micro, caméra, filtre, message, refuser, répondre — dans cet ordre, ', () => {
    mount(ringing({ media: 'video' }));
    expect(controlsShown()).toEqual(['microphone', 'camera', 'filter', 'message', 'decline', 'answer']);
    expect(host.querySelector('[data-call-banner-status]')?.textContent).toBe('Appel vidéo entrant');
  });

  test('un appel vocal n’a ni caméra ni filtre (aucune isolation de la voix à régler dans un navigateur)', () => {
    mount(ringing());
    expect(controlsShown()).toEqual(['microphone', 'message', 'decline', 'answer']);
  });

  test('un appel de groupe dit qui appelle', () => {
    mount(ringing({ isGroup: true, title: 'Famille', callerName: 'Awa' }));
    expect(host.querySelector('[data-call-banner-status]')?.textContent).toBe('Awa appelle le groupe');
  });

  test('le micro et la caméra sont des CHOIX locaux : rien ne part avant la réponse', () => {
    mount(ringing({ media: 'video' }));
    act(() => control('microphone').click());
    act(() => control('camera').click());
    expect(control('microphone').getAttribute('aria-pressed')).toBe('true');
    expect(names()).toEqual([]);
    act(() => control('answer').click());
    expect(said[0]?.name).toBe('accept');
    expect(said[0]?.args[0]).toEqual({ micMuted: true, audioOnly: true });
  });
});

describe('le micro coupé sur la pastille de la sonnerie rangée (#25889)', () => {
  test('la bannière rouverte l’affiche coupé et répond muet, sans que le toucher du micro soit nécessaire', () => {
    mount(ringing({ micMuted: true }));
    expect(control('microphone').getAttribute('aria-pressed')).toBe('true');
    act(() => control('answer').click());
    expect(said[0]?.args[0]).toMatchObject({ micMuted: true });
  });

  test('le micro coupé sur la bannière puis rangée : la pastille le reçoit avant de paraître, un seul choix', () => {
    mount(ringing());
    act(() => control('microphone').click());
    drag(-60);
    expect(names()).toEqual(['toggleMic', 'minimize']);
  });

  test('rangée sans changer le micro : la pastille garde le choix qu’elle portait, rien n’est rebasculé', () => {
    mount(ringing({ micMuted: true }));
    drag(-60);
    expect(names()).toEqual(['minimize']);
  });
});

describe('répondre depuis la bannière réduit l’appel', () => {
  test('audio ⇒ bandeau', () => {
    mount(ringing());
    act(() => control('answer').click());
    expect(names()).toEqual(['accept', 'dock']);
  });

  test('vidéo ⇒ vignette', () => {
    mount(ringing({ media: 'video' }));
    act(() => control('answer').click());
    expect(names()).toEqual(['accept', 'collapse']);
  });

  test('vidéo décrochée caméra coupée ⇒ bandeau (#26271) : la forme suit ce que j’émets, pas le type annoncé', () => {
    mount(ringing({ media: 'video' }));
    act(() => control('camera').click());
    act(() => control('answer').click());
    expect(names()).toEqual(['accept', 'dock']);
    expect(said[0]?.args[0]).toMatchObject({ audioOnly: true });
  });

  test('vidéo, caméra déjà refusée au navigateur ⇒ bandeau, comme iOS et Android', async () => {
    const before = Object.getOwnPropertyDescriptor(navigator, 'permissions');
    Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: async () => ({ state: 'denied' }) } });
    try {
      mount(ringing({ media: 'video' }));
      await act(async () => {});
      act(() => control('answer').click());
      expect(names()).toEqual(['accept', 'dock']);
    } finally {
      if (before === undefined) delete (navigator as { permissions?: unknown }).permissions;
      else Object.defineProperty(navigator, 'permissions', before);
    }
  });

  test('sous une modale qui couvre l’écran (#25914), l’appel décroché reste en plein écran : rien ne le réduit sous elle', () => {
    for (const media of ['audio', 'video'] as const) {
      said.length = 0;
      act(() => root.render(<CallIncomingBanner key={media} call={ringing({ media })} screenCovered={() => true} />));
      act(() => control('answer').click());
      expect(names()).toEqual(['accept']);
    }
  });

  test('Refuser refuse, sans rien réduire ; un second toucher ne refait rien', () => {
    mount(ringing());
    act(() => control('decline').click());
    act(() => control('answer').click());
    expect(names()).toEqual(['decline']);
  });
});

describe('toucher l’aperçu ouvre le plein écran sans décrocher (#26272, `actions.expand` d’iOS)', () => {
  const expand = (): HTMLButtonElement => host.querySelector('[data-call-banner-expand]') as HTMLButtonElement;

  test('un bouton nommé « Plein écran », atteignable au clavier, qui enveloppe l’aperçu (76 × 104, bien au-delà de 44 px)', () => {
    mount(ringing());
    const button = expand();
    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('type')).toBe('button');
    expect(button.getAttribute('aria-label')).toBe('Plein écran');
    expect(button.getAttribute('tabindex')).toBeNull();
    expect(button.querySelector('[data-call-banner-preview]')?.getAttribute('aria-hidden')).toBe('true');
    expect((button.querySelector('[data-call-banner-preview]') as HTMLElement).style.width).toBe('76px');
  });

  test('il n’est ni Décrocher ni Refuser : rien n’est accepté ni refusé, l’appel sonne encore, en plein écran', () => {
    const call = ringing();
    incomingFormOf(call, true);
    callStore.setState({ call });
    mount(call);
    act(() => expand().click());
    expect(names()).toEqual([]);
    expect(callStore.getState().call?.phase.kind).toBe('incoming');
    expect(incomingFormOf(callStore.getState().call)).toBe('full');
  });

  test('sans vidéo de l’appelant, l’avatar reste le seul aperçu : un seul bouton d’ouverture, rien d’autre de cliquable en plus', () => {
    mount(ringing());
    expect(host.querySelectorAll('[data-call-banner-expand]').length).toBe(1);
    expect(host.querySelector('[data-call-banner-backdrop]')).toBeNull();
    expect(expand().querySelectorAll('button, a, input').length).toBe(0);
  });

  test('le micro et la caméra choisis dans la bannière sont gardés pour le plein écran', () => {
    const call = ringing({ media: 'video' });
    incomingFormOf(call, true);
    callStore.setState({ call });
    mount(call);
    act(() => control('microphone').click());
    act(() => control('camera').click());
    act(() => expand().click());
    expect(incomingChoiceOf(callStore.getState().call as ActiveCall)).toEqual({ micOn: false, cameraOn: false });
  });

  test('un autre appel ne reprend pas les choix du précédent', () => {
    const call = ringing();
    incomingFormOf(call, true);
    callStore.setState({ call });
    mount(call);
    act(() => control('microphone').click());
    act(() => expand().click());
    expect(incomingChoiceOf(ringing({ callId: 'call-2' }))).toBeNull();
  });

  test('tirer depuis l’aperçu tire la carte : le glissé vers le bas décroche toujours (#24324)', () => {
    mount(ringing());
    const preview = expand();
    act(() => void preview.dispatchEvent(pointer('pointerdown', 300, 0)));
    act(() => void preview.dispatchEvent(pointer('pointermove', 530, 384)));
    act(() => void preview.dispatchEvent(pointer('pointerup', 530, 400)));
    expect(names()).toEqual(['accept']);
  });

  test('l’écran d’appel s’ouvre depuis le cadre de la carte', () => {
    const call = ringing();
    incomingFormOf(call, true);
    callStore.setState({ call });
    mount(call);
    takeBanner();
    act(() => expand().click());
    expect(takeBanner()).toMatch(/^inset\(.* round 28px\)$/);
  });
});

describe('le glissé de la poignée', () => {
  test('vers le haut : RANGE — l’appel sonne encore, aucun refus ni raccroché', () => {
    mount(ringing());
    drag(-60);
    expect(names()).toEqual(['minimize']);
  });

  test('un petit jet vers le haut suffit', () => {
    mount(ringing());
    drag(-30, 100);
    expect(names()).toEqual(['minimize']);
  });

  test('vers le bas, un tirage long décroche et laisse le plein écran', () => {
    mount(ringing());
    drag(230);
    expect(names()).toEqual(['accept']);
  });

  test('un tirage moyen revient en place : rien ne part', () => {
    mount(ringing());
    drag(120);
    expect(names()).toEqual([]);
  });

  test('un geste annulé ne conclut rien', () => {
    mount(ringing());
    const handle = host.querySelector('[data-call-banner-handle]') as HTMLElement;
    act(() => void handle.dispatchEvent(pointer('pointerdown', 300, 0)));
    act(() => void handle.dispatchEvent(pointer('pointercancel', 100, 50)));
    expect(names()).toEqual([]);
  });

  test('le toucher de la poignée range, comme Échap — au clavier aussi', () => {
    mount(ringing());
    act(() => (host.querySelector('[data-call-banner-handle]') as HTMLButtonElement).click());
    act(() => void host.querySelector('[data-call-banner-frame]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(names()).toEqual(['minimize', 'minimize']);
  });

  test('une simple pression sur la poignée ne capture pas le pointeur : son clic lui reste, et la range', () => {
    const captured: number[] = [];
    const rendre = patchPrototype(HTMLElement.prototype, 'setPointerCapture', { configurable: true, value: (id: number) => void captured.push(id) });
    mount(ringing());
    const handle = host.querySelector('[data-call-banner-handle]') as HTMLButtonElement;
    act(() => void handle.dispatchEvent(pointer('pointerdown', 300, 0)));
    act(() => void handle.dispatchEvent(pointer('pointermove', 302, 30)));
    act(() => void handle.dispatchEvent(pointer('pointerup', 302, 60)));
    expect(captured).toEqual([]);
    act(() => handle.click());
    expect(names()).toEqual(['minimize']);
    act(() => void handle.dispatchEvent(pointer('pointerdown', 300, 100)));
    act(() => void handle.dispatchEvent(pointer('pointermove', 260, 130)));
    rendre();
    expect(captured).toEqual([1]);
  });

  test('un toucher sur un contrôle n’est jamais un glissé', () => {
    mount(ringing());
    const decline = control('decline');
    act(() => void decline.dispatchEvent(pointer('pointerdown', 300, 0)));
    act(() => void decline.dispatchEvent(pointer('pointerup', 80, 50)));
    expect(names()).toEqual([]);
  });
});

describe('la vidéo de l’appelant tapisse la carte (#24324, `CallPreviewBackdrop` d’iOS)', () => {
  const live = (): MediaStream => {
    const camera = { kind: 'video', readyState: 'live', enabled: true };
    return Object.assign(Object.create(MediaStream.prototype) as MediaStream, { getTracks: () => [camera], getVideoTracks: () => [camera], getAudioTracks: () => [] });
  };
  const backdrop = (): HTMLElement | null => host.querySelector('[data-call-banner] > [data-call-banner-backdrop]');

  test('l’appelant envoie son image : elle remplit la carte, derrière son contenu, voilée, muette pour le lecteur d’écran', () => {
    mount(ringing({ preview: live() }));
    const layer = backdrop();
    expect(layer).not.toBeNull();
    expect(layer?.getAttribute('aria-hidden')).toBe('true');
    const classes = layer?.className.split(' ') ?? [];
    for (const shown of ['absolute', 'inset-0', '-z-10', 'overflow-hidden']) expect(classes).toContain(shown);
    expect(layer?.querySelector('video')).not.toBeNull();
    expect(layer?.querySelector('[data-call-banner-veil]')).not.toBeNull();
    const surface = (host.querySelector('[data-call-banner]') as HTMLElement).className.split(' ');
    expect(surface).toContain('relative');
    expect(surface).toContain('isolate');
  });

  test('tirée vers le bas, la carte agrandie la découvre : la couche suit la surface, pas la carte au repos', () => {
    mount(ringing({ preview: live() }));
    const handle = host.querySelector('[data-call-banner-handle]') as HTMLElement;
    act(() => void handle.dispatchEvent(pointer('pointerdown', 300, 0)));
    act(() => void handle.dispatchEvent(pointer('pointermove', 460, 200)));
    expect(backdrop()?.parentElement).toBe(host.querySelector<HTMLElement>('[data-call-banner]'));
    expect((host.querySelector('[data-call-banner]') as HTMLElement).style.clipPath).not.toBe('');
  });

  test('sans image de l’appelant, rien ne tapisse la carte', () => {
    mount(ringing());
    expect(backdrop()).toBeNull();
  });
});

describe('tirée vers le bas, la carte s’étire au lieu de se déplacer (#24324)', () => {
  const surface = (): HTMLElement => host.querySelector('[data-call-banner]') as HTMLElement;
  const frame = (): HTMLElement => host.querySelector('[data-call-banner-frame]') as HTMLElement;
  const handle = (): HTMLElement => host.querySelector('[data-call-banner-handle]') as HTMLElement;
  const pull = (dy: number): void => {
    act(() => void handle().dispatchEvent(pointer('pointerdown', 300, 0)));
    act(() => void handle().dispatchEvent(pointer('pointermove', 300 + dy, 200)));
  };
  const bottomInset = (): number => Number(/^inset\([^ ]+ [^ ]+ ([\d.]+)px/.exec(surface().style.clipPath)?.[1]);

  test('la découpe recule du bas à mesure qu’on tire, la poignée descend, rien ne se déplace', () => {
    mount(ringing());
    expect(surface().style.clipPath).toBe('');
    pull(60);
    const first = bottomInset();
    const sixty = handle().style.transform;
    expect(frame().style.transform).toBe('translateY(0px)');
    act(() => void handle().dispatchEvent(pointer('pointermove', 460, 260)));
    expect(bottomInset()).toBeLessThan(first);
    expect(handle().style.transform).not.toBe(sixty);
    expect(frame().style.transform).toBe('translateY(0px)');
  });

  test('la hauteur de la carte se pose UNE fois au départ du tirage, jamais à chaque image', () => {
    mount(ringing());
    pull(60);
    const height = surface().style.height;
    expect(height).not.toBe('');
    act(() => void handle().dispatchEvent(pointer('pointermove', 460, 260)));
    expect(surface().style.height).toBe(height);
  });

  test('lâché sans conclure, la carte reprend sa forme au ressort, par la découpe et la poignée seules', async () => {
    const played: Keyframe[][] = [];
    const rendre = patchPrototype(HTMLElement.prototype, 'animate', { configurable: true, value: (frames: Keyframe[]) => (played.push(frames), { finished: Promise.resolve(), cancel: () => undefined }) });
    mount(ringing());
    played.length = 0;
    pull(120);
    await act(async () => void handle().dispatchEvent(pointer('pointerup', 420, 600)));
    rendre();
    expect(played.map((frames) => Object.keys(frames[0] ?? {}))).toEqual([['clipPath'], ['transform']]);
    expect(surface().style.clipPath).toBe('');
    expect(surface().style.height).toBe('');
  });

  test('lâché qui décroche, la carte reste étirée et laisse son cadre à l’écran d’appel', () => {
    mount(ringing());
    pull(230);
    act(() => void handle().dispatchEvent(pointer('pointerup', 530, 400)));
    expect(names()).toEqual(['accept']);
    expect(surface().style.clipPath).not.toBe('');
    expect(takeBanner()).toMatch(/^inset\(.* round [\d.]+px\)$/);
  });

  test('tirée vers le haut, elle suit avec une résistance et ne s’étire pas', () => {
    mount(ringing());
    pull(-80);
    const moved = Number(/translateY\((-?[\d.]+)px\)/.exec(frame().style.transform)?.[1]);
    expect(moved).toBeLessThan(-30);
    expect(moved).toBeGreaterThan(-80);
    expect(surface().style.clipPath).toBe('');
  });

  test('« Réduire les animations » : elle ne s’étire ni ne se déplace', () => {
    const media = Object.getOwnPropertyDescriptor(window, 'matchMedia');
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }) });
    mount(ringing());
    pull(160);
    expect(surface().style.clipPath).toBe('');
    expect(frame().style.transform).toBe('translateY(0px)');
    if (media === undefined) Reflect.deleteProperty(window, 'matchMedia');
    else Object.defineProperty(window, 'matchMedia', media);
  });
});

describe('« Réduire les animations »', () => {
  const withMotion = (reduced: boolean): { readonly frames: Keyframe[][]; readonly restore: () => void } => {
    const frames: Keyframe[][] = [];
    const animate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
    const media = Object.getOwnPropertyDescriptor(window, 'matchMedia');
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: (list: Keyframe[]) => (frames.push(list), { finished: new Promise(() => undefined), cancel: () => undefined }) });
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: reduced, addEventListener: () => undefined, removeEventListener: () => undefined }) });
    return {
      frames,
      restore: () => {
        if (animate === undefined) Reflect.deleteProperty(HTMLElement.prototype, 'animate');
        else Object.defineProperty(HTMLElement.prototype, 'animate', animate);
        if (media === undefined) Reflect.deleteProperty(window, 'matchMedia');
        else Object.defineProperty(window, 'matchMedia', media);
      },
    };
  };

  test('la carte glisse depuis le bord haut ; réduite, elle paraît en fondu seul', () => {
    const normal = withMotion(false);
    mount(ringing());
    expect('transform' in (normal.frames[0]?.[0] ?? {})).toBe(true);
    normal.restore();
    act(() => root.unmount());
    root = createRoot(host);
    const reduced = withMotion(true);
    mount(ringing());
    expect('transform' in (reduced.frames[0]?.[0] ?? {})).toBe(false);
    expect('opacity' in (reduced.frames[0]?.[0] ?? {})).toBe(true);
    reduced.restore();
  });
});

describe('dans l’étage de l’appel', () => {
  const settle = async (): Promise<void> => void (await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 120)))));
  const stage = async (call: ActiveCall, visible: boolean): Promise<void> => {
    incomingFormOf(call, visible);
    callStore.setState({ call });
    await act(async () => root.render(<CallStageLayer />));
    await settle();
  };
  const banner = (): Element | null => document.querySelector('[data-call-banner]');

  test('onglet visible : la bannière paraît, sans écran plein ni fenêtre modale — la page dessous reste cliquable', async () => {
    const below = document.createElement('button');
    document.body.appendChild(below);
    await stage(ringing(), true);
    expect(banner()).not.toBeNull();
    expect(document.querySelector('[data-call-screen]')).toBeNull();
    const dialog = document.querySelector('dialog[data-call-stage]') as HTMLDialogElement;
    expect(dialog.matches(':modal')).toBe(false);
    expect(below.closest('[inert]')).toBeNull();
    below.remove();
  });

  test('rangée, la sonnerie reprend la pastille : plus de bannière, plus d’écran', async () => {
    await stage(ringing({ display: 'pill' }), true);
    expect(banner()).toBeNull();
    expect(document.querySelector('[data-call-screen]')).toBeNull();
    expect(document.querySelector('[data-call-pill-bar]')).not.toBeNull();
  });

  test('rangée puis repliée en bulle, la sonnerie garde la pastille : un appel qui sonne ne disparaît jamais', async () => {
    await stage(ringing({ display: 'bubble' }), true);
    expect(banner()).toBeNull();
    expect(document.querySelector('[data-call-pill-bar]')).not.toBeNull();
  });

  test('la forme se décide à l’ARRIVÉE de l’appel, même quand rien ne la lit encore', () => {
    const shown = { value: 'hidden' };
    const rendre = patchGlobal(document, 'visibilityState', { configurable: true, get: () => shown.value, set: (value: string) => void (shown.value = value) });
    callStore.setState({ call: ringing({ callId: 'arrived-hidden' }) });
    shown.value = 'visible';
    expect(incomingFormOf(ringing({ callId: 'arrived-hidden' }))).toBe('full');
    rendre();
  });

  test('onglet masqué à l’arrivée : le plein écran d’avant, sans bannière', async () => {
    await stage(ringing(), false);
    expect(banner()).toBeNull();
    expect(document.querySelector('[data-call-screen="incoming"]')).not.toBeNull();
  });

  test('toucher l’aperçu : la bannière laisse l’écran de sonnerie plein écran, avec ses réponses (#26272)', async () => {
    await stage(ringing({ media: 'video' }), true);
    act(() => (document.querySelector('[data-call-banner-control="microphone"]') as HTMLButtonElement).click());
    await act(async () => (document.querySelector('[data-call-banner-expand]') as HTMLButtonElement).click());
    await settle();
    expect(banner()).toBeNull();
    expect(document.querySelector('[data-call-screen="incoming"]')).not.toBeNull();
    expect(document.querySelector('[data-call-incoming-accept]')).not.toBeNull();
    expect(document.querySelector('[data-call-incoming-decline]')).not.toBeNull();
    expect(document.querySelector('[data-call-incoming-mic]')?.getAttribute('aria-pressed')).toBe('true');
    expect(names()).toEqual([]);
  });

  test('ouvert au clavier, le focus passe aux réponses de l’écran : il ne retombe pas sur la page sous l’appel (#26272)', async () => {
    await stage(ringing(), true);
    const button = document.querySelector('[data-call-banner-expand]') as HTMLButtonElement;
    act(() => button.focus());
    await act(async () => button.click());
    await settle();
    const answers = document.querySelector('[data-call-incoming-answers]');
    expect(answers).not.toBeNull();
    expect(document.activeElement).toBe(answers);
    expect(answers?.getAttribute('tabindex')).toBe('-1');
  });

  test('ouvert sans la bannière (onglet masqué à l’arrivée), l’écran ne prend pas le focus', async () => {
    await stage(ringing({ callId: 'hidden-arrival' }), false);
    expect(document.querySelector('[data-call-incoming-answers]')).not.toBeNull();
    expect(document.activeElement).not.toBe(document.querySelector('[data-call-incoming-answers]'));
  });

  test('décrocher depuis la bannière : elle se retire quand l’appel quitte la sonnerie', async () => {
    await stage(ringing(), true);
    expect(banner()).not.toBeNull();
    await act(async () => callStore.setState({ call: ringing({ phase: { kind: 'connecting' }, display: 'pill' }) }));
    await settle();
    expect(banner()).toBeNull();
  });
});
