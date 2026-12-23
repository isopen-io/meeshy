import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import type { CameraEffectsPort } from '@/lib/calls/camera-effects';
import type { CallReports } from '@/lib/calls/call-analytics';
import { analyticsPayload, qualityReport } from '@/lib/calls/call-analytics-report';
import { createCaptions } from '@/lib/calls/call-captions-controller';
import { createEngineExtras } from '@/lib/calls/engine-extras';
import { createEngineConnectWatch } from '@/lib/calls/engine-connect-watch';
import { createEnginePreview } from '@/lib/calls/engine-preview';
import { createEngineQuality, QUALITY_INTERVAL_MS } from '@/lib/calls/engine-quality';
import { createCallNoticeStore, createCallReactionStore } from '@/lib/calls/call-control-state';
import { mediaFailureOf } from '@/lib/calls/call-media';
import { createCallPreviewConsentStore, type CallPreviewConsentStore } from '@/lib/calls/call-preview-consent';
import { createCallStore, type CallStoreApi } from '@/lib/calls/call-store';
import { bindCallTransport, resetCallTransportForTests, type CallTransport } from '@/lib/calls/call-transport';
import type { QualityLoopDeps, QualityTick } from '@/lib/calls/call-quality-loop';
import { createCallEngine, HEARTBEAT_INTERVAL_MS, type CallEngineDeps, type StartCallRequest } from '@/lib/calls/engine';
import type { LinkState, PeerLink, PeerLinkDeps } from '@/lib/calls/peer-link';

/**
 * LE MOTEUR D'APPEL SANS NAVIGATEUR — la passerelle, les liens WebRTC, les
 * médias et l'horloge en doublures, partagés par `engine.test.ts` et
 * `engine-preview.test.ts` (#8480) : ces témoins prouvent le PROTOCOLE (qui
 * émet quoi, dans quel ordre) et les ÉTATS que l'écran lit.
 */

export const ME = 'u-me';
export const PEER = 'u-peer';

export type FakeTrack = { kind: 'audio' | 'video'; enabled: boolean; readyState: 'live' | 'ended'; onended: (() => void) | null; stop: () => void; addEventListener: (type: string, listener: () => void) => void; end: () => void };

/** `end()` : le navigateur ou l'appareil termine la piste (débranché, autorisation retirée) — `stop()` ne dit rien, comme le vrai. */
export const track = (kind: 'audio' | 'video'): FakeTrack => {
  const ended: Array<() => void> = [];
  const self: FakeTrack = {
    kind,
    enabled: true,
    readyState: 'live',
    onended: null,
    stop: () => (self.readyState = 'ended'),
    addEventListener: (type, listener) => void (type === 'ended' && ended.push(listener)),
    end: () => {
      self.readyState = 'ended';
      self.onended?.();
      ended.splice(0).forEach((listener) => listener());
    },
  };
  return self;
};

/** Une piste LOCALE que le système peut reprendre (`silence()` : `mute`, appel GSM ou alarme ; `resume()` : `unmute`) — `enabled` n'y touche jamais, comme le vrai. */
export type SystemTrack = FakeTrack & { muted: boolean; silence: () => void; resume: () => void };

export const systemTrack = (kind: 'audio' | 'video'): SystemTrack => {
  const listeners: Record<'mute' | 'unmute' | 'ended', Array<() => void>> = { mute: [], unmute: [], ended: [] };
  const self: SystemTrack = {
    kind,
    enabled: true,
    readyState: 'live',
    onended: null,
    muted: false,
    stop: () => (self.readyState = 'ended'),
    addEventListener: (type, listener) => void (type === 'mute' || type === 'unmute' || type === 'ended' ? listeners[type].push(listener) : undefined),
    end: () => {
      self.readyState = 'ended';
      self.onended?.();
      listeners.ended.splice(0).forEach((listener) => listener());
    },
    silence: () => {
      self.muted = true;
      listeners.mute.forEach((listener) => listener());
    },
    resume: () => {
      self.muted = false;
      listeners.unmute.forEach((listener) => listener());
    },
  };
  return self;
};

/** Une piste DISTANTE telle que le navigateur la remet : muette jusqu'à son premier paquet RTP, `unmute` à son arrivée (#12236). */
export type SilentTrack = FakeTrack & { muted: boolean; addEventListener: (type: string, listener: () => void) => void; receivePacket: () => void };

export const silentTrack = (kind: 'audio' | 'video'): SilentTrack => {
  const listeners: Array<() => void> = [];
  const self: SilentTrack = {
    kind,
    enabled: true,
    readyState: 'live',
    onended: null,
    muted: true,
    stop: () => (self.readyState = 'ended'),
    end: () => (self.readyState = 'ended'),
    addEventListener: (type, listener) => void (type === 'unmute' && listeners.push(listener)),
    receivePacket: () => {
      self.muted = false;
      listeners.splice(0).forEach((listener) => listener());
    },
  };
  return self;
};

/* Doublure de `MediaStream` : happy-dom n'en fournit pas. */
export const stream = (tracks: readonly FakeTrack[]): MediaStream => {
  let list = [...tracks];
  const fake = {
    getTracks: () => list,
    getAudioTracks: () => list.filter((t) => t.kind === 'audio'),
    getVideoTracks: () => list.filter((t) => t.kind === 'video'),
    addTrack: (t: FakeTrack) => (list = [...list, t]),
    removeTrack: (t: FakeTrack) => (list = list.filter((x) => x !== t)),
  };
  return fake as unknown as MediaStream;
};

export type FakeLink = PeerLink & { readonly deps: PeerLinkDeps; readonly iceServers: Array<readonly RTCIceServer[]>; offers: number; restarts: number; firstRestarts: number; closed: boolean; received: string[]; sent: unknown[] };

export function harness(options: { readonly acks?: Record<string, unknown>; readonly activeCallId?: string | null; readonly mediaError?: Error; readonly videoRefused?: Error; readonly displayError?: Error; readonly quality?: () => QualityTick | null; readonly random?: number; readonly cameraEffects?: CameraEffectsPort; readonly acquireMedia?: CallEngineDeps['acquireMedia']; readonly acquireCamera?: CallEngineDeps['acquireCamera']; readonly acquireCameraDevice?: CallEngineDeps['acquireCameraDevice']; readonly acquireMicrophone?: CallEngineDeps['acquireMicrophone']; readonly onJoinRefusedEnded?: CallEngineDeps['onJoinRefusedEnded']; readonly reports?: CallReports; readonly mediaGranted?: CallEngineDeps['mediaGranted']; readonly ringWarmup?: boolean; readonly previewConsents?: CallPreviewConsentStore; readonly viewer?: string; readonly servesPlaintext?: CallEngineDeps['servesPlaintext'] } = {}) {
  resetCallTransportForTests();
  let qualityDeps: QualityLoopDeps | null = null;
  const store: CallStoreApi = createCallStore();
  const emitted: Array<readonly [string, unknown]> = [];
  const requested: Array<readonly [string, unknown]> = [];
  const links: FakeLink[] = [];
  const timers = new Map<number, { fn: () => void; at: number }>();
  const tones: string[] = [];
  const displays: FakeTrack[] = [];
  const cameras: FakeTrack[] = [];
  const remembered: string[] = [];
  const notices = createCallNoticeStore();
  const repeats: Array<{ readonly fn: () => void; readonly ms: number; stopped: boolean }> = [];
  const networkListeners: Array<() => void> = [];
  const pathListeners: Array<() => void> = [];
  const socket = { reconnects: 0 };
  let clock = 1_000;
  let nextTimer = 1;
  const acks: Record<string, unknown> = { [CLIENT_EVENTS.CALL_INITIATE]: { success: true, data: { callId: 'call-1', mode: 'p2p', iceServers: [{ urls: 'stun:stun.example' }] } }, [CLIENT_EVENTS.CALL_JOIN]: { success: true, data: { callSession: { participants: [] }, iceServers: [] } }, ...options.acks };

  const transport: CallTransport = {
    connected: () => true,
    reconnect: () => void (socket.reconnects += 1),
    emit: (event, payload) => void emitted.push([event, payload]),
    request: async (event, payload) => {
      requested.push([event, payload]);
      return acks[event] ?? { success: true, data: {} };
    },
  };
  const binding = bindCallTransport(transport);

  const deps: CallEngineDeps = {
    store,
    transport: () => transport,
    viewerId: () => options.viewer ?? ME,
    servesPlaintext: options.servesPlaintext ?? (() => true),
    fetchActiveCallId: async () => options.activeCallId ?? null,
    acquireMedia: options.acquireMedia ?? (async ({ video, onCameraFailed }) => {
      if (options.mediaError !== undefined) throw options.mediaError;
      if (video && options.videoRefused !== undefined) {
        onCameraFailed?.(mediaFailureOf(options.videoRefused));
        return stream([track('audio')]);
      }
      return stream(video ? [track('audio'), track('video')] : [track('audio')]);
    }),
    acquireCamera:
      options.acquireCamera ??
      (async () => {
        const camera = track('video');
        cameras.push(camera);
        return camera as unknown as MediaStreamTrack;
      }),
    acquireCameraDevice:
      options.acquireCameraDevice ??
      (async () => {
        const camera = track('video');
        cameras.push(camera);
        return camera as unknown as MediaStreamTrack;
      }),
    ...(options.acquireMicrophone === undefined ? {} : { acquireMicrophone: options.acquireMicrophone }),
    rememberCamera: (deviceId) => void remembered.push(deviceId),
    controlState: { reactions: createCallReactionStore(), notices },
    acquireDisplay: async () => {
      if (options.displayError !== undefined) throw options.displayError;
      const display = track('video');
      displays.push(display);
      return display as unknown as MediaStreamTrack;
    },
    createLink: (linkDeps) => {
      const link: FakeLink = {
        deps: linkDeps,
        iceServers: [],
        offers: 0,
        restarts: 0,
        firstRestarts: 0,
        closed: false,
        received: [],
        sent: [],
        offer: async () => void (link.offers += 1),
        answer: async () => void link.received.push('answer-released'),
        receiveDescription: async (description) => void link.received.push(description.type),
        receiveCandidate: async () => void link.received.push('candidate'),
        setVideoTrack: async (sent) => void link.sent.push(sent),
        setAudioTrack: async (sent) => void link.sent.push(sent),
        setIceServers: (servers) => void link.iceServers.push(servers),
        restartIce: (options) => void ((link.restarts += 1), options?.firstNegotiation === true && (link.firstRestarts += 1)),
        connection: () => ({}) as RTCPeerConnection,
        close: () => void (link.closed = true),
      };
      links.push(link);
      return link;
    },
    createStream: (tracks) => stream(tracks as unknown as FakeTrack[]),
    now: () => clock,
    schedule: (fn, ms) => {
      const id = nextTimer++;
      timers.set(id, { fn, at: clock + ms });
      return id;
    },
    cancel: (handle) => void timers.delete(handle as number),
    repeat: (fn, ms) => repeats.push({ fn, ms, stopped: false }) - 1,
    stopRepeat: (handle) => {
      const entry = repeats[handle as number];
      if (entry !== undefined) entry.stopped = true;
    },
    createQualityLoop: (deps) => {
      qualityDeps = deps;
      return { tick: async () => options.quality?.() ?? null };
    },
    watchNetwork: (onChange) => {
      networkListeners.push(onChange);
      return () => void networkListeners.splice(networkListeners.indexOf(onChange), 1);
    },
    watchNetworkPath: (onChange) => {
      pathListeners.push(onChange);
      return () => void pathListeners.splice(pathListeners.indexOf(onChange), 1);
    },
    platform: () => 'web',
    reports: options.reports ?? { final: (telemetry, context, send) => send(analyticsPayload(telemetry, { ...context, deviceModel: 'Chrome · Linux' })), quality: (callId, total, at, send) => send(qualityReport(callId, total, at)) },
    tones: { start: (kind) => void tones.push(`start:${kind}`), stop: () => void tones.push('stop'), cue: (kind) => void tones.push(`cue:${kind}`), prime: () => undefined },
    ringLabel: () => 'Appel entrant',
    random: () => options.random ?? 0.99,
    createExtras: createEngineExtras,
    createQuality: createEngineQuality,
    createConnectWatch: createEngineConnectWatch,
    createPreview: createEnginePreview,
    createCaptions: (ctx) => createCaptions(ctx, { speech: null, language: () => 'fr', prism: () => ['fr'], viewerName: () => 'Moi', newId: () => 'w-1', elapsed: () => clock, serverMayHearCaptions: () => true }),
    ...(options.cameraEffects === undefined ? {} : { cameraEffects: options.cameraEffects }),
    previewConsents: options.previewConsents ?? createCallPreviewConsentStore(null),
    ringWarmup: options.ringWarmup === true,
    ...(options.mediaGranted === undefined ? {} : { mediaGranted: options.mediaGranted }),
    ...(options.onJoinRefusedEnded === undefined ? {} : { onJoinRefusedEnded: options.onJoinRefusedEnded }),
  };
  const engine = createCallEngine(deps);

  const advance = (ms: number): void => {
    clock += ms;
    for (const [id, timer] of [...timers.entries()].sort((a, b) => a[1].at - b[1].at)) {
      if (timer.at <= clock) {
        timers.delete(id);
        timer.fn();
      }
    }
  };
  const call = () => store.getState().call;
  const names = (list: ReadonlyArray<readonly [string, unknown]>) => list.map(([event]) => event);
  const linkState = (link: FakeLink, state: LinkState) => link.deps.onState(state);
  const sampleQuality = async (): Promise<void> => {
    for (const entry of repeats.filter((candidate) => candidate.ms === QUALITY_INTERVAL_MS && !candidate.stopped)) entry.fn();
    await flush();
  };
  const heartbeats = (): number => repeats.filter((entry) => entry.ms === HEARTBEAT_INTERVAL_MS && !entry.stopped).length;
  const networkChanged = (): void => networkListeners.forEach((listener) => listener());
  const networkPathChanged = (): void => [...pathListeners].forEach((listener) => listener());

  const timer = { now: () => clock, schedule: (ms: number, fn: () => void): (() => void) => {
    const handle = deps.schedule(fn, ms);
    return () => deps.cancel(handle);
  } };

  return { engine, store, elapsed: () => clock, timer, emitted, requested, heartbeats, links, tones, displays, cameras, remembered, notices, advance, call, names, linkState, binding, sampleQuality, networkChanged, networkPathChanged, socket, qualityDeps: () => qualityDeps };
}

export const DIRECT: StartCallRequest = { conversationId: 'c-1', media: 'audio', title: 'Amina', avatar: null, isGroup: false };

export const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
