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
  decodeIceTtl,
  decodeInitiated,
  decodeMediaToggled,
  decodeParticipantJoined,
  decodeParticipantLeft,
  decodeSessionMembers,
  decodeSessionPlace,
  decodeSignal,
  mapServerEndReason,
  type DecodedPerson,
} from './call-decode';
import { RELAY_REQUIRED } from './call-address-privacy';
import { createTelemetry, markCaptions, markConnected, markFirstMedia, markNegotiating, markReconnecting, type CallReports } from './call-analytics';
import { mediaFailureOf, stopStream, whenMediaFlows, type Facing, type MediaFailure } from './call-media';
import { createJoinFlights, type EffetDuRefus, type JoinSettings } from './join-flights';
import {
  adoptJoinedSession,
  callStore,
  CONNECT_TIMEOUT,
  isCallLive,
  meshPhase,
  patchMember,
  withMember,
  withoutMember,
  withoutPeerReconnecting,
  type ActiveCall,
  type CallEndReason,
  type CallMedia,
  type CallStoreApi,
} from './call-store';
import type { CaptionsContext, CaptionsPort } from './call-captions-controller';
import { PASSTHROUGH_EFFECTS, type CameraEffectsPort } from './camera-effects';
import { feedbackActions, feedbackPromptFor, type CallFeedbackIssue, type CallFeedbackRating } from './call-feedback';
import { withMediaJournal } from './call-journal-notes';
import type { QualityLoop, QualityLoopDeps } from './call-quality-loop';
import type { playCue, primeTones, startTone, stopTone } from './call-tones';
import { listenCallEvents, type CallTransport } from './call-transport';
import { callNoticeStore, callReactionStore, showNotice, type CallNoticeStoreApi, type CallReactionStoreApi } from './call-control-state';
import type { EngineExtras, EngineExtrasDeps } from './engine-extras';
import { createEngineDepartures } from './engine-departures';
import type { EngineQuality, EngineQualityDeps } from './engine-quality';
import type { EngineConnectWatch, EngineConnectWatchDeps } from './engine-connect-watch';
import { createEngineReconnect } from './engine-reconnect';
import { createTurnCredentials, iceServersOrFallback } from './engine-turn-credentials';
import { createEngineRing } from './engine-ring';
import { armOutgoingRing, outgoingAnswered } from './engine-outgoing-ring';
import { createEngineVideo } from './engine-video';
import { videoCodecProbe } from './call-codec-probe';
import type { CallPreviewConsentStore } from './call-preview-consent';
import type { EnginePreview, EnginePreviewDeps } from './engine-preview';
import { loadDefaultEngineDeps } from './engine-defaults';
import { baseCall, emptySession } from './engine-session';
import { endedScreenMs, voicemailOfferOf } from './call-actions';
import type { LinkState, OutgoingSignal, PeerLink, PeerLinkDeps } from './peer-link';
import { deliverDescription } from './signal-delivery';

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

export { OUTGOING_RING_TIMEOUT_MS, OUTGOING_WAIT_LONG_MS } from './engine-outgoing-ring';
export { INCOMING_RING_SAFETY_MS } from './engine-ring';
export const ACK_TIMEOUT_MS = 10_000;

/** Décrocher (P17) : caméra coupée (« Sans vidéo »), micro coupé — choisis AVANT de décrocher, rien ne part avant. */
export type AcceptOptions = { readonly audioOnly?: boolean; readonly micMuted?: boolean };
export const HEARTBEAT_INTERVAL_MS = 10_000;
export const ENDED_SCREEN_MS = 2_500;
export const ENDED_RETRY_SCREEN_MS = 8_000;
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

/** `resuming` : la bannière « Reprendre l'appel » — un appel que la passerelle tient encore pour le lecteur (#24459). */
export type JoinCallRequest = StartCallRequest & { readonly callId: string | null; readonly resuming?: boolean };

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
  /** Le micro (et la caméra d'un appel vidéo) sont-ils DÉJÀ accordés ? Ne demande jamais rien (#24457) ; absent = non. */
  readonly mediaGranted?: (video: boolean) => Promise<boolean>;
  /** La sonnerie rejoint la salle et garde l'offre (#24457) ; `false` rend le chemin d'avant (tout au décroché). */
  readonly ringWarmup?: boolean;
  /** Ce que l'appelant laisse voir et entendre avant le décroché (#8796) ; le navigateur par défaut, un témoin y met la mémoire. */
  readonly previewConsents: CallPreviewConsentStore;
  /** L'aperçu avant décroché (#8796) — un chunk à part (`call_engine_preview`), chargé dès que le moteur se construit. */
  readonly createPreview: (ctx: EnginePreviewDeps) => EnginePreview;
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
  /** Les contrôles et alertes d'un appel en cours (#24454) — un chunk à part, chargé à la demande par le navigateur. */
  readonly createExtras: (deps: EngineExtrasDeps) => EngineExtras;
  /** La boucle de relevés d'un appel connecté, l'écoute du réseau et la reprise (#8047) — un chunk à part, chargé dès que le moteur se construit. */
  readonly createQuality: (ctx: EngineQualityDeps) => EngineQuality;
  /** Les sous-titres d'un appel (#8048) — un chunk à part, chargé au premier besoin. */
  readonly createCaptions: (ctx: CaptionsContext) => CaptionsPort;
  /** Le guet de « Connexion… » (#24459) — un chunk à part, chargé dès que le moteur se construit. */
  readonly createConnectWatch: (ctx: EngineConnectWatchDeps) => EngineConnectWatch;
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
  /** L'appelé active (la sonnerie se tait, #8627) ou coupe le son de l'aperçu ; l'appelant l'apprend (#8796). */
  readonly hearPreview: (audible: boolean) => void;
  /** L'appelant choisit, pour CE correspondant, d'être entendu / vu avant le décroché (#8796). */
  readonly setPreviewAudio: (sends: boolean) => void;
  readonly setPreviewVideo: (sends: boolean) => void;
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
  let endedTimer: unknown = null;
  let generation = 0;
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

  const turn = createTurnCredentials({ schedule: deps.schedule, cancel: deps.cancel, request: (callId) => emit(CLIENT_EVENTS.CALL_REQUEST_ICE_SERVERS, { callId }) });
  /** Des serveurs reçus (accusé, rafraîchissement), comme iOS les applique (#24464) : tenus, poussés aux liens, ICE relancé en douceur sur chaque lien établi d'un appel connecté (un lien en reprise a déjà sa relance, #17955), échéance réarmée. Une liste vide garde ceux qu'on tient et se redemande. */
  const adoptServers = (servers: readonly RTCIceServer[], ttl: number | null): void => {
    const callId = read()?.callId ?? null;
    if (callId === null) return;
    turn.adopt(callId, servers, ttl);
    if (servers.length === 0) return;
    session.iceServers = servers;
    for (const link of session.links.values()) link.setIceServers(servers);
    const call = read();
    if (call?.phase.kind !== 'connected') return;
    for (const [userId, link] of session.links) if (call.members[userId]?.link === 'connected') link.restartIce();
  };
  /** Des identifiants frais avant toute relance de reprise : l'ICE relancé collecte avec eux, pas avec ceux qui expirent. */
  const refreshTurn = (): void => {
    const callId = read()?.callId ?? null;
    if (callId !== null) turn.request(callId);
  };

  const clear = (handle: unknown): null => {
    if (handle !== null) deps.cancel(handle);
    return null;
  };

  const stopTimers = (): void => {
    session.ringTimer = clear(session.ringTimer);
    session.waitTimer = clear(session.waitTimer);
    session.lostTimer = clear(session.lostTimer);
    connectWatch.stop();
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
    turn.stop();
    ring.stopTimer();
    extras.reset();
  };

  const effects = deps.cameraEffects ?? PASSTHROUGH_EFFECTS;
  const video = createEngineVideo({ read, update, session: () => session, stream: () => localStream, effects, createStream: deps.createStream, setPreviewTrack: (track) => preview.setVideoTrack(track) });
  const { withEffects, swapTrack, placeVideo, setCamera, refreshEffects } = video;

  const teardownMedia = (): void => {
    preview.close();
    for (const link of session.links.values()) link.close();
    session.links.clear();
    for (const track of localStream?.getVideoTracks() ?? []) effects.release(track);
    extras.releaseShareCamera();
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
    const ended: ActiveCall = { ...call, phase: { kind: 'ended', reason, detail }, endedDurationSec: elapsed, localStream: null, cameraPreview: null, remoteStreams: {}, screenSharing: false, members: withoutPeerReconnecting(call.members) };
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
    connectWatch.start();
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
      session.waitTimer = clear(session.waitTimer);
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
    if (mesh === 'connecting' && outgoingAnswered(session, call)) {
      deps.tones.stop();
      session.ringTimer = clear(session.ringTimer);
      session.waitTimer = clear(session.waitTimer);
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
    session.heldRemote.delete(userId);
    session.heldJoined.delete(userId);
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
      refreshTurn();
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
    /* La sonnerie, ou le décroché dont le micro s'ouvre encore : le lien se garde, `pickUp` lui donne ses pistes et sa réponse. */
    const held = call?.phase.kind === 'incoming' || localStream === null;
    const stream = held ? ring.heldStream() : localStream;
    if (call === null || call.callId === null || stream === null) return null;
    const callId = call.callId;
    const token = generation;
    const link = deps.createLink({
      localUserId: deps.viewerId(),
      remoteUserId: userId,
      iceServers: iceServersOrFallback(session.iceServers),
      localStream: stream,
      ...(held ? { holdAnswer: true } : {}),
      send: (signal: OutgoingSignal) => {
        if (token !== generation) return;
        const payload = { callId, signal: { ...signal, from: deps.viewerId(), to: userId } };
        if (signal.type === 'ice-candidate') return emit(CLIENT_EVENTS.CALL_SIGNAL, payload);
        return deliverDescription(deps.transport(), payload);
      },
      onRemoteStream: (remote) => {
        if (token !== generation) return;
        if (session.telemetry.firstMediaAt === null) whenMediaFlows(remote.getTracks(), () => {
          if (token === generation) session.telemetry = markFirstMedia(session.telemetry, deps.now());
        });
        if (held && read()?.phase.kind === 'incoming') return void session.heldRemote.set(userId, remote);
        update((current) => ({ ...current, remoteStreams: { ...current.remoteStreams, [userId]: deps.createStream(remote.getTracks()) } }));
      },
      onState: (state) => {
        if (token === generation) onLinkState(userId, state);
      },
      onChannel: (channel) => (token === generation ? captions()?.attach(userId, channel) : undefined),
      onRelayMissing: () => {
        if (token !== generation || read()?.phase.kind === 'ended') return;
        leaveServer();
        finish('failed', RELAY_REQUIRED);
      },
    });
    session.links.set(userId, link);
    return link;
  };

  const preview = deps.createPreview({ read, update, emit, viewerId: deps.viewerId, createLink: deps.createLink, createStream: deps.createStream, localStream: () => localStream, iceServers: () => iceServersOrFallback(session.iceServers), silenceRing: deps.tones.stop, consents: deps.previewConsents });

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

  const quality = deps.createQuality({ deps, read, update, emit, session: () => session, stream: () => localStream, refreshTurn });
  const startQuality = quality.start;

  /** « Connexion… » a une limite (#24459, iOS `evaluateConnecting`) : une relance ICE à 12 s, l'échec à 25 s, l'offre attendue 30 s. */
  const connectWatch = deps.createConnectWatch({
    now: deps.now,
    repeat: deps.repeat,
    stopRepeat: deps.stopRepeat,
    read,
    answered: () => session.answeredBy.size > 0,
    resuming: () => session.resuming,
    restartIce: () => {
      refreshTurn();
      for (const link of session.links.values()) link.restartIce({ firstNegotiation: true });
    },
    fail: () => {
      leaveServer();
      finish('failed', CONNECT_TIMEOUT);
    },
  });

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

  /* Le micro coupé AVANT que le média soit prêt (#8434) — pendant la demande
     d'autorisation, le décroché ou la rejointe : la piste naît coupée, et ce
     qu'on annonce au serveur le dit. */
  const micMuted = (): boolean => read()?.micMuted === true;
  const mediaSettings = (stream: MediaStream): JoinSettings => ({ audioEnabled: !micMuted(), videoEnabled: stream.getVideoTracks().length > 0 });

  /** Le flux d'un appel abandonné pendant l'attente n'est jamais adopté ni son échec rendu : l'appelant le rend (#3575). */
  const acquire = async (video: boolean, facing: Facing, quiet = false): Promise<MediaStream | null> => {
    const token = generation;
    try {
      const stream = await deps.acquireMedia({ video, facing, ...(quiet ? {} : { onCameraFailed: (failure: MediaFailure) => showNotice(controlState.notices, { kind: 'camera-failed', failure }) }) });
      for (const track of stream.getAudioTracks()) track.enabled = !micMuted();
      for (const camera of stream.getVideoTracks()) swapTrack(stream, camera, await withEffects(camera));
      if (token === generation) localStream = stream;
      return stream;
    } catch (error) {
      if (!quiet && token === generation) finish(mediaFailureOf(error) === 'permission' ? 'permission' : 'failed', 'media');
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
    adoptServers(decodeIceServers(ack.data.iceServers) ?? [], decodeIceTtl(ack.data.ttl));
    for (const member of decodeSessionMembers(ack.data.callSession)) remember(member, member.participantId, member.flags);
    update((call) => adoptJoinedSession(call, decodeSessionPlace(ack.data.callSession)));
    return true;
  };

  const departures = createEngineDepartures(request);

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
  const requestJoin = async (callId: string, settings: JoinSettings, effetDuRefus: EffetDuRefus, options?: { readonly onRing?: boolean }): Promise<ReturnType<typeof decodeAck> | null> => {
    const ticket = joinFlights.begin(callId, effetDuRefus);
    const ack = decodeAck(await request(CLIENT_EVENTS.CALL_JOIN, { callId, ...(options?.onRing === true ? { onRing: true } : {}), settings }));
    const current = read();
    const settled = joinFlights.settle(ticket, ack, current !== null && isCallLive(current) ? current.callId : null);
    if (settled.depart !== null) void departures.pay(callId, settled.depart);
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
    preview.begin();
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
    update((call) => ({ ...call, callId, initiatorId: deps.viewerId() }));
    adoptServers(decodeIceServers(ack.data.iceServers) ?? [], decodeIceTtl(ack.data.ttl));
    deps.tones.start('ringback');
    startHeartbeat(callId);
    armOutgoingRing({ deps, session: () => session, read, update, unanswered: () => hangupWith('missed') }, callId);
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
    session.resuming = joinRequest.resuming === true;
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

  const onSignal = async (payload: unknown): Promise<void> => {
    const signal = decodeSignal(payload);
    const call = read();
    if (signal === null || call === null || call.callId !== signal.callId || call.phase.kind === 'ended') return;
    if (call.phase.kind === 'incoming' && !ring.holds(call, signal.from)) return;
    if (signal.to !== deps.viewerId() || signal.from === deps.viewerId()) return;
    if (call.members[signal.from] === undefined) remember({ userId: signal.from, name: '', avatar: null }, null);
    if (signal.kind === 'description') {
      session.answeredBy.add(signal.from);
      refreshPhase();
    }
    if (isFreshLinkOffer(signal, call.members[signal.from]?.link)) dropLink(signal.from);
    const link = linkTo(signal.from);
    if (link === null) return;
    try {
      if (signal.kind === 'description' && signal.type === 'answer') session.telemetry = markNegotiating(session.telemetry, deps.now());
      if (signal.kind === 'description') await link.receiveDescription({ type: signal.type, sdp: signal.sdp }, signal.epoch);
      else await link.receiveCandidate({ candidate: signal.candidate, sdpMid: signal.sdpMid, sdpMLineIndex: signal.sdpMLineIndex }, signal.epoch);
    } catch {
      /* Un signal refusé par le navigateur n'arrête pas l'appel : la reprise ICE s'en charge. */
    }
  };

  const onJoined = (payload: unknown): void => {
    const joined = decodeParticipantJoined(payload);
    const call = read();
    if (joined === null || call === null || call.callId !== joined.callId || call.phase.kind === 'ended') return;
    if (joined.person.userId === deps.viewerId()) return;
    /* Sonnerie, ou décroché dont le micro n'est pas encore là : on lui offrira une fois le média ouvert (#25357, iOS `pendingArrivals`). */
    if (call.phase.kind === 'incoming' || localStream === null) {
      if (call.isGroup) session.heldJoined.set(joined.person.userId, payload);
      return;
    }
    if (joined.iceServers !== null && joined.iceServers.length > 0) session.iceServers = joined.iceServers;
    const existing = session.links.get(joined.person.userId);
    const sameRow = joined.participantId !== null && session.currentRows.get(joined.person.userId) === joined.participantId;
    const stillNegotiating = existing !== undefined && call.members[joined.person.userId]?.link === 'connecting';
    remember(joined.person, joined.participantId, { micMuted: !joined.audio, cameraOn: joined.video });
    if (sameRow && stillNegotiating) return;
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
        ring.waitingEnded(ended.callId);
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
        ring.waitingEnded(callId);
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
        if (refresh !== null && read()?.callId === refresh.callId) adoptServers(refresh.iceServers, refresh.ttl);
        return;
      }
      case SERVER_EVENTS.CALL_TRANSLATED_SEGMENT:
      case SERVER_EVENTS.CALL_TRANSCRIPTION_ACTIVE:
        captions()?.receive(event, payload);
        return;
      case SERVER_EVENTS.CALL_QUALITY_ALERT:
      case SERVER_EVENTS.CALL_SCREEN_CAPTURE_ALERT:
      case SERVER_EVENTS.CALL_PEER_RECONNECTING:
      case SERVER_EVENTS.CALL_PEER_RECONNECTED:
        extras.onPeerAlert(event, payload);
        return;
      case SERVER_EVENTS.CALL_RECORDING_STARTED:
      case SERVER_EVENTS.CALL_RECORDING_STOPPED:
        extras.onRecordingNote(event, payload);
        return;
      case SERVER_EVENTS.CALL_CONVERSATION_CHANGED:
      case SERVER_EVENTS.CALL_PARTICIPANT_INVITED:
      case SERVER_EVENTS.CALL_INVITE_DECLINED:
      case SERVER_EVENTS.CALL_INVITE_EXPIRED:
      case SERVER_EVENTS.CALL_MUTED_BY_MODERATOR:
      case SERVER_EVENTS.CALL_REACTION_RECEIVED:
        extras.receive(event, payload);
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
  const extras = deps.createExtras({
    read,
    write,
    update,
    emit,
    request,
    viewerId: deps.viewerId,
    now: deps.now,
    schedule: deps.schedule,
    cancel: deps.cancel,
    muteSelf: toggleMic,
    ...controlState,
    session: () => session,
    userOf,
    stream: () => localStream,
    effects,
    acquireCamera: deps.acquireCamera,
    acquireCameraDevice: deps.acquireCameraDevice,
    acquireDisplay: deps.acquireDisplay,
    placeVideo,
    setCamera,
    announce: (enabled) => {
      const callId = read()?.callId ?? null;
      if (callId !== null) emit(CLIENT_EVENTS.CALL_TOGGLE_VIDEO, { callId, enabled });
    },
    failed: (failure) => showNotice(controlState.notices, { kind: 'camera-failed', failure }),
    remember: deps.rememberCamera,
  });

  const announceScreen = (enabled: boolean): void => {
    const callId = read()?.callId ?? null;
    if (callId !== null) emit(CLIENT_EVENTS.CALL_TOGGLE_SCREEN, { callId, enabled });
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

  const ring = createEngineRing({
    deps,
    store,
    read,
    write,
    update,
    session: () => session,
    generation: () => generation,
    bump: () => (generation += 1),
    emit,
    resetToIdle,
    leaveServer,
    refuse: (callId) => void departures.pay(callId, CLIENT_EVENTS.CALL_END, 'rejected'),
    acquire,
    releaseStale,
    requestJoin,
    afterJoinAck,
    startHeartbeat,
    joinExisting,
    mediaSettings,
    remember,
    ringing: preview.ringing,
    joined: onJoined,
  });
  const { incoming, accept, decline, answerWaiting, declineWaiting } = ring;

  const unlisten = listenCallEvents(
    handle,
    createEngineReconnect({
      read,
      replayDepartures: departures.replay,
      requestJoin,
      afterJoinAck,
      startHeartbeat,
      finish: (reason) => finish(reason),
    }),
  );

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
    toggleCamera: extras.toggleCamera,
    switchCamera: extras.switchCamera,
    selectCamera: extras.selectCamera,
    toggleScreen: extras.toggleScreen,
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
    setPreviewAudio: preview.setAudio,
    setPreviewVideo: preview.setVideo,
    invite: extras.invite,
    muteParticipant: extras.muteParticipant,
    react: extras.react,
    dismiss: () => {
      if (read()?.phase.kind === 'ended') resetToIdle();
      store.setState({ notice: null });
    },
    handle,
    reauthenticated: () => undefined,
    dispose: () => {
      unlisten();
      ring.forgetWaiting();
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
