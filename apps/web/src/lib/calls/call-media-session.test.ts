import { describe, expect, test } from 'bun:test';

import { bindCallSystemControls, callSystemActions, reflectCallDevices, type CallSystemAction } from './call-media-session';
import type { ActiveCall } from './call-store';

/**
 * **L'APPEL SE PILOTE DEPUIS LE SYSTÈME ET L'IMAGE DANS L'IMAGE** (#26111) — le web transpose CallKit
 * (`CallManager+CallKitProxy.swift`, `+MuteSync.swift`) par les actions d'appel de Media Session.
 */

type Fact = Pick<ActiveCall, 'phase' | 'media' | 'screenSharing'>;

const fact = (patch: Partial<Fact> = {}): Fact => ({ phase: { kind: 'connected' }, media: 'audio', screenSharing: false, ...patch });

const HANDLERS: Readonly<Record<CallSystemAction, () => void>> = { hangup: () => undefined, togglemicrophone: () => undefined, togglecamera: () => undefined };

type Toggle = readonly [string, boolean];

function fakeSession(refused: readonly string[] = []) {
  const handlers = new Map<string, () => void>();
  const log: Toggle[] = [];
  return {
    handlers,
    log,
    setActionHandler: (action: string, handler: (() => void) | null) => {
      if (refused.includes(action)) throw new TypeError(`action inconnue : ${action}`);
      if (handler === null) handlers.delete(action);
      else handlers.set(action, handler);
    },
    setMicrophoneActive: (active: boolean) => void log.push(['mic', active]),
    setCameraActive: (active: boolean) => void log.push(['camera', active]),
  };
}

describe('callSystemActions — état vers actions', () => {
  test('audio : raccrocher et micro ; vidéo : la caméra en plus', () => {
    expect(callSystemActions(fact())).toEqual(['hangup', 'togglemicrophone']);
    expect(callSystemActions(fact({ media: 'video' }))).toEqual(['hangup', 'togglemicrophone', 'togglecamera']);
  });

  test('toutes les phases actives, sonnerie sortante comprise', () => {
    for (const kind of ['outgoing', 'connecting', 'connected', 'reconnecting'] as const) expect(callSystemActions(fact({ phase: { kind } }))).toHaveLength(2);
  });

  test('pendant mon partage d’écran, la caméra n’est pas offerte (la barre la grise)', () => {
    expect(callSystemActions(fact({ media: 'video', screenSharing: true }))).toEqual(['hangup', 'togglemicrophone']);
  });

  test('une même offre est la même liste : l’hôte s’y abonne par identité, sans la recomposer', () => {
    expect(callSystemActions(fact())).toBe(callSystemActions(fact({ phase: { kind: 'reconnecting' } })));
    expect(callSystemActions(fact({ media: 'video' }))).toBe(callSystemActions(fact({ media: 'video', phase: { kind: 'outgoing' } })));
    expect(callSystemActions(fact({ phase: { kind: 'incoming' } }))).toBe(callSystemActions(fact({ phase: { kind: 'ended', reason: 'local', detail: null } })));
  });

  test('appel fini, sonnerie entrante ou aucun appel : rien', () => {
    expect(callSystemActions(fact({ media: 'video', phase: { kind: 'ended', reason: 'local', detail: null } }))).toEqual([]);
    expect(callSystemActions(fact({ phase: { kind: 'incoming' } }))).toEqual([]);
  });
});

describe('bindCallSystemControls', () => {
  test('chaque poignée appelle l’action qu’on lui donne', () => {
    const session = fakeSession();
    const ran: string[] = [];
    bindCallSystemControls(session, ['hangup', 'togglemicrophone', 'togglecamera'], {
      hangup: () => ran.push('hangup'),
      togglemicrophone: () => ran.push('mic'),
      togglecamera: () => ran.push('camera'),
    });
    session.handlers.get('hangup')?.();
    session.handlers.get('togglemicrophone')?.();
    session.handlers.get('togglecamera')?.();
    expect(ran).toEqual(['hangup', 'mic', 'camera']);
  });

  test('le retrait ne laisse aucune poignée', () => {
    const session = fakeSession();
    const release = bindCallSystemControls(session, ['hangup', 'togglemicrophone'], HANDLERS);
    expect([...session.handlers.keys()]).toEqual(['hangup', 'togglemicrophone']);
    release();
    expect(session.handlers.size).toBe(0);
  });

  test('une action que le navigateur refuse n’empêche pas les autres, au montage comme au retrait', () => {
    const session = fakeSession(['hangup']);
    const release = bindCallSystemControls(session, ['hangup', 'togglemicrophone'], HANDLERS);
    expect([...session.handlers.keys()]).toEqual(['togglemicrophone']);
    expect(release).not.toThrow();
    expect(session.handlers.size).toBe(0);
  });

  test('sans Media Session : rien, sans erreur', () => {
    expect(bindCallSystemControls(undefined, ['hangup'], HANDLERS)).not.toThrow();
  });
});

describe('reflectCallDevices', () => {
  test('micro et caméra suivent l’état réel', () => {
    const session = fakeSession();
    reflectCallDevices(session, { micActive: false, cameraActive: true });
    expect(session.log).toEqual([['mic', false], ['camera', true]]);
  });

  test('sans les méthodes, ou avec des méthodes qui lèvent ou rejettent : sans erreur', () => {
    const state = { micActive: true, cameraActive: true };
    expect(() => reflectCallDevices(undefined, state)).not.toThrow();
    expect(() => reflectCallDevices({ setActionHandler: () => undefined }, state)).not.toThrow();
    expect(() =>
      reflectCallDevices(
        {
          setActionHandler: () => undefined,
          setMicrophoneActive: () => {
            throw new TypeError('absente');
          },
          setCameraActive: () => Promise.reject(new TypeError('refusée')),
        },
        state,
      ),
    ).not.toThrow();
  });
});
