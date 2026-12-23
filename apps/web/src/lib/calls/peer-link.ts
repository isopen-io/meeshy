/**
 * **UN LIEN PAIR-À-PAIR** (#6382) — une `RTCPeerConnection` vers UN membre de
 * l'appel. Un appel direct en tient une, un appel de groupe une par membre
 * (maillage, `mode: 'p2p'` : la passerelle relaie, elle ne mixe rien).
 *
 * Quatre règles, reprises d'iOS (`CallManager.swift` § 3.5) pour que le web
 * parle la même langue que l'app :
 *
 * - **négociation parfaite (W3C)** : le plus petit identifiant est POLI et
 *   cède en cas de collision d'offres, l'autre l'emporte ;
 * - **époque de négociation** (`negotiationId`) : chaque offre émise ouvre une
 *   époque, la réponse et les candidats la reprennent, et un signal d'une
 *   époque plus ancienne que la plus haute vue est écarté ;
 * - **aucun codec injecté dans le SDP** : Opus + RED passent par
 *   `setCodecPreferences` (ADR-4 iOS — un RED injecté dans le SDP a rendu
 *   l'audio muet après ICE). Seuls les paramètres `fmtp` d'Opus de la
 *   description ENVOYÉE sont réglés (`shapeSdp`, #8697). La vidéo suit
 *   H264 > VP8 > VP9 (#11319) sur chaque ligne vidéo, qu'elle vienne de
 *   l'offre, de la réponse ou d'une caméra allumée en cours d'appel ; un
 *   navigateur sans `setCodecPreferences` ni `getCapabilities` (Firefox avant
 *   128, WebView ancienne) garde sa négociation par défaut, sans erreur ;
 * - **connexion comme iOS** (`P2PWebRTCClient.swift`) : max-bundle, RTCP
 *   multiplexé, pool ICE de 4 (`peerConfiguration`).
 *
 * La reprise ICE a DEUX cadences (#25361), choisies par `cadence` : le DUO
 * (`duo`, défaut) suit iOS `CallReliabilityPolicy` — `disconnected` attend
 * 3,5 s, `failed` relance tout de suite, puis 2 → 4 s entre deux tentatives,
 * 8 au plus ; le MAILLAGE d'un appel de groupe (`mesh`) suit iOS
 * `WebRTCGroupPeerLink` et Android `GroupPeerLinkRestart` — 3 s, puis 2, 4, 8,
 * 16 s, 5 au plus. Dans les deux, la première reprise est immédiate.
 * Une offre de reprise est VEILLÉE (#19776) : sans lien reconnecté 5 s plus
 * tard, elle repart — même si aucun état ne bouge, ce qui arrive quand la
 * signalisation l'a perdue (socket morte après un changement de réseau) ;
 * une offre restée en `have-local-offer` est annulée avant d'être refaite.
 * Les reprises épuisées, un relais TURN est imposé pour une dernière, dans les
 * deux cadences (#19776, propre au web : iOS et Android rendent le lien perdu).
 */

import { browserIceTransport, type IceTransport } from './call-address-privacy';
import { videoCodecProbe, type VideoCodecFamily } from './call-codec-probe';

export type LinkState = 'connecting' | 'connected' | 'reconnecting' | 'failed';

/** Candidats distants tenus avant la description du pair : au-delà, le plus ancien sort (iOS `QualityThresholds.iceCandidateBufferCap`). */
export const MAX_BUFFERED_REMOTE_CANDIDATES = 200;

export type OutgoingSignal =
  | { readonly type: 'offer' | 'answer'; readonly sdp: string; readonly negotiationId: number }
  | { readonly type: 'ice-candidate'; readonly candidate: string; readonly sdpMid?: string; readonly sdpMLineIndex?: number; readonly negotiationId: number };

/** Ce que la passerelle a dit d'une description émise : `acked` (`success: true`, relayée), `lost` (refus, silence en 3 s ou aucune connexion : on renvoie). */
export type SignalDelivery = 'acked' | 'lost';

/**
 * Les pauses entre deux envois d'une description non acquittée, miroir de `QualityThresholds` d'iOS :
 * l'offre part TROIS fois en tout (`signalOfferMaxAttempts`), la réponse QUATRE (`signalAnswerTotalAttempts`),
 * la pause doublant depuis 0,5 s (`signalRetryInitialDelaySeconds`).
 */
export const OFFER_RESEND_DELAYS_MS: readonly number[] = [500, 1_000];
export const ANSWER_RESEND_DELAYS_MS: readonly number[] = [500, 1_000, 2_000];

export type PeerLinkDeps = {
  readonly localUserId: string;
  readonly remoteUserId: string;
  readonly iceServers: readonly RTCIceServer[];
  /** `relay` : l'adresse de l'appareil est masquée (#11507), le relais TURN est la seule route. Le réglage de l'appareil par défaut. */
  readonly transport?: IceTransport;
  /** Masqué sans aucune URL TURN : le lien ne négocie pas (jamais de rétrogradation silencieuse). Absent, le lien passe en `failed`. */
  readonly onRelayMissing?: () => void;
  readonly localStream: MediaStream;
  /** Une description rend son accusé : `lost` la fait renvoyer. Un `send` sans accusé (ancienne passerelle, candidats) rend `void` : rien à rejouer. */
  readonly send: (signal: OutgoingSignal) => void | Promise<SignalDelivery>;
  readonly onRemoteStream: (stream: MediaStream) => void;
  readonly onState: (state: LinkState) => void;
  /** Le tirage de la gigue des reprises, `Math.random` par défaut ; un témoin l'épingle. */
  readonly random?: () => number;
  /** Le canal de données `transcription` (#8048) : créé avant l'offre par l'offrant (m=application), reçu par l'autre — comme iOS. */
  readonly onChannel?: (channel: RTCDataChannel) => void;
  /** Le libellé de ce canal : `transcription` par défaut, `meeshy-preview-control` sur le lien d'aperçu (#8796, contrat d'iOS). */
  readonly channelLabel?: string;
  /** Le lien d'aperçu de l'appelé (#8480) : il ne fait que RECEVOIR, aucune piste ne s'y attache jamais. */
  readonly receiveOnly?: boolean;
  /**
   * Le lien naît RETENU (sonnerie, #24457) : l'offre reçue est appliquée et gardée, mais ni
   * réponse ni candidat local ne partent avant `answer()` — décrocher reste le seul geste
   * qui parle à l'appelant.
   */
  readonly holdAnswer?: boolean;
  /** La cadence des reprises : `mesh` pour un lien d'appel de groupe (bornes du maillage d'iOS et d'Android), `duo` par défaut. */
  readonly cadence?: LinkCadence;
  /** Le réglage de la description ENVOYÉE (#8697, `call-opus-sdp.ts`) ; la description locale reste celle du navigateur. */
  readonly shapeSdp?: (sdp: string) => string;
  /** Les codecs que l'appareil encode en matériel (#19777) ; la sonde de la page par défaut, jamais attendue. */
  readonly videoCodecEfficiency?: () => ReadonlySet<VideoCodecFamily> | null;
  readonly createConnection?: (config: RTCConfiguration) => RTCPeerConnection;
  readonly createStream?: () => MediaStream;
  readonly schedule?: (fn: () => void, ms: number) => unknown;
  readonly cancel?: (handle: unknown) => void;
};

export type PeerLink = {
  /** L'offre initiale — le membre DÉJÀ dans l'appel l'envoie au nouveau venu. */
  readonly offer: () => Promise<void>;
  /** Lève la retenue : les pistes locales sont attachées et la réponse à l'offre gardée part aussitôt. */
  readonly answer: () => Promise<void>;
  readonly receiveDescription: (description: { readonly type: 'offer' | 'answer'; readonly sdp: string }, epoch: number) => Promise<void>;
  readonly receiveCandidate: (candidate: RTCIceCandidateInit, epoch: number) => Promise<void>;
  /** `null` coupe la caméra sans renégocier ; une piste l'active (renégocie si la ligne vidéo ne sortait pas). */
  readonly setVideoTrack: (track: MediaStreamTrack | null) => Promise<void>;
  readonly setAudioTrack: (track: MediaStreamTrack | null) => Promise<void>;
  readonly setIceServers: (servers: readonly RTCIceServer[]) => void;
  /** Le réseau a changé (#19776) : une reprise ICE tout de suite, veillée, sans annoncer de reconnexion. `firstNegotiation` : aussi avant la première connexion (#24459). */
  readonly restartIce: (options?: { readonly firstNegotiation?: boolean }) => void;
  readonly connection: () => RTCPeerConnection;
  readonly close: () => void;
};

export type LinkCadence = 'duo' | 'mesh';

/** Les bornes d'une reprise : grâce avant de dire la coupure, reprises avant la dernière chance, recul `base · 2^(n-2)` plafonné. */
export type RestartBounds = { readonly graceMs: number; readonly maxAttempts: number; readonly backoffBaseMs: number; readonly backoffMaxMs: number };

export const RESTART_BOUNDS: Readonly<Record<LinkCadence, RestartBounds>> = {
  /** iOS `QualityThresholds` : `disconnectDebounceSeconds` 3,5 s (#24232), `maxReconnectAttempts` 8, recul de 2 à 4 s. */
  duo: { graceMs: 3_500, maxAttempts: 8, backoffBaseMs: 2_000, backoffMaxMs: 4_000 },
  /** iOS `WebRTCGroupPeerLink` (`disconnectGrace`, `maxRestartAttempts`, `restartBackoff`) et Android `GroupPeerLinkRestart`. */
  mesh: { graceMs: 3_000, maxAttempts: 5, backoffBaseMs: 2_000, backoffMaxMs: 16_000 },
};

export const ICE_DISCONNECT_GRACE_MS = RESTART_BOUNDS.duo.graceMs;
export const ICE_RESTART_MAX_ATTEMPTS = RESTART_BOUNDS.duo.maxAttempts;
export const ICE_RESTART_WATCHDOG_MS = 5_000;
/** ±15 % : une coupure partagée ne réveille pas tous les appareils au même instant (iOS `jitterFraction`). */
const RESTART_JITTER_FRACTION = 0.15;

export function isPolitePeer(localUserId: string, remoteUserId: string): boolean {
  return localUserId !== '' && remoteUserId !== '' && localUserId !== remoteUserId && localUserId < remoteUserId;
}

export function isStaleEpoch(incoming: number, highWaterMark: number): boolean {
  return incoming < highWaterMark;
}

const ICE_CANDIDATE_POOL_SIZE = 4;
const H264 = 'video/h264';
const VIDEO_CODEC_ORDER: readonly string[] = [H264, 'video/vp8', 'video/vp9'];
const VIDEO_RETRANSMISSION = 'video/rtx';
/** `profile_idc` du `profile-level-id` : High (0x64, constrained high compris), Main (0x4d), Baseline (0x42). */
const H264_PROFILES: readonly { readonly idc: string; readonly family: VideoCodecFamily }[] = [
  { idc: '64', family: 'h264-high' },
  { idc: '4d', family: 'h264-main' },
  { idc: '42', family: 'h264-baseline' },
];
const PROFILE_LEVEL_ID = /profile-level-id=([0-9a-f]{2})/i;

/** La configuration de la connexion, celle d'iOS (`P2PWebRTCClient.swift`) : un seul transport par pair, RTCP multiplexé, pool ICE pré-chauffé. */
export function peerConfiguration(iceServers: readonly RTCIceServer[], transport: IceTransport = 'all'): RTCConfiguration {
  return {
    iceServers: [...iceServers],
    bundlePolicy: 'max-bundle',
    rtcpMuxPolicy: 'require',
    iceCandidatePoolSize: ICE_CANDIDATE_POOL_SIZE,
    ...(transport === 'relay' ? { iceTransportPolicy: 'relay' as const } : {}),
  };
}

const h264Profile = (codec: RTCRtpCodec): number => {
  const idc = PROFILE_LEVEL_ID.exec(codec.sdpFmtpLine ?? '')?.[1]?.toLowerCase();
  const index = H264_PROFILES.findIndex((profile) => profile.idc === idc);
  return index === -1 ? H264_PROFILES.length : index;
};

const familyOf = (codec: RTCRtpCodec): VideoCodecFamily | null => {
  const mime = codec.mimeType.toLowerCase();
  if (mime === 'video/vp8') return 'vp8';
  if (mime === 'video/vp9') return 'vp9';
  return mime === H264 ? (H264_PROFILES[h264Profile(codec)]?.family ?? null) : null;
};

/**
 * H264 > VP8 > VP9 (`P2PWebRTCClient+CodecPreferences.swift`), AV1, RED et
 * ULPFEC exclus comme sur iOS, RTX gardé : sans lui la retransmission vidéo se
 * tait. Dans H264, High puis Main avant la baseline (#19777). Un codec que la
 * sonde dit encodé en matériel passe devant les autres DE SON RANG — H264
 * restant toujours en tête : les pairs natifs l'encodent en matériel.
 */
export function orderVideoCodecs(codecs: readonly RTCRtpCodec[], efficient: ReadonlySet<VideoCodecFamily> | null = null): RTCRtpCodec[] {
  const group = (codec: RTCRtpCodec): number => {
    const mime = codec.mimeType.toLowerCase();
    if (mime === VIDEO_RETRANSMISSION) return 2;
    if (mime === H264) return 0;
    return VIDEO_CODEC_ORDER.includes(mime) ? 1 : -1;
  };
  const hardware = (codec: RTCRtpCodec): number => {
    const family = familyOf(codec);
    return efficient === null || efficient.size === 0 || (family !== null && efficient.has(family)) ? 0 : 1;
  };
  const within = (codec: RTCRtpCodec): number => (codec.mimeType.toLowerCase() === H264 ? h264Profile(codec) : VIDEO_CODEC_ORDER.indexOf(codec.mimeType.toLowerCase()));
  const key = (codec: RTCRtpCodec): readonly number[] => [group(codec), hardware(codec), within(codec)];
  const compare = (a: RTCRtpCodec, b: RTCRtpCodec): number => {
    const [left, right] = [key(a), key(b)];
    return left.reduce((order, value, index) => (order !== 0 ? order : value - (right[index] ?? 0)), 0);
  };
  return codecs.filter((codec) => group(codec) !== -1).sort(compare);
}

function preferVideoCodecs(transceiver: RTCRtpTransceiver, efficient: ReadonlySet<VideoCodecFamily> | null): void {
  if (typeof transceiver.setCodecPreferences !== 'function') return;
  const capabilities = typeof RTCRtpReceiver === 'undefined' ? null : RTCRtpReceiver.getCapabilities?.('video');
  const preferred = orderVideoCodecs(capabilities?.codecs ?? [], efficient);
  if (preferred.length === 0) return;
  try {
    transceiver.setCodecPreferences(preferred);
  } catch {
    /* Navigateur sans préférence de codec : la négociation par défaut tient. */
  }
}

const RELAY_URL = /^turns?:/i;

/** Un relais TURN est-il connu ? Sans lui, imposer `relay` ne rassemblerait aucun candidat. */
export function hasRelay(servers: readonly RTCIceServer[]): boolean {
  return servers.some((server) => (Array.isArray(server.urls) ? server.urls : [server.urls]).some((url) => RELAY_URL.test(url)));
}

/** Duo : 0, 2, 4, 4 s… (iOS `CallReliabilityPolicy.reconnectBackoffSeconds`) ; maillage : 0, 2, 4, 8, 16 s. La gigue joue autour ; `unitRandom` ∈ [0, 1), 0,5 = sans gigue. */
export function restartBackoffMs(attempt: number, unitRandom = 0.5, cadence: LinkCadence = 'duo'): number {
  if (attempt <= 1) return 0;
  const { backoffBaseMs, backoffMaxMs } = RESTART_BOUNDS[cadence];
  const base = Math.min(backoffBaseMs * 2 ** (attempt - 2), backoffMaxMs);
  return Math.max(0, Math.round(base + base * RESTART_JITTER_FRACTION * (unitRandom * 2 - 1)));
}

function preferOpusRed(transceiver: RTCRtpTransceiver): void {
  if (typeof transceiver.setCodecPreferences !== 'function') return;
  const capabilities = typeof RTCRtpReceiver === 'undefined' ? null : RTCRtpReceiver.getCapabilities?.('audio');
  const codecs = capabilities?.codecs ?? [];
  const preferred = [
    ...codecs.filter((codec) => codec.mimeType.toLowerCase() === 'audio/opus'),
    ...codecs.filter((codec) => codec.mimeType.toLowerCase() === 'audio/red'),
    ...codecs.filter((codec) => !['audio/opus', 'audio/red'].includes(codec.mimeType.toLowerCase())),
  ];
  if (preferred.length === 0) return;
  try {
    transceiver.setCodecPreferences(preferred);
  } catch {
    /* Navigateur sans préférence de codec : la négociation par défaut tient. */
  }
}

const kindOf = (transceiver: RTCRtpTransceiver): string | null => transceiver.receiver.track?.kind ?? transceiver.sender.track?.kind ?? null;

const pageCodecEfficiency = (): ReadonlySet<VideoCodecFamily> | null => {
  videoCodecProbe.prime();
  return videoCodecProbe.current();
};

export function createPeerLink(deps: PeerLinkDeps): PeerLink {
  const schedule = deps.schedule ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const cancel = deps.cancel ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const createConnection = deps.createConnection ?? ((config: RTCConfiguration) => new RTCPeerConnection(config));
  const polite = isPolitePeer(deps.localUserId, deps.remoteUserId);
  const cadence = deps.cadence ?? 'duo';
  const bounds = RESTART_BOUNDS[cadence];
  const codecEfficiency = deps.videoCodecEfficiency ?? pageCodecEfficiency;

  const transport = deps.transport ?? browserIceTransport();
  const pc = createConnection(peerConfiguration(deps.iceServers, transport));
  const remote = (deps.createStream ?? (() => new MediaStream()))();

  let epoch = 0;
  let makingOffer = false;
  let ignoreOffer = false;
  let autoNegotiate = false;
  let closed = false;
  let everConnected = false;
  let restartAttempt = 0;
  let graceTimer: unknown = null;
  let restartTimer: unknown = null;
  let watchdogTimer: unknown = null;
  let relayForced = false;
  let held = deps.holdAnswer === true;
  const channelLabel = deps.channelLabel ?? 'transcription';
  let servers: readonly RTCIceServer[] = deps.iceServers;
  let pendingCandidates: readonly RTCIceCandidateInit[] = [];
  let resendTimers: readonly unknown[] = [];
  let remoteOffer: { readonly sdp: string; readonly epoch: number } | null = null;
  let answered: { readonly sdp: string; readonly epoch: number; readonly signal: OutgoingSignal } | null = null;
  let audioTransceiver: RTCRtpTransceiver | null = null;
  let videoTransceiver: RTCRtpTransceiver | null = null;

  /** Masqué sans TURN, le lien ne négocie RIEN : un candidat hôte ou réflexif révélerait l'adresse. Retenu (sonnerie), il se tait : l'échec se dit au décroché (#25358). */
  const relayMissing = (): boolean => {
    if (transport !== 'relay' || hasRelay(servers)) return false;
    if (held) return true;
    if (!closed) (deps.onRelayMissing ?? (() => deps.onState('failed')))();
    return true;
  };

  const audioTrack = (): MediaStreamTrack | null => deps.localStream.getAudioTracks()[0] ?? null;
  const videoTrack = (): MediaStreamTrack | null => deps.localStream.getVideoTracks()[0] ?? null;

  const cancelResends = (): void => {
    for (const timer of resendTimers) cancel(timer);
    resendTimers = [];
  };

  /** Une description reste à livrer tant que le lien vit, que son époque est la courante et, pour une offre, qu'elle attend encore sa réponse. */
  const stillDue = (signal: OutgoingSignal): boolean =>
    !closed && signal.negotiationId === epoch && (signal.type !== 'offer' || pc.signalingState === 'have-local-offer');

  /** Émet une description et, faute d'accusé, la renvoie à cadence bornée tant qu'elle reste à livrer. */
  const deliver = (signal: OutgoingSignal, delays: readonly number[], attempt: number): void => {
    const outcome = deps.send(signal);
    if (outcome === undefined || typeof outcome.then !== 'function') return;
    const lost = (): void => {
      const delay = delays[attempt];
      if (delay === undefined || !stillDue(signal)) return;
      const timer = schedule(() => {
        resendTimers = resendTimers.filter((entry) => entry !== timer);
        if (stillDue(signal)) deliver(signal, delays, attempt + 1);
      }, delay);
      resendTimers = [...resendTimers, timer];
    };
    void outcome.then((delivery) => (delivery === 'acked' ? undefined : lost()), lost);
  };

  const sendDescription = (): void => {
    const description = pc.localDescription;
    if (description === null || (description.type !== 'offer' && description.type !== 'answer')) return;
    const signal: OutgoingSignal = { type: description.type, sdp: deps.shapeSdp?.(description.sdp) ?? description.sdp, negotiationId: epoch };
    if (description.type === 'answer' && remoteOffer !== null) answered = { ...remoteOffer, signal };
    deliver(signal, description.type === 'offer' ? OFFER_RESEND_DELAYS_MS : ANSWER_RESEND_DELAYS_MS, 0);
  };

  const makeOffer = async (options?: { readonly iceRestart?: boolean }): Promise<void> => {
    if (closed || makingOffer) return;
    try {
      makingOffer = true;
      epoch += 1;
      cancelResends();
      if (options?.iceRestart === true) {
        if (pc.signalingState === 'have-local-offer') await pc.setLocalDescription({ type: 'rollback' });
        await pc.setLocalDescription(await pc.createOffer({ iceRestart: true }));
      } else await pc.setLocalDescription();
      sendDescription();
    } finally {
      makingOffer = false;
    }
  };

  const clearTimer = (timer: unknown): null => {
    if (timer !== null) cancel(timer);
    return null;
  };

  /** La dernière chance : tout passer par le relais TURN (UDP bloqué, NAT symétrique des deux côtés). */
  const forceRelay = (): boolean => {
    if (relayForced || !hasRelay(servers)) return false;
    try {
      pc.setConfiguration({ ...pc.getConfiguration(), iceTransportPolicy: 'relay' });
    } catch {
      return false;
    }
    relayForced = true;
    return true;
  };

  const sendRestart = async (): Promise<void> => {
    watchdogTimer = clearTimer(watchdogTimer);
    if (closed) return;
    watchdogTimer = schedule(watch, ICE_RESTART_WATCHDOG_MS);
    await makeOffer({ iceRestart: true });
  };

  /** La veille d'une offre de reprise : reconnecté, rien ; ICE vivant mais offre sans réponse, on l'annule ; sinon on relance. */
  const watch = (): void => {
    watchdogTimer = null;
    if (closed) return;
    if (pc.connectionState !== 'connected') {
      restart();
      return;
    }
    if (pc.signalingState === 'have-local-offer' && !makingOffer) void pc.setLocalDescription({ type: 'rollback' }).catch(() => undefined);
  };

  const restart = (): void => {
    restartTimer = clearTimer(restartTimer);
    graceTimer = clearTimer(graceTimer);
    watchdogTimer = clearTimer(watchdogTimer);
    if (closed) return;
    restartAttempt += 1;
    const lastChance = restartAttempt > bounds.maxAttempts;
    if (lastChance && !forceRelay()) {
      deps.onState('failed');
      return;
    }
    deps.onState('reconnecting');
    restartTimer = schedule(() => {
      restartTimer = null;
      void sendRestart().catch(() => undefined);
    }, lastChance ? 0 : restartBackoffMs(restartAttempt, (deps.random ?? Math.random)(), cadence));
  };

  pc.onicecandidate = (event) => {
    const candidate = event.candidate;
    if (candidate === null || candidate.candidate === '') return;
    deps.send({
      type: 'ice-candidate',
      candidate: candidate.candidate,
      ...(candidate.sdpMid === null ? {} : { sdpMid: candidate.sdpMid }),
      ...(candidate.sdpMLineIndex === null ? {} : { sdpMLineIndex: candidate.sdpMLineIndex }),
      negotiationId: epoch,
    });
  };

  pc.ontrack = (event) => {
    if (!remote.getTracks().includes(event.track)) remote.addTrack(event.track);
    deps.onRemoteStream(remote);
  };

  pc.ondatachannel = (event) => {
    if (event.channel.label === channelLabel) deps.onChannel?.(event.channel);
  };

  pc.onnegotiationneeded = () => {
    if (!autoNegotiate) return;
    void makeOffer().catch(() => undefined);
  };

  pc.onconnectionstatechange = () => {
    if (closed) return;
    const state = pc.connectionState;
    if (state === 'connected') {
      graceTimer = clearTimer(graceTimer);
      restartTimer = clearTimer(restartTimer);
      restartAttempt = 0;
      everConnected = true;
      autoNegotiate = true;
      deps.onState('connected');
      return;
    }
    if (state === 'disconnected') {
      /* #24232 : un lien établi ne dit « reconnexion » qu'à la fin de la grâce (`restart`), comme iOS ; un accroc plus court ne se voit pas. */
      if (!everConnected) deps.onState('connecting');
      if (graceTimer === null) {
        graceTimer = schedule(() => {
          graceTimer = null;
          if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') restart();
        }, bounds.graceMs);
      }
      return;
    }
    if (state === 'failed') {
      graceTimer = clearTimer(graceTimer);
      restart();
    }
  };

  pc.onsignalingstatechange = () => {
    if (pc.signalingState === 'stable' && pc.remoteDescription !== null) autoNegotiate = true;
  };

  const drainCandidates = async (): Promise<void> => {
    const queued = pendingCandidates;
    pendingCandidates = [];
    for (const candidate of queued) await pc.addIceCandidate(candidate).catch(() => undefined);
  };

  /** Le côté qui RÉPOND s'accroche aux lignes de l'offre plutôt que d'en ajouter. */
  const bindAnswererTracks = async (): Promise<void> => {
    if (deps.receiveOnly === true) {
      for (const transceiver of pc.getTransceivers()) transceiver.direction = 'recvonly';
      return;
    }
    for (const transceiver of pc.getTransceivers()) {
      const kind = kindOf(transceiver);
      if (kind === 'audio' && audioTransceiver === null) {
        audioTransceiver = transceiver;
        const track = audioTrack();
        if (track !== null) await transceiver.sender.replaceTrack(track);
        transceiver.direction = 'sendrecv';
      }
      if (kind === 'video' && videoTransceiver === null) {
        videoTransceiver = transceiver;
        const track = videoTrack();
        if (track !== null) {
          await transceiver.sender.replaceTrack(track);
          transceiver.direction = 'sendrecv';
        }
      }
    }
    if (audioTransceiver === null) {
      const track = audioTrack();
      if (track !== null) audioTransceiver = pc.addTransceiver(track, { direction: 'sendrecv', streams: [deps.localStream] });
    }
  };

  /** Les pistes locales, acquises après la sonnerie, prennent les lignes que l'offre gardée a liées sans elles. */
  const attachLocalTracks = async (): Promise<void> => {
    const audio = audioTrack();
    if (audioTransceiver !== null && audio !== null) {
      await audioTransceiver.sender.replaceTrack(audio);
      audioTransceiver.direction = 'sendrecv';
    }
    const video = videoTrack();
    if (videoTransceiver !== null && video !== null) {
      await videoTransceiver.sender.replaceTrack(video);
      videoTransceiver.direction = 'sendrecv';
    }
  };

  return {
    answer: async () => {
      if (closed || !held) return;
      held = false;
      if (relayMissing()) return;
      if (pc.signalingState !== 'have-remote-offer') return;
      await attachLocalTracks();
      if (!everConnected) deps.onState('connecting');
      await pc.setLocalDescription();
      sendDescription();
    },

    offer: async () => {
      if (relayMissing()) return;
      const audio = audioTrack();
      audioTransceiver = pc.addTransceiver(audio ?? 'audio', { direction: 'sendrecv', streams: [deps.localStream] });
      preferOpusRed(audioTransceiver);
      const video = videoTrack();
      videoTransceiver = pc.addTransceiver(video ?? 'video', { direction: video === null ? 'recvonly' : 'sendrecv', streams: [deps.localStream] });
      preferVideoCodecs(videoTransceiver, codecEfficiency());
      if (deps.onChannel !== undefined && typeof pc.createDataChannel === 'function') deps.onChannel(pc.createDataChannel(channelLabel, { ordered: true }));
      deps.onState('connecting');
      await makeOffer();
    },

    receiveDescription: async (description, incomingEpoch) => {
      if (closed || isStaleEpoch(incomingEpoch, epoch) || relayMissing()) return;
      if (description.type === 'offer' && answered !== null && answered.sdp === description.sdp && answered.epoch === incomingEpoch) {
        cancelResends();
        deliver(answered.signal, ANSWER_RESEND_DELAYS_MS, 0);
        return;
      }
      if (incomingEpoch !== epoch) cancelResends();
      epoch = Math.max(epoch, incomingEpoch);
      if (description.type === 'answer') cancelResends();
      const replacesHeldOffer = held && pc.signalingState === 'have-remote-offer';
      const collision = description.type === 'offer' && !replacesHeldOffer && (makingOffer || pc.signalingState !== 'stable');
      ignoreOffer = !polite && collision;
      if (ignoreOffer) return;
      await pc.setRemoteDescription(description);
      await drainCandidates();
      if (description.type !== 'offer') return;
      remoteOffer = { sdp: description.sdp, epoch: incomingEpoch };
      if (audioTransceiver === null || videoTransceiver === null) await bindAnswererTracks();
      if (audioTransceiver !== null) preferOpusRed(audioTransceiver);
      if (videoTransceiver !== null) preferVideoCodecs(videoTransceiver, codecEfficiency());
      if (held) return;
      if (!everConnected) deps.onState('connecting');
      await pc.setLocalDescription();
      sendDescription();
    },

    receiveCandidate: async (candidate, incomingEpoch) => {
      if (closed || isStaleEpoch(incomingEpoch, epoch)) return;
      if (pc.remoteDescription === null) {
        pendingCandidates = [...pendingCandidates, candidate].slice(-MAX_BUFFERED_REMOTE_CANDIDATES);
        return;
      }
      try {
        await pc.addIceCandidate(candidate);
      } catch (error) {
        if (!ignoreOffer) throw error;
      }
    },

    setVideoTrack: async (track) => {
      if (closed || deps.receiveOnly === true) return;
      if (videoTransceiver === null) {
        if (track === null) return;
        videoTransceiver = pc.addTransceiver(track, { direction: 'sendrecv', streams: [deps.localStream] });
        preferVideoCodecs(videoTransceiver, codecEfficiency());
        return;
      }
      await videoTransceiver.sender.replaceTrack(track);
      if (track !== null && videoTransceiver.direction !== 'sendrecv') videoTransceiver.direction = 'sendrecv';
    },

    setAudioTrack: async (track) => {
      if (closed || audioTransceiver === null || deps.receiveOnly === true) return;
      await audioTransceiver.sender.replaceTrack(track);
    },

    setIceServers: (next) => {
      if (closed) return;
      servers = next;
      pc.setConfiguration({ ...pc.getConfiguration(), iceServers: [...next], ...(transport === 'relay' || relayForced ? { iceTransportPolicy: 'relay' as const } : {}) });
    },

    restartIce: (options) => {
      /* Une première négociation n'est relancée que sur demande expresse : le guet de « Connexion… » (#24459, iOS `evaluateConnecting`). */
      if (closed || (!everConnected && options?.firstNegotiation !== true)) return;
      graceTimer = clearTimer(graceTimer);
      restartTimer = clearTimer(restartTimer);
      restartAttempt = 1;
      void sendRestart().catch(() => undefined);
    },

    connection: () => pc,

    close: () => {
      if (closed) return;
      closed = true;
      cancelResends();
      graceTimer = clearTimer(graceTimer);
      restartTimer = clearTimer(restartTimer);
      watchdogTimer = clearTimer(watchdogTimer);
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.ondatachannel = null;
      pc.onnegotiationneeded = null;
      pc.onconnectionstatechange = null;
      pc.onsignalingstatechange = null;
      pc.close();
    },
  };
}
