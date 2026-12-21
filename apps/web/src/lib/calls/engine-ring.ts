import type { DecodedInitiated, DecodedPerson, decodeAck } from './call-decode';
import { markNegotiating, createTelemetry } from './call-analytics';
import { isCallLive, type ActiveCall, type CallStoreApi, type WaitingCall } from './call-store';
import type { AcceptOptions, CallEngineDeps, JoinCallRequest } from './engine';
import { baseCall, type Session } from './engine-session';
import { createRingWarm, type RingWarm } from './engine-ring-warm';
import type { EffetDuRefus, JoinSettings } from './join-flights';

/**
 * **LA SONNERIE ENTRANTE ET LE DÉCROCHÉ, DANS LE MOTEUR** (#6382) — sortis de
 * `engine.ts` pour le garder sous son budget de lignes, sans changer un octet de
 * comportement : l'appel qui arrive (`incoming`), le décroché (`accept`), le refus
 * (`decline`) et l'APPEL EN ATTENTE (`answerWaiting`, `declineWaiting`).
 * `engine.ts` reste seul à écrire l'appel : il prête ses accesseurs.
 */

export const INCOMING_RING_SAFETY_MS = 70_000;

/**
 * **UN APPEL REFUSÉ NE RESONNE PAS À LA RECONNEXION** (#24468). Le pont émet
 * `call:check-active` AVANT de rejouer la dette du refus, et la passerelle traite les
 * deux en parallèle : elle relit l'appel encore `ringing` et rejoue `call:initiated`.
 * Sans mémoire, l'appel qu'on vient de refuser sonnait de nouveau, jusqu'au
 * `call:ended` du refus — ou jusqu'au filet de 70 s si la relecture arrivait après lui.
 * Seule une INVITATION explicite (`invitedBy`) le fait resonner : c'est un geste neuf
 * de quelqu'un, pas une relecture. Bornée comme la dette : une anomalie, pas un journal.
 */
const REFUS_RETENUS_MAX = 8;

export type EngineRingDeps = {
  readonly deps: Pick<CallEngineDeps, 'tones' | 'schedule' | 'cancel' | 'now' | 'ringLabel' | 'createStream' | 'ringWarmup' | 'mediaGranted'>;
  readonly store: CallStoreApi;
  readonly read: () => ActiveCall | null;
  readonly write: (call: ActiveCall | null) => void;
  readonly update: (fn: (call: ActiveCall) => ActiveCall) => void;
  readonly session: () => Session;
  /** La génération courante, et son incrément : un geste qui a changé de génération est abandonné. */
  readonly generation: () => number;
  readonly bump: () => number;
  readonly emit: (event: string, payload: unknown) => void;
  readonly resetToIdle: () => void;
  readonly leaveServer: () => void;
  /** Le refus d'un appel : une dette `call:end` `rejected`, rejouée à la reconnexion (#24468). */
  readonly refuse: (callId: string) => void;
  /** `quiet` : l'échec ne finit pas l'appel et ne dit rien (le média d'une sonnerie, #24457). */
  readonly acquire: (video: boolean, facing: 'user', quiet?: boolean) => Promise<MediaStream | null>;
  readonly releaseStale: (stream: MediaStream) => void;
  readonly requestJoin: (callId: string, settings: JoinSettings, effetDuRefus: EffetDuRefus, options?: { readonly onRing?: boolean }) => Promise<ReturnType<typeof decodeAck> | null>;
  readonly afterJoinAck: (ack: ReturnType<typeof decodeAck>) => boolean;
  readonly startHeartbeat: (callId: string) => void;
  readonly joinExisting: (request: JoinCallRequest, callId: string) => Promise<void>;
  readonly mediaSettings: (stream: MediaStream) => JoinSettings;
  readonly remember: (person: DecodedPerson, participantId: string | null, flags?: { readonly micMuted?: boolean; readonly cameraOn?: boolean }) => void;
  readonly ringing: () => void;
};

export type EngineRing = {
  readonly incoming: (event: DecodedInitiated) => void;
  readonly accept: (options?: AcceptOptions) => Promise<void>;
  readonly decline: () => void;
  readonly answerWaiting: () => Promise<void>;
  readonly declineWaiting: () => void;
  /** Le filet de sonnerie entrante s'arrête avec l'appel. */
  readonly stopTimer: () => void;
  /** Un `call:signal` de l'appelant pendant la sonnerie se garde-t-il (#24457) ? */
  readonly holds: RingWarm['holds'];
  readonly heldStream: RingWarm['heldStream'];
};

export function createEngineRing(ctx: EngineRingDeps): EngineRing {
  const { deps, store, read, write, update, session } = ctx;
  let timer: unknown = null;
  const stopTimer = (): void => {
    if (timer !== null) deps.cancel(timer);
    timer = null;
  };

  const refused = new Set<string>();
  const refuse = (callId: string): void => {
    refused.delete(callId);
    refused.add(callId);
    while (refused.size > REFUS_RETENUS_MAX) {
      const oldest = refused.values().next().value;
      if (oldest === undefined) break;
      refused.delete(oldest);
    }
    ctx.refuse(callId);
  };

  const warm = createRingWarm({
    enabled: deps.ringWarmup !== false,
    ...(deps.mediaGranted === undefined ? {} : { mediaGranted: deps.mediaGranted }),
    read,
    update,
    session,
    generation: ctx.generation,
    emit: ctx.emit,
    requestJoin: ctx.requestJoin,
    acquireQuietly: (video) => ctx.acquire(video, 'user', true),
    createStream: deps.createStream,
    discard: ctx.releaseStale,
  });

  const incoming = (event: DecodedInitiated): void => {
    const current = read();
    if (current?.callId === event.callId) return;
    if (refused.has(event.callId) && event.invitedBy === null) return;
    const title = event.isGroup ? (event.conversationTitle ?? event.initiator.name) : event.initiator.name;
    if (isCallLive(current)) {
      const waiting = store.getState().waiting;
      if (waiting !== null && waiting.callId !== event.callId) refuse(event.callId);
      if (waiting === null) {
        const next: WaitingCall = { callId: event.callId, conversationId: event.conversationId, media: event.media, callerName: event.initiator.name, callerAvatar: event.initiator.avatar, callerKey: event.initiator.userId, isGroup: event.isGroup, title };
        store.setState({ waiting: next });
      }
      return;
    }
    ctx.resetToIdle();
    ctx.bump();
    session().iceServers = event.iceServers ?? [];
    session().telemetry = createTelemetry(deps.now());
    write({
      ...baseCall({ conversationId: event.conversationId, media: event.media, title, avatar: event.isGroup ? null : event.initiator.avatar, isGroup: event.isGroup, peerKey: event.isGroup ? null : event.initiator.userId }, 'incoming', { kind: 'incoming' }),
      callId: event.callId,
      callerName: event.invitedBy?.name ?? event.initiator.name,
      initiatorId: event.initiator.userId,
      invitedBy: event.invitedBy?.name ?? null,
    });
    ctx.remember(event.initiator, null, event.initiatorFlags);
    ctx.ringing();
    warm.start(event);
    deps.tones.start('ring', { titleLabel: deps.ringLabel() });
    timer = deps.schedule(() => {
      timer = null;
      if (read()?.callId === event.callId && read()?.phase.kind === 'incoming') ctx.resetToIdle();
    }, INCOMING_RING_SAFETY_MS);
  };

  const accept = async (options?: AcceptOptions): Promise<void> => {
    deps.tones.prime();
    const call = read();
    if (call === null || call.phase.kind !== 'incoming' || call.callId === null) return;
    const callId = call.callId;
    deps.tones.stop();
    stopTimer();
    const token = ctx.generation();
    session().telemetry = markNegotiating(session().telemetry, deps.now());
    write({ ...call, phase: { kind: 'connecting' }, micMuted: options?.micMuted === true });
    const video = call.media === 'video' && options?.audioOnly !== true;
    const warmed = await warm.media(video);
    const stream = warmed ?? (await ctx.acquire(video, 'user'));
    if (stream !== null && token !== ctx.generation()) ctx.releaseStale(stream);
    if (token !== ctx.generation()) return;
    if (stream === null) {
      refuse(callId);
      return;
    }
    const muted = options?.micMuted === true;
    if (warmed !== null) for (const microphone of stream.getAudioTracks()) microphone.enabled = !muted;
    update((current) => ({ ...current, localStream: stream, cameraOn: stream.getVideoTracks().length > 0 }));
    warm.pickUp(stream);
    const ack = await ctx.requestJoin(callId, ctx.mediaSettings(stream), 'ferme-l-appel');
    if (ack === null || token !== ctx.generation()) return;
    warm.corrections(callId, stream, muted);
    if (ctx.afterJoinAck(ack)) ctx.startHeartbeat(callId);
  };

  const decline = (): void => {
    const call = read();
    if (call === null || call.callId === null) return;
    refuse(call.callId);
    ctx.resetToIdle();
  };

  const answerWaiting = async (): Promise<void> => {
    const waiting = store.getState().waiting;
    if (waiting === null) return;
    store.setState({ waiting: null });
    ctx.leaveServer();
    ctx.resetToIdle();
    const token = ctx.bump();
    session().telemetry = createTelemetry(deps.now());
    write({
      ...baseCall({ conversationId: waiting.conversationId, media: waiting.media, title: waiting.title, avatar: waiting.callerAvatar, isGroup: waiting.isGroup, peerKey: waiting.isGroup ? null : (waiting.callerKey ?? null) }, 'incoming', { kind: 'connecting' }),
      callId: waiting.callId,
      callerName: waiting.callerName,
    });
    await ctx.joinExisting({ conversationId: waiting.conversationId, media: waiting.media, title: waiting.title, avatar: waiting.callerAvatar, isGroup: waiting.isGroup, callId: waiting.callId }, waiting.callId);
    if (token !== ctx.generation()) return;
  };

  const declineWaiting = (): void => {
    const waiting = store.getState().waiting;
    if (waiting === null) return;
    store.setState({ waiting: null });
    refuse(waiting.callId);
  };

  return { incoming, accept, decline, answerWaiting, declineWaiting, stopTimer, holds: warm.holds, heldStream: warm.heldStream };
}
