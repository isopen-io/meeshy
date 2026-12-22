import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { callPlaqueStore, clearPlaques } from '@/lib/calls/call-plaque-store';
import type { CallRecordingState } from '@/lib/calls/call-recording';
import { callRecordingStore } from '@/lib/calls/call-recording-store';
import { loadCallRecordingCatalog } from '@/lib/i18n-call-recording-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import CallRecordingLayer from './call-recording-layer';

/**
 * #24219 — les suites d'un enregistrement (refusé, délai, quelqu'un a rejoint, ajouté à la conversation…) sont des
 * ANNONCES de la plaque de la barre du bas, comme `CallRecordingPlaques.notice` d'iOS (#24194) : plus de pilule
 * à elles en haut, donc aucun doublon avec la pile des bandeaux.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  await loadCallRecordingCatalog('fr');
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  clearPlaques();
  callRecordingStore.setState({ view: { kind: 'idle' }, notice: null });
});

const CASES: readonly (readonly [CallRecordingState['notice'], string])[] = [
  [{ kind: 'stopped', reason: 'refused', wasRecording: false }, 'Enregistrement refusé'],
  [{ kind: 'stopped', reason: 'participant-joined', wasRecording: true }, 'Quelqu’un a rejoint l’appel'],
  [{ kind: 'saved' }, 'ajouté à la conversation'],
  [{ kind: 'unavailable', code: 'NO_PEER_TO_CONSENT' }, 'impossible'],
];

describe('les suites d’un enregistrement passent par la plaque', () => {
  for (const [notice, words] of CASES) {
    test(`« ${words} » : une annonce de la plaque, le mot libéré, rien en haut`, async () => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const root = createRoot(host);
      callRecordingStore.setState({ view: { kind: 'idle' }, notice });
      await act(async () => root.render(<CallRecordingLayer />));
      const shown = callPlaqueStore.getState().queue;
      expect(shown).toHaveLength(1);
      expect(shown[0]?.id).toBe('recording.notice');
      expect(shown[0]?.what.kind).toBe('announcement');
      expect(shown[0]?.text).toContain(words);
      expect(callRecordingStore.getState().notice).toBeNull();
      expect(host.querySelector('[data-call-recording-notice]')).toBeNull();
      await act(async () => root.unmount());
      host.remove();
    });
  }

  test('pendant l’enregistrement, aucune annonce : la capsule du haut reste la seule trace durable', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    callRecordingStore.setState({ view: { kind: 'recording', callId: 'c', recordingKind: 'audio', recordingId: 'r', recorderId: 'u-peer', mine: false }, notice: null });
    await act(async () => root.render(<CallRecordingLayer />));
    expect(callPlaqueStore.getState().queue).toEqual([]);
    await act(async () => root.unmount());
    host.remove();
  });
});
