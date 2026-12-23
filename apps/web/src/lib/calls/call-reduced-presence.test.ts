import { describe, expect, test } from 'bun:test';

import { shouldArmAutoPip } from './call-pip';
import { carriesVideo, hiddenInThread, reducedDisplay } from './call-store';

/* `CallReducedPresenceTests.swift`, `CallReducedForm.reducedMode`, `CallPiPPolicy.content` (#24156). */

const call = { conversationId: 'c-1', phase: { kind: 'connected' as const }, screenSharing: false, cameraOn: false, members: {} };
const withPeerCamera = { ...call, members: { u: { userId: 'u', cameraOn: true, screenSharing: false } as never } };

describe('réduire', () => {
  test('une vidéo part en vignette, un audio en bandeau', () => {
    expect(reducedDisplay(call)).toBe('pill');
    expect(reducedDisplay({ ...call, cameraOn: true })).toBe('bubble');
    expect(reducedDisplay(withPeerCamera)).toBe('bubble');
  });

  test('une sonnerie, mon partage et l’absence d’appel restent au bandeau', () => {
    expect(reducedDisplay({ ...call, cameraOn: true, phase: { kind: 'incoming' } })).toBe('pill');
    expect(reducedDisplay({ ...call, screenSharing: true })).toBe('pill');
    expect(reducedDisplay(null)).toBe('pill');
    expect(carriesVideo(call)).toBe(false);
  });
});

describe('dans la conversation de l’appel', () => {
  test('un audio s’efface : seul le compteur d’en-tête reste', () => {
    expect(hiddenInThread(call, 'c-1')).toBe(true);
    expect(hiddenInThread(call, 'c-2')).toBe(false);
    expect(hiddenInThread(call, null)).toBe(false);
  });

  test('un audio qui finit dans sa conversation ne reparaît pas pour dire sa fin ; une vidéo, si (iOS `CallReducedEnding.farewell`)', () => {
    expect(hiddenInThread({ ...call, phase: { kind: 'ended' } as never }, 'c-1')).toBe(true);
    expect(hiddenInThread({ ...withPeerCamera, phase: { kind: 'ended' } as never }, 'c-1')).toBe(false);
  });

  test('une vidéo garde sa forme réduite (#24191), une sonnerie sa porte', () => {
    expect(hiddenInThread(withPeerCamera, 'c-1')).toBe(false);
    expect(hiddenInThread({ ...call, phase: { kind: 'incoming' } }, 'c-1')).toBe(false);
  });
});

describe('en arrière-plan', () => {
  const pip = { ...call, remoteStreams: {}, localStream: null, facing: 'user' as const };

  test('l’audio flotte aussi là où la fenêtre est un document, avec la carte de la personne', () => {
    expect(shouldArmAutoPip(pip, 'document')).toBe(true);
    expect(shouldArmAutoPip(pip, 'video')).toBe(false);
    expect(shouldArmAutoPip(pip, 'none')).toBe(false);
  });

  test('ni sonnerie ni appel fini', () => {
    expect(shouldArmAutoPip({ ...pip, phase: { kind: 'incoming' } }, 'document')).toBe(false);
    expect(shouldArmAutoPip({ ...pip, phase: { kind: 'ended' } as never }, 'document')).toBe(false);
  });
});
