import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { callActions } from '@/lib/calls/call-actions';
import { callStore, type ActiveCall } from '@/lib/calls/call-store';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CallPipLayer } from './call-pip-window';

/**
 * **LES COMMANDES DU SYSTÈME PENDANT L'APPEL** (#26111) : raccrocher, micro et caméra posés sur
 * Media Session, appelant les mêmes actions que la barre, et retirés à la fin.
 */

const call = (overrides: Partial<ActiveCall> = {}): ActiveCall => ({
  callId: 'call-1',
  conversationId: 'c-1',
  media: 'video',
  direction: 'outgoing',
  isGroup: false,
  title: 'Amina Diallo',
  avatar: null,
  callerName: null,
  phase: { kind: 'connected' },
  connectedAt: 0,
  endedDurationSec: null,
  micMuted: false,
  cameraOn: true,
  facing: 'user',
  screenSharing: false,
  members: {},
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

const handlers = new Map<string, () => void>();
const posings: string[] = [];
const devices = { mic: null as boolean | null, camera: null as boolean | null };
const mediaSession = {
  setActionHandler: (action: string, handler: (() => void) | null) => {
    posings.push(action);
    if (handler === null) handlers.delete(action);
    else handlers.set(action, handler);
  },
  setMicrophoneActive: (active: boolean) => {
    devices.mic = active;
  },
  setCameraActive: (active: boolean) => {
    devices.camera = active;
  },
};

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const original = { hangup: callActions.hangup, toggleMic: callActions.toggleMic, toggleCamera: callActions.toggleCamera };
const ran: string[] = [];

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(navigator, 'mediaSession', { configurable: true, value: mediaSession });
  callActions.hangup = () => void ran.push('hangup');
  callActions.toggleMic = () => void ran.push('mic');
  callActions.toggleCamera = () => void ran.push('camera');
});
afterAll(async () => {
  Object.assign(callActions, original);
  Reflect.deleteProperty(navigator, 'mediaSession');
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
const mounter = createActMounter();
afterEach(() => {
  mounter.unmountAll();
  callStore.setState({ call: null });
  handlers.clear();
  posings.length = 0;
  ran.length = 0;
  devices.mic = null;
  devices.camera = null;
});

const inCall = async (active: ActiveCall) => {
  callStore.setState({ call: active });
  await mounter.mount(<CallPipLayer />);
};

const becomes = (patch: Partial<ActiveCall>) => act(async () => void callStore.setState((state) => ({ call: state.call === null ? null : { ...state.call, ...patch } })));

const posed = () => [...handlers.keys()].filter((action) => action !== 'enterpictureinpicture').sort();

describe('les commandes du système pendant un appel (#26111)', () => {
  test('un appel vidéo pose raccrocher, micro et caméra, qui appellent les actions de la barre', async () => {
    await inCall(call());
    expect(posed()).toEqual(['hangup', 'togglecamera', 'togglemicrophone']);
    handlers.get('togglemicrophone')?.();
    handlers.get('togglecamera')?.();
    handlers.get('hangup')?.();
    expect(ran).toEqual(['mic', 'camera', 'hangup']);
  });

  test('un appel audio n’offre pas la caméra', async () => {
    await inCall(call({ media: 'audio', cameraOn: false }));
    expect(posed()).toEqual(['hangup', 'togglemicrophone']);
  });

  test('le micro et la caméra suivent l’état réel, micro coupé par un admin compris', async () => {
    await inCall(call());
    expect(devices).toEqual({ mic: true, camera: true });
    await becomes({ micMuted: true });
    expect(devices).toEqual({ mic: false, camera: true });
    await becomes({ cameraOn: false });
    expect(devices).toEqual({ mic: false, camera: false });
  });

  test('un changement qui ne touche pas l’offre ne repose aucune poignée', async () => {
    await inCall(call());
    posings.length = 0;
    await becomes({ micMuted: true, quality: null, captions: [] });
    await becomes({ phase: { kind: 'reconnecting' } });
    expect(posings.filter((action) => action !== 'enterpictureinpicture')).toEqual([]);
    expect(posed()).toEqual(['hangup', 'togglecamera', 'togglemicrophone']);
  });

  test('mon partage d’écran retire la caméra, et la reprend à la fin du partage', async () => {
    await inCall(call());
    await becomes({ screenSharing: true });
    expect(posed()).toEqual(['hangup', 'togglemicrophone']);
    await becomes({ screenSharing: false });
    expect(posed()).toEqual(['hangup', 'togglecamera', 'togglemicrophone']);
  });

  test('la fin de l’appel retire les trois poignées', async () => {
    await inCall(call());
    await becomes({ phase: { kind: 'ended', reason: 'remote', detail: null } });
    expect(posed()).toEqual([]);
    expect(devices).toEqual({ mic: false, camera: false });
  });

  test('l’appel disparu sans écran de fin les retire aussi', async () => {
    await inCall(call());
    await act(async () => void callStore.setState({ call: null }));
    expect(posed()).toEqual([]);
  });
});
