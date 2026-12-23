import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { CallRecordingState } from '@/lib/calls/call-recording';
import { callChromeStore } from '@/lib/calls/call-chrome-store';
import { answerPlaque, callPlaqueStore, clearPlaques, dismissPlaque, holdPlaqueSeat, shownPlaque } from '@/lib/calls/call-plaque-store';
import { callRecordingStore } from '@/lib/calls/call-recording-store';
import { callStore, type ActiveCall, type CallMember } from '@/lib/calls/call-store';
import { loadPillMotion } from '@/lib/calls/use-pill-motion';
import { loadCallControlsCatalog } from '@/lib/i18n-call-controls-catalog';
import { loadCallRecordingCatalog } from '@/lib/i18n-call-recording-catalog';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import CallRecordingLayer, { CallRecordingPanel } from './call-recording-layer';

/**
 * CE QUE CHACUN VOIT PENDANT UN ENREGISTREMENT D'APPEL (#8064 ; #24229) — la question, l'attente et les
 * avis passent par la plaque de la barre du bas (ou, sans pilule, par une feuille au bas de l'écran) ; seul
 * l'indicateur PERSISTANT « Enregistrement en cours » reste en haut.
 */

const noop = () => undefined;

function recordAnimations() {
  const played: { readonly element: Element; readonly frames: Keyframe[] }[] = [];
  const real = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
  Object.defineProperty(HTMLElement.prototype, 'animate', {
    configurable: true,
    value(this: Element, frames: Keyframe[]) {
      played.push({ element: this, frames });
      return { finished: new Promise(() => undefined), cancel: () => undefined, effect: null };
    },
  });
  return { played, restore: () => (real === undefined ? Reflect.deleteProperty(HTMLElement.prototype, 'animate') : Object.defineProperty(HTMLElement.prototype, 'animate', real)) };
}

beforeAll(async () => {
  await Promise.all([loadCallRecordingCatalog('fr'), loadCallControlsCatalog('fr')]);
});

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const idle: CallRecordingState = { view: { kind: 'idle' }, notice: null };

const recording: CallRecordingState = { view: { kind: 'recording', callId: 'call-1', recordingKind: 'audio', recordingId: 'rec-1', recorderId: 'u-peer', mine: false }, notice: null };

const pending = (mine: boolean, mustAnswer: boolean, recordingId = 'rec-1'): CallRecordingState => ({
  view: { kind: 'pending', callId: 'call-1', recordingKind: 'audio', recordingId, requesterId: mine ? 'u-me' : 'u-peer', mine, mustAnswer },
  notice: null,
});

const saved: CallRecordingState = { view: { kind: 'idle' }, notice: { kind: 'saved' } };

const render = (state: CallRecordingState, stowed = false) =>
  renderToStaticMarkup(<CallRecordingPanel state={state} requesterName="Nadia" language="fr" onAnswer={noop} onStop={noop} onDismiss={noop} stowed={stowed} />);

describe('l’indicateur « Enregistrement en cours », seul en haut', () => {
  test('posé chez TOUS, avec « Arrêter »', () => {
    const html = render(recording);
    expect(html).toContain('role="status"');
    expect(html).toContain('Enregistrement en cours');
    expect(html).toContain('aria-label="Arrêter l’enregistrement"');
    expect(html).toMatch(/data-call-recording-stop=""[^>]*>Arrêter<\/button>/);
  });

  test('plus de bandeau du haut pour la question, l’attente ni les avis (#24229)', () => {
    for (const state of [pending(false, true), pending(true, false), saved]) {
      const html = render(state);
      expect(html).not.toContain('data-call-recording-indicator');
      expect(html).not.toContain('data-call-recording-layer="status"');
      expect(html).not.toContain('data-call-recording-layer="ask"');
    }
  });

  test('en verre partagé, rangé avec l’en-tête quand un toucher range tout (G1.1)', () => {
    const html = render(recording);
    expect(html).toContain('data-glass-tone="deep"');
    expect(html).toContain('data-call-stow="top"');
    expect(html).not.toContain('data-call-stowed');
    expect(render(recording, true)).toContain('data-call-stowed=""');
  });

  test('colonne du journal ouverte, la capsule se centre sur la scène qu’elle laisse (W1.4)', () => {
    const html = renderToStaticMarkup(<CallRecordingPanel state={recording} requesterName="Nadia" language="fr" onAnswer={noop} onStop={noop} onDismiss={noop} reserveEnd={380} />);
    expect(html).toContain('inset-inline-end:380px');
  });
});

/**
 * LE PONT DE LA PLAQUE (`CallRecordingPlaqueBridge` d'iOS) — ce que la file porte selon la phase, la réponse
 * câblée, le retrait à la fin, et la feuille quand aucune barre du bas ne montre la file.
 */
describe('la question, l’attente et les avis passent par la plaque de la barre du bas (#24229)', () => {
  beforeAll(async () => {
    ensureHappyDomRegistered();
    globals.IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterAll(async () => {
    delete globals.IS_REACT_ACT_ENVIRONMENT;
    await releaseHappyDomIfRegistered();
  });

  afterEach(() => {
    clearPlaques();
    callChromeStore.setState({ stowed: false, journalReserve: 0 });
    callStore.setState({ call: null });
  });

  const fullCall = { callId: 'call-1', display: 'full', phase: { kind: 'connected' }, members: {} } as unknown as ActiveCall;

  const mount = async (first: CallRecordingState) => {
    const said: string[] = [];
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const renderState = (state: CallRecordingState) =>
      act(async () => {
        root.render(
          <CallRecordingPanel state={state} requesterName="Nadia" language="fr" onAnswer={(yes) => void said.push(yes ? 'oui' : 'non')} onStop={() => void said.push('stop')} onDismiss={() => void said.push('oublie')} />,
        );
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
    await renderState(first);
    return {
      host,
      said,
      renderState,
      dock: () => host.querySelector<HTMLElement>('[data-call-recording-layer="dock"] [data-call-plaque]'),
      done: async () => {
        await act(async () => root.unmount());
        host.remove();
      },
    };
  };

  const queued = () => callPlaqueStore.getState().queue.map((plaque) => plaque.id);

  test('les cinq phases posent au plus UNE plaque, sous les identifiants d’iOS', async () => {
    const view = await mount(idle);
    expect(queued()).toEqual([]);
    await view.renderState({ view: { kind: 'asking', callId: 'call-1', recordingKind: 'audio' }, notice: null });
    expect(queued()).toEqual(['recording.waiting']);
    await view.renderState(pending(true, false));
    expect(queued()).toEqual(['recording.waiting']);
    await view.renderState(pending(false, true));
    expect(queued()).toEqual(['recording.consent']);
    await view.renderState(recording);
    expect(queued()).toEqual([]);
    await view.done();
  });

  test('Accepter et Refuser répondent, et la plaque se ferme ; « Annuler » renonce', async () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    const view = await mount(pending(false, true));
    act(() => answerPlaque('recording.consent', true));
    expect(queued()).toEqual([]);
    await view.renderState(pending(false, true, 'rec-2'));
    act(() => answerPlaque('recording.consent', false));
    await view.renderState(pending(true, false));
    act(() => answerPlaque('recording.waiting', false));
    expect(view.said).toEqual(['oui', 'non', 'stop']);
    expect(cues).toEqual(['medium', 'medium', 'medium']);
    installHapticsDriver(null);
    await view.done();
  });

  test('la fin de l’appel retire la question : rien n’est répondu, rien ne s’enregistre', async () => {
    const view = await mount(pending(false, true));
    await view.renderState(idle);
    expect(queued()).toEqual([]);
    expect(view.said).toEqual([]);
    await view.done();
  });

  test('la couche qui part vide ses plaques de la file, écran monté ou non', async () => {
    const view = await mount(pending(true, false));
    await view.done();
    expect(queued()).toEqual([]);
  });

  test('un avis est gardé tant que sa plaque est là ; partie, il s’oublie', async () => {
    const view = await mount(saved);
    expect(queued()).toEqual(['recording.notice']);
    expect(shownPlaque(callPlaqueStore.getState())?.text).toContain('ajouté à la conversation');
    expect(view.said).toEqual([]);
    act(() => dismissPlaque('recording.notice'));
    expect(view.said).toEqual(['oublie']);
    await view.done();
  });

  test('pilule présente : la feuille se tait, la barre du bas porte la question', async () => {
    const release = holdPlaqueSeat();
    callStore.setState({ call: fullCall });
    const view = await mount(pending(false, true));
    expect(view.dock()).toBeNull();
    expect(queued()).toEqual(['recording.consent']);
    act(() => release());
    await view.done();
  });

  test('appel réduit en bulle, la question arrive quand même, au bas de l’écran, avec ses deux réponses (#24264)', async () => {
    callStore.setState({ call: { ...fullCall, display: 'bubble' } });
    const view = await mount(pending(false, true));
    expect(view.dock()?.getAttribute('data-call-plaque')).toBe('recording.consent');
    const sheet = view.host.querySelector<HTMLElement>('[role="alertdialog"]');
    expect(sheet?.getAttribute('aria-label')).toBe('Nadia veut enregistrer l’appel');
    await act(async () => view.host.querySelector<HTMLElement>('[data-call-plaque-action="accept"]')?.click());
    expect(view.said).toEqual(['oui']);
    await view.done();
  });

  test('en plein écran, chrome rangé : la question reste (G1.6), l’attente se range avec le reste', async () => {
    const release = holdPlaqueSeat();
    callStore.setState({ call: fullCall });
    callChromeStore.setState({ stowed: true });
    const view = await mount(pending(false, true));
    expect(view.dock()?.getAttribute('data-call-plaque')).toBe('recording.consent');
    await view.renderState(pending(true, false));
    expect(view.dock()?.closest('[data-leaving]') ?? view.dock()).not.toBeNull();
    expect(view.host.querySelector('[data-call-plaque="recording.waiting"]')).toBeNull();
    act(() => release());
    await view.done();
  });

  test('après la fin de l’appel, l’avis « ajouté à la conversation » paraît sans pilule', async () => {
    const view = await mount(saved);
    expect(view.dock()?.getAttribute('data-call-plaque')).toBe('recording.notice');
    expect(view.host.querySelector('[data-call-recording-layer="dock"] [role="status"]')?.textContent).toContain('ajouté à la conversation');
    await view.done();
  });
});

/**
 * LA PLACE DE L'INDICATEUR SUIT LA PILE EN MOUVEMENT (S2.6, #17774) — l'indicateur flotte au-dessus de l'écran
 * d'appel, à la place que la pile lui garde sous le bandeau de partage. Quand ce bandeau repart (ou arrive), sa case
 * remonte en translation : l'indicateur la suit de la même façon, au lieu de sauter de 60 px d'un coup.
 */
describe('l’indicateur d’enregistrement suit sa case quand la pile se referme (S2.6)', () => {
  const recording: CallRecordingState = { view: { kind: 'recording', callId: 'call-1', recordingKind: 'audio', recordingId: 'rec-1', recorderId: 'u-peer', mine: false }, notice: null };
  beforeAll(async () => {
    await loadPillMotion();
    ensureHappyDomRegistered();
    globals.IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterAll(async () => {
    delete globals.IS_REACT_ACT_ENVIRONMENT;
    await releaseHappyDomIfRegistered();
  });

  /** La place de l'indicateur à l'écran : l'en-tête, plus ce que la pile pose avant lui (le décalage inscrit dans son `top`). */
  function layOut() {
    const real = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'getBoundingClientRect');
    Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
      configurable: true,
      value(this: HTMLElement) {
        const host = this.closest<HTMLElement>('[data-call-recording-layer]');
        const top = 60 + Number(/([\d.]+)px\)$/.exec(host?.style.top ?? '')?.[1] ?? 0);
        return { top, left: 0, right: 0, bottom: top, width: 0, height: 0, x: 0, y: top, toJSON: () => ({}) };
      },
    });
    return () => (real === undefined ? Reflect.deleteProperty(HTMLElement.prototype, 'getBoundingClientRect') : Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', real));
  }

  const mountAt = async (offset: number) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const renderAt = (next: number) =>
      act(async () => {
        root.render(<CallRecordingPanel state={recording} requesterName="Nadia" language="fr" onAnswer={noop} onStop={noop} onDismiss={noop} offset={next} />);
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
    await renderAt(offset);
    return {
      indicator: () => host.querySelector('[data-call-recording-indicator]'),
      renderAt,
      done: async () => {
        await act(async () => root.unmount());
        host.remove();
      },
    };
  };

  test('le bandeau de partage repart : l’indicateur remonte de ses 60 px en translation, sans sauter', async () => {
    const motion = recordAnimations();
    const unlay = layOut();
    const view = await mountAt(60);
    motion.played.length = 0;
    await view.renderAt(0);
    expect(motion.played.find((move) => move.element === view.indicator())?.frames).toEqual([{ transform: 'translateY(60px)' }, { transform: 'none' }]);
    await view.done();
    unlay();
    motion.restore();
  });

  test('le bandeau arrive : l’indicateur descend de même ; sans changement de place, rien ne bouge', async () => {
    const motion = recordAnimations();
    const unlay = layOut();
    const view = await mountAt(0);
    expect(motion.played.filter((move) => move.element === view.indicator())).toEqual([]);
    await view.renderAt(60);
    expect(motion.played.find((move) => move.element === view.indicator())?.frames).toEqual([{ transform: 'translateY(-60px)' }, { transform: 'none' }]);
    await view.done();
    unlay();
    motion.restore();
  });
});

/**
 * LA CAPSULE EN MOUVEMENT (R3.11) : elle entre par le haut et repart vers le haut.
 */
describe('la capsule entre et repart par le haut', () => {
  beforeAll(async () => {
    await loadPillMotion();
    ensureHappyDomRegistered();
    globals.IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterAll(async () => {
    delete globals.IS_REACT_ACT_ENVIRONMENT;
    await releaseHappyDomIfRegistered();
  });

  test('elle arrive du haut en fondu', async () => {
    const motion = recordAnimations();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const renderState = (state: CallRecordingState) =>
      act(async () => {
        root.render(<CallRecordingPanel state={state} requesterName="Nadia" language="fr" onAnswer={noop} onStop={noop} onDismiss={noop} />);
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
    await renderState(idle);
    motion.played.length = 0;
    await renderState(recording);
    const status = host.querySelector('[data-call-recording-layer="status"]');
    expect(motion.played.find((move) => move.element === status)?.frames).toEqual([
      { opacity: 0, transform: 'translateY(-100%)' },
      { opacity: 1, transform: 'translateY(0)' },
    ]);
    await act(async () => root.unmount());
    host.remove();
    clearPlaques();
    motion.restore();
  });
});

/**
 * EN GROUPE, LA QUESTION NOMME CELUI QUI DEMANDE (#8064, R2.2) — la question porte le nom du membre dont
 * l'identifiant est `requesterId`, jamais celui du premier membre de l'appel ni du titre de la conversation.
 */
describe('la question nomme le demandeur, en groupe', () => {
  const member = (userId: string, name: string): CallMember => ({ userId, name, avatar: null, micMuted: false, cameraOn: false, screenSharing: false, weakNetwork: false, capturing: false, link: 'connected' });
  const group: ActiveCall = {
    callId: 'call-1',
    conversationId: 'c-1',
    media: 'audio',
    direction: 'incoming',
    isGroup: true,
    title: 'Équipe',
    avatar: null,
    callerName: 'Amina',
    phase: { kind: 'connected' },
    connectedAt: 0,
    endedDurationSec: null,
    micMuted: false,
    cameraOn: false,
    facing: 'user',
    screenSharing: false,
    members: { 'u-a': member('u-a', 'Amina'), 'u-b': member('u-b', 'Bintou'), 'u-c': member('u-c', 'Chloé') },
    display: 'full',
    localStream: null,
    remoteStreams: {},
    captions: [],
    captionsMode: 'off',
    captionPeers: [],
    preview: null,
    previewed: false,
    transcription: 'idle',
    initiatorId: 'u-a',
    invitedBy: null,
    quality: null,
  };

  beforeAll(() => {
    ensureHappyDomRegistered();
    globals.IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterAll(async () => {
    delete globals.IS_REACT_ACT_ENVIRONMENT;
    await releaseHappyDomIfRegistered();
  });

  const asks = (requesterId: string, display: ActiveCall['display'] = 'full'): string => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => {
      callStore.setState({ call: { ...group, display } });
      callRecordingStore.setState({ view: { kind: 'pending', callId: 'call-1', recordingKind: 'audio', recordingId: 'rec-1', requesterId, mine: false, mustAnswer: true }, notice: null });
      root.render(<CallRecordingLayer />);
    });
    const question = callPlaqueStore.getState().queue.find((plaque) => plaque.id === 'recording.consent')?.text ?? '';
    act(() => {
      root.unmount();
      callRecordingStore.setState({ view: { kind: 'idle' }, notice: null });
      callStore.setState({ call: null });
    });
    host.remove();
    return question;
  };

  test('Bintou demande : la plaque dit « Bintou veut enregistrer l’appel » ; un inconnu de l’appel reste « Un participant »', () => {
    expect(asks('u-b')).toBe('Bintou veut enregistrer l’appel');
    expect(asks('u-gone')).toBe('Un participant veut enregistrer l’appel');
  });

  test('l’appel réduit en bulle, la question se pose quand même (#24264)', () => {
    expect(asks('u-b', 'bubble')).toBe('Bintou veut enregistrer l’appel');
  });
});

