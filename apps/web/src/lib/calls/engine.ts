import type { CallReactionEmoji } from '@meeshy/shared/types/call-control-law';
import { CALL_REJOIN_GRACE_MS } from '@meeshy/shared/types/call-rules';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import {
  decodeAck,
  decodeCallId,
  decodeForceLeave,
  decodeEnded,
  decodeError,
  decodeIceRefresh,
  decodeIceServers,
  decodeInitiated,
  decodeMediaToggled,
  decodeParticipantJoined,
  decodeParticipantLeft,
  decodeSessionMembers,
  decodeSessionPlace,
  decodeSignal,
  mapServerEndReason,
  type DecodedInitiated,
  type DecodedPerson,
} from './call-decode';
import { createTelemetry, markCaptions, markConnected, markEffects, markNegotiating, markNetworkChange, markReconnecting, withCodec, withMedia, withSample, type CallReports } from './call-analytics';
import { mediaFailureOf, stopStream, type Facing, type MediaFailure } from './call-media';
import { createJoinFlights, type EffetDuRefus, type JoinSettings } from './join-flights';
import {
  adoptJoinedSession,
  callStore,
  isCallLive,
  meshPhase,
  patchMember,
  withMember,
  withoutMember,
  type ActiveCall,
  type CallEndReason,
  type CallMedia,
  type CallStoreApi,
  type WaitingCall,
} from './call-store';
import type { CaptionsContext, CaptionsPort } from './call-captions-controller';
import { PASSTHROUGH_EFFECTS, type CameraEffectsPort } from './camera-effects';
import { feedbackActions, feedbackPromptFor, type CallFeedbackIssue, type CallFeedbackRating } from './call-feedback';
import { recordingNote, withJournalNote, withMediaJournal } from './call-journal-notes';
import { peerAlert } from './call-peer-alerts';
import type { QualityLoop, QualityLoopDeps } from './call-quality-loop';
import type { playCue, primeTones, startTone, stopTone } from './call-tones';
import { listenCallEvents, type CallTransport } from './call-transport';
import { callNoticeStore, callReactionStore, showNotice, type CallNoticeStoreApi, type CallReactionStoreApi } from './call-control-state';
import { createEngineCamera } from './engine-camera';
import { createEngineControls } from './engine-controls';
import { createNetworkRecovery, watchBrowserNetworkPath } from './call-network-recovery';
import { videoCodecProbe } from './call-codec-probe';
import { createEnginePreview } from './engine-preview';
import { loadDefaultEngineDeps } from './engine-defaults';
import { baseCall, emptySession } from './engine-session';
import { endedScreenMs, voicemailOfferOf } from './call-actions';
import type { LinkState, OutgoingSignal, PeerLink, PeerLinkDeps } from './peer-link';

/**
 * **LE MOTEUR D'APPEL DU WEB** (#6382, #3721) — la machine de
 * `CallManager.swift` portée au navigateur, contre la signalisation que la
 * passerelle sert déjà (`CallEventsHandler.ts`). Chargé à la demande
 * (`call-actions.ts`, ou `call-transport.ts` quand un appel arrive) : WebRTC
 * ne coûte rien à qui n'appelle pas.
 *
 * **Qui offre à qui.** Le membre DÉJÀ dans l'appel envoie l'offre au nouveau
 * venu quand `call:participant-joined` le lui annonce ; le nouveau venu ne
 * fait que répondre. C'est la convention d'iOS (`CallManager.swift:5086`), et
 * c'est elle qui rend le maillage d'un appel de groupe déterministe : chaque
 * paire a exactement un offrant, sans collision au départ.
 *
 * Minuteries, reprises d'iOS : 45 s de sonnerie sortante sans réponse
 * (`outgoingRingTimeoutSeconds`), 10 s pour qu'un accusé revienne, un
 * battement toutes les 10 s pendant l'appel (la passerelle ferme un appel
 * sans battement), l'écran de fin tenu 2,5 s.
 */

export const OUTGOING_RING_TIMEOUT_MS = 45_000;
export const INCOMING_RING_SAFETY_MS = 70_000;
export const ACK_TIMEOUT_MS = 10_000;
/** Au plus huit dettes de départ retenues : une anomalie de réseau, pas une file de travail (#23536). */
const DEPARTS_DUS_MAX = 8;

/** Décrocher (P17) : caméra coupée (« Sans vidéo »), micro coupé — choisis AVANT de décrocher, rien ne part avant. */
export type AcceptOptions = { readonly audioOnly?: boolean; readonly micMuted?: boolean };
export const HEARTBEAT_INTERVAL_MS = 10_000;
export const ENDED_SCREEN_MS = 2_500;
export const ENDED_RETRY_SCREEN_MS = 8_000;
export const QUALITY_INTERVAL_MS = 2_000;
export const QUALITY_REPORT_MS = 5_000;
/** Un duo dont le lien est perdu attend le retour du pair le temps de la grâce du serveur, plus une marge (#9111). */
export const REJOIN_GIVE_UP_MS = CALL_REJOIN_GRACE_MS + 15_000;

export type StartCallRequest = {
  readonly conversationId: string;
  readonly media: CallMedia;
  readonly title: string;
  readonly avatar: string | null;
  readonly isGroup: boolean;
  /** Le compte du pair d'un appel direct (#10956) ; absent pour un groupe. */
  readonly peerKey?: string | null;
};

export type JoinCallRequest = StartCallRequest & { readonly callId: string | null };

/**
 * Un pair revenu (rechargé, relancé, reconnecté) offre depuis un lien NEUF,
 * dont l'époque repart de 1 (#9111) : l'ancien lien, déjà établi, ne
 * l'accepterait jamais (`isStaleEpoch`) — il cède la place à un lien neuf.
 */
export function isFreshLinkOffer(signal: { readonly kind: string; readonly type?: string; readonly epoch: number }, link: string | undefined): boolean {
  return signal.kind === 'description' && signal.type === 'offer' && signal.epoch <= 1 && (link === 'connected' || link === 'reconnecting' || link === 'failed');
}

export type CallEngineDeps = {
  readonly store: CallStoreApi;
  readonly transport: () => CallTransport | null;
  readonly viewerId: () => string;
  readonly fetchActiveCallId: (conversationId: string) => Promise<string | null>;
  readonly acquireMedia: (options: { readonly video: boolean; readonly facing: Facing; readonly onCameraFailed?: (failure: MediaFailure) => void }) => Promise<MediaStream>;
  readonly acquireCamera: (facing: Facing) => Promise<MediaStreamTrack>;
  /** Une caméra EXIGÉE par son identifiant (#9094, `acquireChosenInput`). */
  readonly acquireCameraDevice: (deviceId: string) => Promise<MediaStreamTrack>;
  /** La caméra choisie a répondu : elle devient la préférée (#8046). */
  readonly rememberCamera: (deviceId: string) => void;
  /** La piste de l'écran choisi (#8063) — rejette quand l'utilisateur annule le choix. */
  readonly acquireDisplay: () => Promise<MediaStreamTrack>;
  readonly createLink: (deps: PeerLinkDeps) => PeerLink;
  readonly createStream: (tracks: readonly MediaStreamTrack[]) => MediaStream;
  readonly now: () => number;
  readonly schedule: (fn: () => void, ms: number) => unknown;
  readonly cancel: (handle: unknown) => void;
  readonly repeat: (fn: () => void, ms: number) => unknown;
  readonly stopRepeat: (handle: unknown) => void;
  readonly tones: { readonly start: typeof startTone; readonly stop: typeof stopTone; readonly cue: typeof playCue; readonly prime: typeof primeTones };
  readonly ringLabel: () => string;
  readonly createQualityLoop: (deps: QualityLoopDeps) => QualityLoop;
  /** Chaque changement de réseau (`online`, le type de connexion) — rend le désabonnement. */
  readonly watchNetwork: (onChange: () => void) => () => void;
  /** Le CHEMIN réseau qui change (#19776) — la socket est recyclée et ICE relancé ; le navigateur par défaut. */
  readonly watchNetworkPath?: (onChange: () => void) => () => void;
  readonly platform: () => string;
  readonly reports: CallReports;
  /** Le tirage de l'échantillon de la note d'après-appel (#8072) ; `Math.random` par défaut. */
  readonly random?: () => number;
  /** Les sous-titres d'un appel (#8048) — un chunk à part, chargé au premier besoin. */
  readonly createCaptions: (ctx: CaptionsContext) => CaptionsPort;
  /** Les effets de ma vidéo (#8442) — la caméra passe par eux avant de partir. */
  readonly cameraEffects?: CameraEffectsPort;
  /** Ce que montrent les contrôles d'un appel (#8433, #8438, #8439) — les magasins de l'application par défaut. */
  readonly controlState?: { readonly reactions: CallReactionStoreApi; readonly notices: CallNoticeStoreApi };
  /** Le serveur dit FINI l'appel qu'on rejoignait (join refusé CALL_ENDED, #19778) : ce qui l'offrait encore se répare. */
  readonly onJoinRefusedEnded?: (ended: { readonly conversationId: string; readonly callId: string }) => void;
};

export type CallEngine = {
  readonly start: (request: StartCallRequest) => Promise<void>;
  readonly join: (request: JoinCallRequest) => Promise<void>;
  readonly accept: (options?: AcceptOptions) => Promise<void>;
  readonly decline: () => void;
  readonly hangup: () => void;
  readonly toggleMic: () => void;
  readonly toggleCamera: () => Promise<void>;
  readonly switchCamera: () => Promise<void>;
  /** Une caméra choisie par son identifiant (#9094) — la piste envoyée est remplacée, sans renégociation. */
  readonly selectCamera: (deviceId: string) => Promise<void>;
  /** Partager l'écran, ou arrêter le partage (#8063). */
  readonly toggleScreen: () => Promise<void>;
  /** Un périphérique choisi en cours d'appel (#8046) : la piste, déjà acquise, remplace l'actuelle. */
  readonly replaceInput: (kind: 'camera' | 'microphone', track: MediaStreamTrack) => Promise<void>;
  readonly setDisplay: (display: ActiveCall['display']) => void;
  readonly toggleCaptions: () => void;
  /** Un effet a changé (#8442) : la caméra envoyée le suit, piste remplacée sur chaque lien si besoin. */
  readonly refreshEffects: () => Promise<void>;
  readonly answerWaiting: () => Promise<void>;
  readonly declineWaiting: () => void;
  readonly retry: () => Promise<void>;
  readonly dismiss: () => void;
  /** La note d'après-appel (#8072) : part par `call:quality-feedback` et ferme la demande. */
  readonly rate: (rating: CallFeedbackRating, issues: readonly CallFeedbackIssue[]) => void;
  readonly skipRating: () => void;
  /** L'appelé active le son de l'aperçu (#8627) : la sonnerie se tait. */
  readonly hearPreview: () => void;
  /** Faire sonner un ami dans l'appel en cours (#8433). */
  readonly invite: (person: DecodedPerson) => Promise<void>;
  /** Couper le micro d'un participant, quand on modère l'appel (#8438). */
  readonly muteParticipant: (userId: string) => Promise<void>;
  /** Envoyer une réaction (#8439) ; `false` quand le débit ou l'état l'interdit. */
  readonly react: (emoji: CallReactionEmoji) => boolean;
  readonly handle: (event: string, payload: unknown) => void;
  readonly reauthenticated: () => void;
  readonly dispose: () => void;
};

export function createCallEngine(deps: CallEngineDeps): CallEngine {
  const { store } = deps;
  let session = emptySession();
  let localStream: MediaStream | null = null;
  /** La caméra gardée vivante pendant MON partage : aperçu local seulement, jamais émise (S2.8). */
  let shareCamera: MediaStreamTrack | null = null;
  let endedTimer: unknown = null;
  let incomingTimer: unknown = null;
  let generation = 0;
  let screenPicking = false;
  const joinFlights = createJoinFlights();

  const read = (): ActiveCall | null => store.getState().call;
  const write = (call: ActiveCall | null): void => store.setState({ call });
  const update = (fn: (call: ActiveCall) => ActiveCall): void => {
    const call = read();
    if (call !== null) write(withMediaJournal(call, fn(call), deps.viewerId(), deps.now()));
  };
  const emit = (event: string, payload: unknown): void => deps.transport()?.emit(event, payload);
  const request = async (event: string, payload: unknown): Promise<unknown> => {
    const transport = deps.transport();
    if (transport === null) return null;
    try {
      return await transport.request(event, payload, ACK_TIMEOUT_MS);
    } catch {
      return null;
    }
  };

  const clear = (handle: unknown): null => {
    if (handle !== null) deps.cancel(handle);
    return null;
  };

  const stopTimers = (): void => {
    session.ringTimer = clear(session.ringTimer);
    session.lostTimer = clear(session.lostTimer);
    if (session.heartbeat !== null) deps.stopRepeat(session.heartbeat);
    session.heartbeat = null;
    if (session.qualityTimer !== null) deps.stopRepeat(session.qualityTimer);
    session.qualityTimer = null;
    session.loop = null;
    session.unwatchNetwork?.();
    session.unwatchNetwork = null;
    for (const timer of session.alertTimers.values()) deps.cancel(timer);
    session.alertTimers.clear();
    session.recordingPeers.clear();
    session.captions?.stop(false);
    incomingTimer = clear(incomingTimer);
    controls.reset();
  };

  const effects = deps.cameraEffects ?? PASSTHROUGH_EFFECTS;
  const noteEffects = (): void => void (session.telemetry = markEffects(session.telemetry, effects.used()));
  const withEffects = async (camera: MediaStreamTrack): Promise<MediaStreamTrack> => {
    const sent = await effects.wrap(camera);
    noteEffects();
    return sent;
  };
  const swapTrack = (stream: MediaStream, from: MediaStreamTrack, to: MediaStreamTrack): void => {
    if (from === to) return;
    stream.removeTrack(from);
    stream.addTrack(to);
  };

  /** Remplace la piste vidéo envoyée sur chaque lien — `replaceTrack`, sans renégociation. */
  const applyVideoTrack = async (next: MediaStreamTrack): Promise<void> => {
    const stream = localStream;
    const current = stream?.getVideoTracks()[0];
    if (stream === null || current === undefined || current === next) return;
    swapTrack(stream, current, next);
    await Promise.all([...session.links.values()].map((link) => link.setVideoTrack(next).catch(() => undefined)));
    update((call) => ({ ...call, localStream: deps.createStream(stream.getTracks()) }));
  };

  /**
   * Un traitement d'effets MORT en cours d'appel (#9187) : la caméra brute
   * reprend la place de la piste traitée, sur chaque lien, sans renégociation.
   */
  effects.onFailure((camera) => {
    const call = read();
    if (call === null || !call.cameraOn || call.screenSharing) return;
    void applyVideoTrack(camera);
  });

  const teardownMedia = (): void => {
    preview.close();
    for (const link of session.links.values()) link.close();
    session.links.clear();
    for (const track of localStream?.getVideoTracks() ?? []) effects.release(track);
    if (shareCamera !== null) effects.release(shareCamera);
    shareCamera = null;
    stopStream(localStream);
    localStream = null;
  };

  /** Le micro obtenu par un appel déjà raccroché : rendu aussitôt, jamais adopté (#3575). */
  const releaseStale = (stream: MediaStream): void => {
    for (const track of stream.getVideoTracks()) effects.release(track);
    stopStream(stream);
    if (localStream === stream) localStream = null;
  };

  const resetToIdle = (): void => {
    joinFlights.forget();
    endedTimer = clear(endedTimer);
    stopTimers();
    teardownMedia();
    deps.tones.stop();
    session = emptySession();
    write(null);
  };

  /**
   * Toute fin passe ici : sons coupés, liens fermés, écran de fin tenu un instant.
   *
   * **ET LA JOINTURE ENCORE EN VOL GARDE SA DETTE, QUELLE QUE SOIT LA FIN** (#23443).
   * `clear()` l'oubliait INCONDITIONNELLEMENT : à l'arrivée de son accusé, `settle` la
   * classait `abandoned` sans dette, aucun `call:end` ne partait, et une participation
   * admise restait — les autres la voient, et aucun ramasse-miettes du dépôt ne balaie
   * par PARTICIPANT.
   *
   * `abandon` est posé ici SANS exception, et l'audit adversarial du premier jet a montré
   * pourquoi. Ce jet exemptait `call:ended` et `call:force-leave`, au motif que la
   * passerelle y a déjà fermé la participation : **c'est faux dès qu'une jointure est en
   * vol** — on ne ferme pas une ligne qui n'existe pas encore, et la jointure la crée
   * ensuite. Sur `reason: 'removed'`, un exclu rejoignait la room, était diffusé
   * `participant-joined` à tous les pairs, et rien ne l'en sortait pour le reste de
   * l'appel. L'exemption était en prime REDONDANTE : sur un appel réellement terminal,
   * l'accusé de la jointure est `CALL_ENDED`, que `admitted` refuse déjà.
   *
   * Un raccroché local est déjà passé par `leaveServer`, dont la dette (parfois
   * `call:leave` en groupe) n'est pas écrasée — `abandon` ne rend `true` qu'avec une
   * jointure COURANTE.
   */
  const finish = (reason: CallEndReason, detail: string | null = null, durationSec: number | null = null): void => {
    const call = read();
    if (call === null || call.phase.kind === 'ended') return;
    joinFlights.abandon(CLIENT_EVENTS.CALL_END);
    const retry = session.retry;
    if (call.callId !== null) deps.reports.final(session.telemetry, { callId: call.callId, now: deps.now(), isVideo: call.media === 'video', endReason: reason, platform: deps.platform() }, (payload) => emit(CLIENT_EVENTS.CALL_ANALYTICS, payload));
    stopTimers();
    teardownMedia();
    deps.tones.stop();
    if (call.phase.kind === 'connected' || call.phase.kind === 'reconnecting') deps.tones.cue('ended');
    const elapsed = durationSec ?? (call.connectedAt === null ? null : Math.max(0, Math.round((deps.now() - call.connectedAt) / 1000)));
    const ended: ActiveCall = { ...call, phase: { kind: 'ended', reason, detail }, endedDurationSec: elapsed, localStream: null, cameraPreview: null, remoteStreams: {}, screenSharing: false };
    write(ended);
    const feedback = feedbackPromptFor({ call, reason, durationSec: elapsed, troubled: session.troubled, random: (deps.random ?? Math.random)() });
    if (feedback !== null) store.setState({ feedback });
    session = { ...emptySession(), retry };
    const retryable = retry !== null && (reason === 'failed' || reason === 'connectionLost' || reason === 'missed' || reason === 'busy');
    endedTimer = clear(endedTimer);
    endedTimer = deps.schedule(() => {
      endedTimer = null;
      if (read()?.phase.kind === 'ended') write(null);
    }, endedScreenMs({ voicemail: voicemailOfferOf(ended) !== null, retryable, retryMs: ENDED_RETRY_SCREEN_MS, plainMs: ENDED_SCREEN_MS }));
  };

  const startHeartbeat = (callId: string): void => {
    if (session.heartbeat !== null) return;
    session.heartbeat = deps.repeat(() => emit(CLIENT_EVENTS.CALL_HEARTBEAT, { callId }), HEARTBEAT_INTERVAL_MS);
  };

  const refreshPhase = (): void => {
    const call = read();
    if (call === null || call.phase.kind === 'ended' || call.phase.kind === 'incoming') return;
    const mesh = meshPhase(call.members);
    if (mesh === null) return;
    if (mesh === 'connected' && call.phase.kind !== 'connected') {
      deps.tones.stop();
      if (call.connectedAt === null) deps.tones.cue('connected');
      session.ringTimer = clear(session.ringTimer);
      session.lostTimer = clear(session.lostTimer);
      write({ ...call, phase: { kind: 'connected' }, connectedAt: call.connectedAt ?? deps.now() });
      preview.close();
      if (session.mutedWhileRinging && call.micMuted) toggleMic();
      session.mutedWhileRinging = false;
      session.telemetry = markConnected(session.telemetry, deps.now());
      startQuality();
      return;
    }
    if (mesh === 'reconnecting' && call.phase.kind === 'connected') {
      session.troubled = true;
      write({ ...call, phase: { kind: 'reconnecting' } });
      return;
    }
    if (mesh === 'connecting' && call.phase.kind === 'outgoing') {
      deps.tones.stop();
      session.ringTimer = clear(session.ringTimer);
      write({ ...call, phase: { kind: 'connecting' } });
    }
  };

  const remember = (person: DecodedPerson, participantId: string | null, flags?: { readonly micMuted?: boolean; readonly cameraOn?: boolean }): void => {
    if (person.userId === deps.viewerId()) return;
    if (participantId !== null) session.participantIds.set(participantId, person.userId);
    if (participantId !== null) session.currentRows.set(person.userId, participantId);
    update((call) => {
      const current = call.members[person.userId];
      return withMember(call, {
        userId: person.userId,
        name: person.name !== '' ? person.name : (current?.name ?? ''),
        avatar: person.avatar ?? current?.avatar ?? null,
        micMuted: flags?.micMuted ?? current?.micMuted ?? false,
        cameraOn: flags?.cameraOn ?? current?.cameraOn ?? false,
        screenSharing: current?.screenSharing ?? false,
        weakNetwork: current?.weakNetwork ?? false,
        capturing: current?.capturing ?? false,
        link: current?.link ?? 'waiting',
      });
    });
  };

  const dropLink = (userId: string): void => {
    session.links.get(userId)?.close();
    session.links.delete(userId);
  };

  const dropPeer = (userId: string): void => {
    dropLink(userId);
    update((current) => withoutMember(current, userId));
  };

  const onLinkState = (userId: string, state: LinkState): void => {
    const call = read();
    if (call === null || call.phase.kind === 'ended') return;
    if (state === 'failed') {
      const others = [...session.links.keys()].filter((id) => id !== userId);
      if (call.isGroup && others.length > 0) dropPeer(userId);
      else awaitRejoin(userId);
      return;
    }
    const before = call.members[userId]?.link;
    update((current) => patchMember(current, userId, { link: state }));
    const callId = call.callId;
    if (callId !== null && state === 'reconnecting' && before === 'connected') {
      session.telemetry = markReconnecting(session.telemetry);
      emit(CLIENT_EVENTS.CALL_RECONNECTING, { callId, participantId: deps.viewerId(), attempt: 1 });
    }
    if (callId !== null && state === 'connected' && before === 'reconnecting') {
      emit(CLIENT_EVENTS.CALL_RECONNECTED, { callId, participantId: deps.viewerId() });
    }
    refreshPhase();
  };

  /** Un lien perdu en duo n'est pas une fin (#9111) : le pair peut revenir tant que la grâce du serveur court ; passé elle, on QUITTE. */
  const awaitRejoin = (userId: string): void => {
    session.troubled = true;
    update((current) => patchMember({ ...current, phase: { kind: 'reconnecting' } }, userId, { link: 'reconnecting' }));
    session.lostTimer ??= deps.schedule(() => {
      session.lostTimer = null;
      if (read()?.phase.kind === 'reconnecting') hangupWith('connectionLost', CLIENT_EVENTS.CALL_LEAVE);
    }, REJOIN_GIVE_UP_MS);
  };

  const linkTo = (userId: string): PeerLink | null => {
    const existing = session.links.get(userId);
    if (existing !== undefined) return existing;
    const call = read();
    const stream = localStream;
    if (call === null || call.callId === null || stream === null) return null;
    const callId = call.callId;
    const token = generation;
    const link = deps.createLink({
      localUserId: deps.viewerId(),
      remoteUserId: userId,
      iceServers: session.iceServers,
      localStream: stream,
      send: (signal: OutgoingSignal) => {
        if (token !== generation) return;
        emit(CLIENT_EVENTS.CALL_SIGNAL, { callId, signal: { ...signal, from: deps.viewerId(), to: userId } });
      },
      onRemoteStream: (remote) => {
        if (token !== generation) return;
        update((current) => ({ ...current, remoteStreams: { ...current.remoteStreams, [userId]: deps.createStream(remote.getTracks()) } }));
      },
      onState: (state) => {
        if (token === generation) onLinkState(userId, state);
      },
      onChannel: (channel) => (token === generation ? captions()?.attach(userId, channel) : undefined),
    });
    session.links.set(userId, link);
    return link;
  };

  const preview = createEnginePreview({ read, update, emit, viewerId: deps.viewerId, createLink: deps.createLink, createStream: deps.createStream, localStream: () => localStream, iceServers: () => session.iceServers, silenceRing: deps.tones.stop });

  const leaveServer = (event: string = CLIENT_EVENTS.CALL_END): void => {
    if (joinFlights.abandon(event)) return;
    const callId = read()?.callId ?? null;
    if (callId === null) return;
    void request(event, { callId });
  };

  const hangupWith = (reason: CallEndReason, event?: string): void => {
    leaveServer(event);
    finish(reason);
  };

  const startQuality = (): void => {
    if (session.qualityTimer !== null) return;
    session.loop = deps.createQualityLoop({
      links: () => [...session.links.entries()].map(([userId, link]) => [userId, link.connection()] as const),
      wantsVideo: () => (localStream?.getVideoTracks().length ?? 0) > 0,
      sharingScreen: () => read()?.screenSharing === true,
      now: deps.now,
    });
    const unwatchTelemetry = deps.watchNetwork(() => void (session.telemetry = markNetworkChange(session.telemetry)));
    const recover = createNetworkRecovery({ now: deps.now, reconnect: () => deps.transport()?.reconnect?.(), links: () => session.links.values() });
    const unwatchPath = (deps.watchNetworkPath ?? watchBrowserNetworkPath)(recover);
    session.unwatchNetwork = () => {
      unwatchTelemetry();
      unwatchPath();
    };
    session.qualityTimer = deps.repeat(() => void sampleQuality(), QUALITY_INTERVAL_MS);
  };

  /** Un relevé : le niveau et la survie à l'écran, l'échantillon au rapport de fin, le rapport à la passerelle (5 s au plus). */
  const sampleQuality = async (): Promise<void> => {
    const loop = session.loop;
    const callId = read()?.callId ?? null;
    if (loop === null || callId === null) return;
    const tick = await loop.tick();
    if (tick === null || session.loop !== loop || read()?.callId !== callId) return;
    const { total, stage, codec, media = {} } = tick;
    session.telemetry = withMedia(withCodec(withSample(session.telemetry, total), codec), media, total.jitter);
    update((current) => ({ ...current, quality: { level: total.level, packetLoss: total.packetLoss, rtt: total.rtt, jitter: total.jitter, audioKbps: total.audioKbps, videoKbps: total.videoKbps, survival: stage } }));
    if (total.level === 'poor') session.troubled = true;
    if (deps.now() - session.lastQualityReport < QUALITY_REPORT_MS) return;
    session.lastQualityReport = deps.now();
    deps.reports.quality(callId, total, deps.now(), (payload) => emit(CLIENT_EVENTS.CALL_QUALITY_REPORT, payload));
  };

  /** Le contrôleur des sous-titres de CET appel (#8048), construit au premier besoin : un segment, le bouton, un canal de données. */
  const captions = (): CaptionsPort | null => {
    const callId = read()?.callId ?? null;
    if (callId === null) return null;
    const shown = (): void => void (session.telemetry = markCaptions(session.telemetry));
    const bye = (userId: string): void => {
      const call = read();
      if (call === null || call.callId !== callId) return;
      if (!call.isGroup) {
        finish('remote');
        return;
      }
      dropPeer(userId);
    };
    session.captions ??= deps.createCaptions({ callId, read, update, emit, viewerId: deps.viewerId, now: deps.now, repeat: deps.repeat, stopRepeat: deps.stopRepeat, shown, bye });
    return session.captions;
  };

  const userOf = (userId: string | null, participantId: string | null): string | null => userId ?? (participantId === null ? null : (session.participantIds.get(participantId) ?? null));

  const onPeerAlert = (event: string, payload: unknown): void => {
    const alert = peerAlert(event, payload, userOf);
    if (alert === null || read()?.callId !== alert.callId) return;
    const at = deps.now();
    const note = alert.capture === null ? null : { id: `capture:${alert.userId}:${alert.capture}:${at}`, kind: alert.capture, userId: alert.userId, name: null, at };
    update((current) => (note === null ? patchMember(current, alert.userId, alert.patch) : withJournalNote(patchMember(current, alert.userId, alert.patch), note)));
    const timer = `${alert.userId}:${Object.keys(alert.reset).join()}`;
    if (alert.recording !== null) {
      if (alert.recording) session.recordingPeers.add(alert.userId);
      else session.recordingPeers.delete(alert.userId);
      clear(session.alertTimers.get(timer) ?? null);
      session.alertTimers.delete(timer);
    }
    if (alert.clearAfterMs === null || session.recordingPeers.has(alert.userId)) return;
    clear(session.alertTimers.get(timer) ?? null);
    session.alertTimers.set(
      timer,
      deps.schedule(() => {
        session.alertTimers.delete(timer);
        update((current) => patchMember(current, alert.userId, alert.reset));
      }, alert.clearAfterMs),
    );
  };

  const onRecordingNote = (event: string, payload: unknown): void => {
    const moment = recordingNote(event, payload, deps.now());
    if (moment !== null && read()?.callId === moment.callId) update((current) => withJournalNote(current, moment.note));
  };

  /* Le micro coupé AVANT que le média soit prêt (#8434) — pendant la demande
     d'autorisation, le décroché ou la rejointe : la piste naît coupée, et ce
     qu'on annonce au serveur le dit. */
  const micMuted = (): boolean => read()?.micMuted === true;
  const mediaSettings = (stream: MediaStream): JoinSettings => ({ audioEnabled: !micMuted(), videoEnabled: stream.getVideoTracks().length > 0 });

  /** Le flux d'un appel abandonné pendant l'attente n'est jamais adopté ni son échec rendu : l'appelant le rend (#3575). */
  const acquire = async (video: boolean, facing: Facing): Promise<MediaStream | null> => {
    const token = generation;
    try {
      const stream = await deps.acquireMedia({ video, facing, onCameraFailed: (failure) => showNotice(controlState.notices, { kind: 'camera-failed', failure }) });
      for (const track of stream.getAudioTracks()) track.enabled = !micMuted();
      for (const camera of stream.getVideoTracks()) swapTrack(stream, camera, await withEffects(camera));
      if (token === generation) localStream = stream;
      return stream;
    } catch (error) {
      if (token === generation) finish(mediaFailureOf(error) === 'permission' ? 'permission' : 'failed', 'media');
      return null;
    }
  };

  const afterJoinAck = (ack: ReturnType<typeof decodeAck>): boolean => {
    if (!ack.ok) {
      const refused = read();
      if (ack.code === 'CALL_ENDED' && refused !== null && refused.callId !== null) deps.onJoinRefusedEnded?.({ conversationId: refused.conversationId, callId: refused.callId });
      if (ack.code === 'CALL_ENDED') finish(mapServerEndReason(ack.endReason ?? 'completed'));
      else finish('failed', ack.code);
      return false;
    }
    session.iceServers = decodeIceServers(ack.data.iceServers) ?? session.iceServers;
    for (const member of decodeSessionMembers(ack.data.callSession)) remember(member, member.participantId, member.flags);
    update((call) => adoptJoinedSession(call, decodeSessionPlace(ack.data.callSession)));
    return true;
  };

  /**
   * **LE SEUL SITE QUI ÉMET `call:join`** (#23459), et c'est ce qui fait tenir #22196 :
   * tout chemin de jointure passe par `joinFlights.begin`, donc un raccroché pendant son
   * accusé devient une DETTE au lieu d'un `call:end` immédiat.
   *
   * Il prenait un `MediaStream`, dont il ne lisait que les pistes pour composer
   * `settings` — et c'est ce détail qui a tenu la rejointe de RECONNEXION dehors :
   * elle n'a pas de flux sous la main, ses réglages venant de l'état de l'appel. Elle
   * réémettait donc `call:join` par `request()` en direct, sans vol, sur le seul chemin
   * qui s'exécute à CHAQUE reconnexion. Un paramètre trop ÉTROIT suffit à exclure un
   * appelant d'une loi qu'il devait suivre : `settings` passe désormais tel quel, et
   * chaque appelant dit d'où il le tire.
   *
   * `call:join` attendu ; `null` quand l'appel a été abandonné pendant l'attente (#22196). Le départ
   * dû part alors UNE fois, après l'accusé, si la passerelle a pu admettre la jointure — jamais avant,
   * où il croiserait la participation qu'elle crée, ni sur une nouvelle jointure du même appel.
   */
  /**
   * **UN DÉPART DÛ N'EST PAYÉ QUE LORSQU'UNE RÉPONSE ARRIVE** (#23536).
   *
   * `settle` retire la dette de son registre AVANT l'émission, et `request` avale tout —
   * transport absent, rejet, délai : il rend `null` dans les trois cas. Un `call:end`
   * perdu était donc définitif. Et le cas où il se perd est celui qui a produit la
   * dette : une socket tombée rend `NO_ACK`, donc une dette, donc un départ émis sur la
   * socket qui vient de tomber — le fantôme restait ouvert pour la raison même qui
   * l'avait créé, et de l'espèce la plus chère (une participation qui n'a jamais battu
   * sort du relevé de `getStaleHeartbeats`, #23535).
   *
   * **N'importe quelle réponse paie la dette**, y compris un refus : `call:end` sur un
   * appel qu'on ne tient plus rend `NOT_A_PARTICIPANT`, ce qui PROUVE qu'il n'y a plus
   * rien à quitter. Seul le SILENCE la laisse — même asymétrie que le jeu de preuve des
   * refus de jointure : une réponse est une preuve, un silence n'en est pas une.
   *
   * La carte est BORNÉE (une entrée par appel, les plus anciennes évincées) : une dette
   * non payée est une anomalie de réseau, pas une file de travail, et la retenir sans
   * borne échangerait un fantôme contre une fuite de mémoire.
   */
  const departsDus = new Map<string, string>();
  const departsEnVol = new Set<string>();

  const payerLeDepart = async (callId: string, event: string): Promise<void> => {
    departsDus.set(callId, event);
    while (departsDus.size > DEPARTS_DUS_MAX) {
      const plusAncien = departsDus.keys().next().value;
      if (plusAncien === undefined) break;
      departsDus.delete(plusAncien);
    }
    if (departsEnVol.has(callId)) return;
    departsEnVol.add(callId);
    try {
      if ((await request(event, { callId })) !== null) departsDus.delete(callId);
    } finally {
      departsEnVol.delete(callId);
    }
  };

  /** Les dettes restées impayées repartent à chaque authentification de la socket. */
  const rejouerLesDepartsDus = (): void => {
    for (const [callId, event] of [...departsDus]) void payerLeDepart(callId, event);
  };

  const requestJoin = async (callId: string, settings: JoinSettings, effetDuRefus: EffetDuRefus): Promise<ReturnType<typeof decodeAck> | null> => {
    const ticket = joinFlights.begin(callId, effetDuRefus);
    const ack = decodeAck(await request(CLIENT_EVENTS.CALL_JOIN, { callId, settings }));
    const current = read();
    const settled = joinFlights.settle(ticket, ack, current !== null && isCallLive(current) ? current.callId : null);
    if (settled.depart !== null) void payerLeDepart(callId, settled.depart);
    return settled.kind === 'current' ? ack : null;
  };

  const joinExisting = async (request_: JoinCallRequest, callId: string): Promise<void> => {
    const token = generation;
    session.telemetry = markNegotiating(session.telemetry, deps.now());
    const stream = await acquire(request_.media === 'video', 'user');
    if (stream !== null && token !== generation) releaseStale(stream);
    if (stream === null || token !== generation) return;
    update((call) => ({ ...call, callId, localStream: stream, cameraOn: stream.getVideoTracks().length > 0, phase: { kind: 'connecting' } }));
    const ack = await requestJoin(callId, mediaSettings(stream), 'ferme-l-appel');
    if (ack === null || token !== generation) return;
    if (afterJoinAck(ack)) startHeartbeat(callId);
  };

  /** « Appeler » une conversation dont l'appel est en cours le REJOINT (#9111) — sans force-leave, qui quitterait sa propre ligne. */
  const joinLive = async (callId: string, stream: MediaStream, token: number): Promise<void> => {
    const ack = await requestJoin(callId, mediaSettings(stream), 'ferme-l-appel');
    if (ack === null || token !== generation) return;
    update((call) => ({ ...call, callId, phase: { kind: 'connecting' } }));
    if (afterJoinAck(ack)) startHeartbeat(callId);
  };

  const start = async (callRequest: StartCallRequest): Promise<void> => {
    deps.tones.prime();
    if (isCallLive(read())) {
      store.setState({ notice: 'already-in-call' });
      return;
    }
    resetToIdle();
    generation += 1;
    const token = generation;
    session.retry = callRequest;
    session.telemetry = createTelemetry(deps.now());
    write(baseCall(callRequest, 'outgoing', { kind: 'outgoing' }));
    const [stream, liveId] = await Promise.all([acquire(callRequest.media === 'video', 'user'), deps.fetchActiveCallId(callRequest.conversationId).catch(() => null)]);
    if (stream !== null && token !== generation) releaseStale(stream);
    if (stream === null || token !== generation) return;
    update((call) => ({ ...call, localStream: stream, cameraOn: stream.getVideoTracks().length > 0 }));
    if (liveId !== null) {
      await joinLive(liveId, stream, token);
      return;
    }
    emit(CLIENT_EVENTS.CALL_FORCE_LEAVE, { conversationId: callRequest.conversationId });
    const ack = decodeAck(
      await request(CLIENT_EVENTS.CALL_INITIATE, {
        conversationId: callRequest.conversationId,
        type: callRequest.media,
        settings: mediaSettings(stream),
      }),
    );
    const abandoned = read();
    if (token !== generation || abandoned === null || abandoned.phase.kind === 'ended') {
      /* Raccroché avant l'accusé (#3575) : la session que l'accusé nomme sonne chez l'appelé, on la ferme UNE fois. */
      if (ack.ok && typeof ack.data.callId === 'string') void request(CLIENT_EVENTS.CALL_END, { callId: ack.data.callId });
      return;
    }
    if (!ack.ok) {
      if (ack.code === 'CALL_ALREADY_ACTIVE') {
        const activeId = ack.activeCallId ?? (await deps.fetchActiveCallId(callRequest.conversationId).catch(() => null));
        if (activeId !== null && token === generation) {
          await joinLive(activeId, stream, token);
          return;
        }
      }
      finish('failed', ack.code);
      return;
    }
    const callId = typeof ack.data.callId === 'string' ? ack.data.callId : null;
    if (callId === null) {
      finish('failed', 'NO_CALL_ID');
      return;
    }
    session.iceServers = decodeIceServers(ack.data.iceServers) ?? [];
    update((call) => ({ ...call, callId, initiatorId: deps.viewerId() }));
    deps.tones.start('ringback');
    startHeartbeat(callId);
    session.ringTimer = deps.schedule(() => {
      session.ringTimer = null;
      const call = read();
      if (call?.callId === callId && (call.phase.kind === 'outgoing' || call.phase.kind === 'connecting') && meshPhase(call.members) !== 'connected') hangupWith('missed');
    }, OUTGOING_RING_TIMEOUT_MS);
  };

  const join = async (joinRequest: JoinCallRequest): Promise<void> => {
    deps.tones.prime();
    if (isCallLive(read())) {
      if (read()?.conversationId === joinRequest.conversationId) {
        update((call) => ({ ...call, display: 'full' }));
        return;
      }
      store.setState({ notice: 'already-in-call' });
      return;
    }
    resetToIdle();
    generation += 1;
    const token = generation;
    session.retry = joinRequest;
    session.telemetry = createTelemetry(deps.now());
    write(baseCall(joinRequest, 'outgoing', { kind: 'connecting' }));
    const callId = joinRequest.callId ?? (await deps.fetchActiveCallId(joinRequest.conversationId).catch(() => null));
    if (token !== generation) return;
    if (callId === null) {
      finish('remote', 'CALL_ENDED');
      return;
    }
    await joinExisting(joinRequest, callId);
  };

  const incoming = (event: DecodedInitiated): void => {
    const current = read();
    if (current?.callId === event.callId) return;
    const title = event.isGroup ? (event.conversationTitle ?? event.initiator.name) : event.initiator.name;
    if (isCallLive(current)) {
      const waiting = store.getState().waiting;
      if (waiting !== null && waiting.callId !== event.callId) void request(CLIENT_EVENTS.CALL_END, { callId: event.callId, reason: 'rejected' });
      if (waiting === null) {
        const next: WaitingCall = { callId: event.callId, conversationId: event.conversationId, media: event.media, callerName: event.initiator.name, callerAvatar: event.initiator.avatar, callerKey: event.initiator.userId, isGroup: event.isGroup, title };
        store.setState({ waiting: next });
      }
      return;
    }
    resetToIdle();
    generation += 1;
    session.iceServers = event.iceServers ?? [];
    session.telemetry = createTelemetry(deps.now());
    write({
      ...baseCall({ conversationId: event.conversationId, media: event.media, title, avatar: event.isGroup ? null : event.initiator.avatar, isGroup: event.isGroup, peerKey: event.isGroup ? null : event.initiator.userId }, 'incoming', { kind: 'incoming' }),
      callId: event.callId,
      callerName: event.invitedBy?.name ?? event.initiator.name,
      initiatorId: event.initiator.userId,
      invitedBy: event.invitedBy?.name ?? null,
    });
    remember(event.initiator, null, event.initiatorFlags);
    preview.ringing();
    deps.tones.start('ring', { titleLabel: deps.ringLabel() });
    incomingTimer = deps.schedule(() => {
      incomingTimer = null;
      if (read()?.callId === event.callId && read()?.phase.kind === 'incoming') resetToIdle();
    }, INCOMING_RING_SAFETY_MS);
  };

  const accept = async (options?: AcceptOptions): Promise<void> => {
    deps.tones.prime();
    const call = read();
    if (call === null || call.phase.kind !== 'incoming' || call.callId === null) return;
    const callId = call.callId;
    deps.tones.stop();
    incomingTimer = clear(incomingTimer);
    const token = generation;
    session.telemetry = markNegotiating(session.telemetry, deps.now());
    write({ ...call, phase: { kind: 'connecting' }, micMuted: options?.micMuted === true });
    const video = call.media === 'video' && options?.audioOnly !== true;
    const stream = await acquire(video, 'user');
    if (stream !== null && token !== generation) releaseStale(stream);
    if (token !== generation) return;
    if (stream === null) {
      void request(CLIENT_EVENTS.CALL_END, { callId, reason: 'rejected' });
      return;
    }
    update((current) => ({ ...current, localStream: stream, cameraOn: stream.getVideoTracks().length > 0 }));
    const ack = await requestJoin(callId, mediaSettings(stream), 'ferme-l-appel');
    if (ack === null || token !== generation) return;
    if (afterJoinAck(ack)) startHeartbeat(callId);
  };

  const decline = (): void => {
    const call = read();
    if (call === null || call.callId === null) return;
    void request(CLIENT_EVENTS.CALL_END, { callId: call.callId, reason: 'rejected' });
    resetToIdle();
  };

  const onSignal = async (payload: unknown): Promise<void> => {
    const signal = decodeSignal(payload);
    const call = read();
    if (signal === null || call === null || call.callId !== signal.callId || call.phase.kind === 'ended' || call.phase.kind === 'incoming') return;
    if (signal.to !== deps.viewerId() || signal.from === deps.viewerId()) return;
    if (call.members[signal.from] === undefined) remember({ userId: signal.from, name: '', avatar: null }, null);
    if (isFreshLinkOffer(signal, call.members[signal.from]?.link)) dropLink(signal.from);
    const link = linkTo(signal.from);
    if (link === null) return;
    try {
      if (signal.kind === 'description') await link.receiveDescription({ type: signal.type, sdp: signal.sdp }, signal.epoch);
      else await link.receiveCandidate({ candidate: signal.candidate, sdpMid: signal.sdpMid, sdpMLineIndex: signal.sdpMLineIndex }, signal.epoch);
    } catch {
      /* Un signal refusé par le navigateur n'arrête pas l'appel : la reprise ICE s'en charge. */
    }
  };

  const onJoined = (payload: unknown): void => {
    const joined = decodeParticipantJoined(payload);
    const call = read();
    if (joined === null || call === null || call.callId !== joined.callId || call.phase.kind === 'ended' || call.phase.kind === 'incoming') return;
    if (joined.person.userId === deps.viewerId()) return;
    if (joined.iceServers !== null) session.iceServers = joined.iceServers;
    const existing = session.links.get(joined.person.userId);
    const sameRow = joined.participantId !== null && session.currentRows.get(joined.person.userId) === joined.participantId;
    const stillNegotiating = existing !== undefined && call.members[joined.person.userId]?.link === 'connecting';
    remember(joined.person, joined.participantId, { micMuted: !joined.audio, cameraOn: joined.video });
    if (sameRow && stillNegotiating) return;
    session.telemetry = markNegotiating(session.telemetry, deps.now());
    if (existing !== undefined) {
      existing.close();
      session.links.delete(joined.person.userId);
    }
    const link = linkTo(joined.person.userId);
    update((current) => patchMember(current, joined.person.userId, { link: 'connecting' }));
    if (read()?.screenSharing === true) announceScreen(true);
    refreshPhase();
    void link?.offer().catch(() => onLinkState(joined.person.userId, 'failed'));
  };

  const onLeft = (payload: unknown): void => {
    const left = decodeParticipantLeft(payload);
    const call = read();
    if (left === null || call === null || call.callId !== left.callId) return;
    const userId = left.userId ?? (left.participantId === null ? null : (session.participantIds.get(left.participantId) ?? null));
    if (userId === null || userId === deps.viewerId()) return;
    const currentRow = session.currentRows.get(userId);
    if (left.participantId !== null && currentRow !== undefined && currentRow !== left.participantId) return;
    dropPeer(userId);
    const after = read();
    if (after !== null && !after.isGroup && after.phase.kind !== 'ended' && after.phase.kind !== 'outgoing') finish('remote');
  };

  const handle = (event: string, payload: unknown): void => {
    switch (event) {
      case SERVER_EVENTS.CALL_INITIATED: {
        const initiated = decodeInitiated(payload);
        if (initiated !== null && initiated.initiator.userId !== deps.viewerId()) incoming(initiated);
        return;
      }
      case SERVER_EVENTS.CALL_SIGNAL:
        void onSignal(payload);
        return;
      case SERVER_EVENTS.CALL_PARTICIPANT_JOINED:
        onJoined(payload);
        return;
      case SERVER_EVENTS.CALL_PARTICIPANT_LEFT:
        onLeft(payload);
        return;
      case SERVER_EVENTS.CALL_ENDED: {
        const ended = decodeEnded(payload);
        if (ended === null) return;
        if (store.getState().waiting?.callId === ended.callId) store.setState({ waiting: null });
        const call = read();
        if (call === null || call.callId !== ended.callId) return;
        if (call.phase.kind === 'incoming') {
          resetToIdle();
          return;
        }
        const reason = ended.endedBy === deps.viewerId() ? 'local' : mapServerEndReason(ended.reason);
        finish(reason, null, ended.durationSec > 0 ? ended.durationSec : null);
        return;
      }
      case SERVER_EVENTS.CALL_MISSED:
      case SERVER_EVENTS.CALL_ALREADY_ANSWERED: {
        const callId = decodeCallId(payload);
        if (callId === null) return;
        if (store.getState().waiting?.callId === callId) store.setState({ waiting: null });
        const call = read();
        if (call?.callId !== callId) return;
        if (call.phase.kind === 'incoming') resetToIdle();
        else if (event === SERVER_EVENTS.CALL_MISSED && call.phase.kind === 'outgoing') finish('missed');
        return;
      }
      case SERVER_EVENTS.CALL_FORCE_LEAVE: {
        const forced = decodeForceLeave(payload);
        if (forced === null || read()?.callId !== forced.callId) return;
        finish(forced.removed ? 'removed' : 'remote');
        return;
      }
      case SERVER_EVENTS.CALL_ERROR: {
        const error = decodeError(payload);
        const call = read();
        if (error === null || call === null || error.callId !== call.callId) return;
        if (call.phase.kind === 'outgoing' || call.phase.kind === 'connecting') finish('failed', error.code);
        return;
      }
      case SERVER_EVENTS.CALL_MEDIA_TOGGLED: {
        const toggled = decodeMediaToggled(payload);
        const call = read();
        if (toggled === null || call === null || call.callId !== toggled.callId) return;
        const userId = userOf(toggled.userId, toggled.participantId);
        if (userId === null) return;
        const patch = toggled.mediaType === 'audio' ? { micMuted: !toggled.enabled } : toggled.mediaType === 'screen' ? { screenSharing: toggled.enabled } : { cameraOn: toggled.enabled };
        update((current) => patchMember(current, userId, patch));
        return;
      }
      case SERVER_EVENTS.CALL_ICE_SERVERS_REFRESHED: {
        const refresh = decodeIceRefresh(payload);
        if (refresh === null || read()?.callId !== refresh.callId) return;
        session.iceServers = refresh.iceServers;
        for (const link of session.links.values()) link.setIceServers(refresh.iceServers);
        return;
      }
      case SERVER_EVENTS.CALL_TRANSLATED_SEGMENT:
      case SERVER_EVENTS.CALL_TRANSCRIPTION_ACTIVE:
        captions()?.receive(event, payload);
        return;
      case SERVER_EVENTS.CALL_QUALITY_ALERT:
      case SERVER_EVENTS.CALL_SCREEN_CAPTURE_ALERT:
        onPeerAlert(event, payload);
        return;
      case SERVER_EVENTS.CALL_RECORDING_STARTED:
      case SERVER_EVENTS.CALL_RECORDING_STOPPED:
        onRecordingNote(event, payload);
        return;
      case SERVER_EVENTS.CALL_CONVERSATION_CHANGED:
      case SERVER_EVENTS.CALL_PARTICIPANT_INVITED:
      case SERVER_EVENTS.CALL_INVITE_DECLINED:
      case SERVER_EVENTS.CALL_INVITE_EXPIRED:
      case SERVER_EVENTS.CALL_MUTED_BY_MODERATOR:
      case SERVER_EVENTS.CALL_REACTION_RECEIVED:
        controls.receive(event, payload);
        return;
      case SERVER_EVENTS.CALL_PREVIEW_REQUESTED:
      case SERVER_EVENTS.CALL_PREVIEW_SIGNAL:
        preview.receive(event, payload);
        return;
      default:
        return;
    }
  };

  const toggleMic = (): void => {
    const call = read();
    if (call === null || !isCallLive(call)) return;
    const muted = !call.micMuted;
    for (const track of localStream?.getAudioTracks() ?? []) track.enabled = !muted;
    update((current) => ({ ...current, micMuted: muted }));
    if (call.phase.kind === 'outgoing') session.mutedWhileRinging = muted;
    session.captions?.micChanged();
    if (call.callId !== null) emit(CLIENT_EVENTS.CALL_TOGGLE_AUDIO, { callId: call.callId, enabled: !muted });
  };

  const controlState = deps.controlState ?? { reactions: callReactionStore, notices: callNoticeStore };
  const controls = createEngineControls({ read, update, request, viewerId: deps.viewerId, now: deps.now, schedule: deps.schedule, cancel: deps.cancel, muteSelf: toggleMic, ...controlState });

  /** `keep` : la piste qui quitte l'émission mais reste vivante, en aperçu local (S2.8). */
  const placeVideo = async (sent: MediaStreamTrack | null, cameraOn: boolean, keep?: MediaStreamTrack): Promise<void> => {
    const stream = localStream;
    if (stream === null) return;
    for (const old of stream.getVideoTracks()) {
      stream.removeTrack(old);
      if (old !== keep) effects.release(old);
    }
    if (sent !== null) stream.addTrack(sent);
    await Promise.all([...session.links.values()].map((link) => link.setVideoTrack(sent).catch(() => undefined)));
    preview.setVideoTrack(sent);
    update((call) => ({ ...call, cameraOn, cameraPreview: keep === undefined ? null : deps.createStream([keep]), localStream: deps.createStream(stream.getTracks()) }));
  };

  const setCamera = async (track: MediaStreamTrack | null, cameraOn: boolean = track !== null): Promise<void> => {
    if (localStream === null) return;
    const sent = track !== null && cameraOn ? await withEffects(track) : track;
    await placeVideo(sent, cameraOn);
  };

  const refreshEffects = async (): Promise<void> => {
    const call = read();
    const stream = localStream;
    const current = stream?.getVideoTracks()[0];
    if (call === null || stream === null || current === undefined || !call.cameraOn || call.screenSharing) return;
    const next = await effects.refresh(current);
    noteEffects();
    if (next === current) return;
    if (localStream !== stream || !stream.getVideoTracks().includes(current)) {
      effects.release(next);
      return;
    }
    await applyVideoTrack(next);
  };

  const camera = createEngineCamera({
    read,
    write,
    update,
    stream: () => localStream,
    acquireCamera: deps.acquireCamera,
    acquireCameraDevice: deps.acquireCameraDevice,
    setCamera,
    announce: (enabled) => {
      const callId = read()?.callId ?? null;
      if (callId !== null) emit(CLIENT_EVENTS.CALL_TOGGLE_VIDEO, { callId, enabled });
    },
    failed: (failure) => showNotice(controlState.notices, { kind: 'camera-failed', failure }),
    remember: deps.rememberCamera,
  });

  const sharable = (call: ActiveCall | null): call is ActiveCall => call !== null && (call.phase.kind === 'connected' || call.phase.kind === 'reconnecting');

  const announceScreen = (enabled: boolean): void => {
    const callId = read()?.callId ?? null;
    if (callId !== null) emit(CLIENT_EVENTS.CALL_TOGGLE_SCREEN, { callId, enabled });
  };

  /**
   * L'écran remplace la piste vidéo émise sur chaque lien — `replaceTrack`, ou
   * une renégociation quand la ligne vidéo ne faisait que recevoir (appel
   * vocal). La caméra, si elle tournait, n'est plus émise mais reste ouverte
   * en aperçu local (S2.8, comme iOS) : elle reprend sa place à l'arrêt.
   */
  /** Partager réduit l'appel en capsule (#16664) : on part montrer autre chose, l'appel suit. */
  const startScreen = async (call: ActiveCall): Promise<void> => {
    if (screenPicking) return;
    screenPicking = true;
    const display = await deps.acquireDisplay().catch(() => null);
    screenPicking = false;
    if (display === null) return;
    const current = read();
    if (!sharable(current) || current.callId !== call.callId || current.screenSharing) {
      display.stop();
      return;
    }
    session.cameraBeforeShare = current.cameraOn;
    display.onended = () => void stopScreen();
    shareCamera = current.cameraOn ? (localStream?.getVideoTracks()[0] ?? null) : null;
    await placeVideo(display, false, shareCamera ?? undefined);
    update((next) => ({ ...next, screenSharing: true, display: 'pill' }));
    announceScreen(true);
  };

  /** L'arrêt — le bouton, ou « Arrêter le partage » du navigateur (fin de la piste). */
  const stopScreen = async (): Promise<void> => {
    const call = read();
    if (call === null || !call.screenSharing) return;
    for (const track of localStream?.getVideoTracks() ?? []) track.onended = null;
    const restore = session.cameraBeforeShare;
    session.cameraBeforeShare = false;
    const kept = shareCamera;
    shareCamera = null;
    const alive = restore && kept !== null && kept.readyState !== 'ended';
    if (kept !== null && !alive) effects.release(kept);
    update((next) => ({ ...next, screenSharing: false }));
    const camera = alive ? kept : restore ? await deps.acquireCamera(call.facing).catch(() => null) : null;
    if (read()?.callId !== call.callId) {
      if (camera !== null && !alive) camera.stop();
      return;
    }
    if (alive) await placeVideo(kept, true);
    else await setCamera(camera);
    announceScreen(false);
    if (restore && camera === null) emit(CLIENT_EVENTS.CALL_TOGGLE_VIDEO, { callId: call.callId, enabled: false });
  };

  const toggleScreen = async (): Promise<void> => {
    const call = read();
    if (call?.screenSharing === true) {
      await stopScreen();
      return;
    }
    if (sharable(call)) await startScreen(call);
  };

  const replaceMicrophone = async (track: MediaStreamTrack, muted: boolean): Promise<void> => {
    const stream = localStream;
    if (stream === null) return;
    for (const old of stream.getAudioTracks()) {
      stream.removeTrack(old);
      old.stop();
    }
    track.enabled = !muted;
    stream.addTrack(track);
    await Promise.all([...session.links.values()].map((link) => link.setAudioTrack(track).catch(() => undefined)));
    update((call) => ({ ...call, localStream: deps.createStream(stream.getTracks()) }));
  };

  const replaceInput = async (kind: 'camera' | 'microphone', track: MediaStreamTrack): Promise<void> => {
    const call = read();
    const usable = call !== null && isCallLive(call) && call.phase.kind !== 'incoming' && localStream !== null && (kind === 'microphone' || call.cameraOn);
    if (!usable) {
      track.stop();
      return;
    }
    if (kind === 'microphone') {
      await replaceMicrophone(track, call.micMuted);
      return;
    }
    await setCamera(track);
    update((current) => ({ ...current, facing: 'user' }));
  };

  const answerWaiting = async (): Promise<void> => {
    const waiting = store.getState().waiting;
    if (waiting === null) return;
    store.setState({ waiting: null });
    leaveServer();
    resetToIdle();
    generation += 1;
    const token = generation;
    session.telemetry = createTelemetry(deps.now());
    write({
      ...baseCall({ conversationId: waiting.conversationId, media: waiting.media, title: waiting.title, avatar: waiting.callerAvatar, isGroup: waiting.isGroup, peerKey: waiting.isGroup ? null : (waiting.callerKey ?? null) }, 'incoming', { kind: 'connecting' }),
      callId: waiting.callId,
      callerName: waiting.callerName,
    });
    await joinExisting({ conversationId: waiting.conversationId, media: waiting.media, title: waiting.title, avatar: waiting.callerAvatar, isGroup: waiting.isGroup, callId: waiting.callId }, waiting.callId);
    if (token !== generation) return;
  };

  const declineWaiting = (): void => {
    const waiting = store.getState().waiting;
    if (waiting === null) return;
    store.setState({ waiting: null });
    void request(CLIENT_EVENTS.CALL_END, { callId: waiting.callId, reason: 'rejected' });
  };

  const unlisten = listenCallEvents(handle, () => {
    /* AVANT la garde d'appel vivant : une dette impayée concerne un appel qu'on a
       QUITTÉ, donc il n'y a plus d'appel courant pour la porter (#23536). */
    rejouerLesDepartsDus();
    const call = read();
    if (call === null || call.callId === null || !isCallLive(call) || call.phase.kind === 'incoming') return;
    const callId = call.callId;
    /* Par `requestJoin`, donc par `joinFlights` (#23459) : un raccroché pendant cet
       accusé devient une dette réglée APRÈS lui, au lieu d'un `call:end` immédiat qui
       croise la participation que la passerelle est en train de créer. Ses réglages
       viennent de l'état de l'appel — la reconnexion n'a pas de flux sous la main. */
    void (async () => {
      const ack = await requestJoin(callId, { audioEnabled: !call.micMuted, videoEnabled: call.cameraOn }, 'laisse-l-appel-vivant');
      /* Vol abandonné : le départ dû est déjà parti, et l'appel courant n'est plus celui-ci. */
      if (ack === null || read()?.callId !== callId) return;
      if (!ack.ok && ack.code === 'CALL_ENDED') finish(mapServerEndReason(ack.endReason ?? 'completed'));
      /* **CETTE REJOINTE PEUT ÊTRE LA SEULE JOINTURE QUI ABOUTIT** (#23535), donc elle
         ADOPTE au lieu de ne rafraîchir que les serveurs ICE. Sa garde passe en phase
         `connecting` : elle s'exécute pendant que `joinExisting`, `joinLive` ou `accept`
         attendent leur accusé, et son vol SUPPLANTE le leur — après quoi `requestJoin`
         rend `null` à l'appelant d'origine, qui sort sans `afterJoinAck`. Sans adoption
         ici, l'appel restait en `connecting` POUR TOUJOURS, sans membres et sans
         battement, alors que les deux jointures avaient réussi côté serveur ; et une
         ligne qui ne BAT jamais sort du relevé de `getStaleHeartbeats`, donc le niveau 4
         de `CallCleanupService` ne peut plus juger la session, qui survit jusqu'au
         plafond horaire du niveau 2.

         Sur un appel DÉJÀ établi, l'adoption est sans effet de bord : `startHeartbeat`
         est idempotent, `adoptJoinedSession` ne touche pas la phase, et `remember` FUSIONNE
         (un membre connu garde son `link`). Relire le trombinoscope à la reconnexion est
         d'ailleurs ce qu'on veut : il a pu changer pendant la coupure. */
      if (ack.ok && afterJoinAck(ack)) startHeartbeat(callId);
    })();
  });

  return {
    start,
    join,
    accept,
    decline,
    hangup: () => {
      const call = read();
      if (call === null) return;
      if (call.phase.kind === 'incoming') {
        decline();
        return;
      }
      if (call.phase.kind === 'ended') {
        resetToIdle();
        return;
      }
      session.captions?.stop(true);
      generation += 1;
      hangupWith('local');
    },
    toggleMic,
    toggleCamera: camera.toggleCamera,
    switchCamera: camera.switchCamera,
    selectCamera: camera.selectCamera,
    toggleScreen,
    replaceInput,
    setDisplay: (display) => update((call) => ({ ...call, display })),
    toggleCaptions: () => captions()?.toggle(),
    refreshEffects,
    answerWaiting,
    declineWaiting,
    retry: async () => {
      const retry = session.retry;
      if (retry === null) return;
      resetToIdle();
      await start(retry);
    },
    ...feedbackActions({ store, emit }),
    hearPreview: preview.hear,
    invite: controls.invite,
    muteParticipant: controls.muteParticipant,
    react: controls.react,
    dismiss: () => {
      if (read()?.phase.kind === 'ended') resetToIdle();
      store.setState({ notice: null });
    },
    handle,
    reauthenticated: () => undefined,
    dispose: () => {
      unlisten();
      resetToIdle();
    },
  };
}

let singleton: CallEngine | null = null;

/** Le moteur du navigateur — construit une fois, au premier besoin. */
export async function defaultCallEngine(): Promise<CallEngine> {
  if (singleton !== null) return singleton;
  videoCodecProbe.prime();
  const deps = loadDefaultEngineDeps();
  const engine = createCallEngine({ ...deps, store: callStore });
  singleton = engine;
  return engine;
}
