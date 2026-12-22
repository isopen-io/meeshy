import { createTelemetry, type Telemetry } from './call-analytics';
import type { CaptionsPort } from './call-captions-controller';
import type { QualityLoop } from './call-quality-loop';
import type { ActiveCall } from './call-store';
import type { StartCallRequest } from './engine';
import type { JoinRefusal } from './engine-call-error';
import type { PeerLink } from './peer-link';

/**
 * **L'ÉTAT D'UN APPEL DANS LE MOTEUR** (#6382) — ce que `engine.ts` tient pour
 * l'appel en cours (liens, minuteries, télémétrie) et l'appel tel que l'écran
 * le lit à sa naissance. Sorti du moteur pour le garder sous son budget.
 */

export type Session = {
  iceServers: readonly RTCIceServer[];
  links: Map<string, PeerLink>;
  participantIds: Map<string, string>;
  /** La ligne d'appel COURANTE de chaque membre : le départ d'une ancienne ligne ne retire pas un revenant (#9111). */
  currentRows: Map<string, string>;
  ringTimer: unknown;
  /** Le seuil de 6 s sans `participant-joined` : « Appel… » devient « En attente du correspondant… » (`CallReliabilityMonitor`, iOS). */
  waitTimer: unknown;
  /** Les pairs dont une description SDP est arrivée : la sonnerie tient jusque-là, « Connexion… » ensuite. */
  answeredBy: Set<string>;
  /** Le duo au lien perdu attend le retour du pair (#9111) ; passé la grâce, on quitte. */
  lostTimer: unknown;
  heartbeat: unknown;
  qualityTimer: unknown;
  lastQualityReport: number;
  retry: StartCallRequest | null;
  cameraBeforeShare: boolean;
  loop: QualityLoop | null;
  telemetry: Telemetry;
  alertTimers: Map<string, unknown>;
  /** Les pairs qui enregistrent leur écran : la puce d'une capture ponctuelle ne les éteint pas (#16665). */
  recordingPeers: Set<string>;
  unwatchNetwork: (() => void) | null;
  /** L'appel a souffert (qualité mauvaise ou reprise) : sa note est toujours demandée (#8072). */
  troubled: boolean;
  captions: CaptionsPort | null;
  /** Le micro coupé pendant que l'appel sortant SONNE (#8480) : il se rouvre à la connexion. */
  mutedWhileRinging: boolean;
  /** Le flux distant d'un lien RETENU pendant la sonnerie (#24457) : rien ne s'entend avant le décroché, il paraît alors. */
  heldRemote: Map<string, MediaStream>;
  /** Un membre arrivé pendant la sonnerie d'un groupe, ou pendant que le décroché ouvre le micro (#25357) : on lui offre une fois le média là. */
  heldJoined: Map<string, unknown>;
  /** Une REPRISE (« Reprendre l'appel ») : la liaison a la grâce du serveur pour se rétablir (#24459, iOS `isResumingCall`). */
  resuming: boolean;
  /** Le dernier refus de jointure que son accusé a jugé : son écho `call:error` ne se redit pas (#18657). */
  joinRefusal: JoinRefusal | null;
};

export const emptySession = (): Session => ({
  iceServers: [],
  links: new Map(),
  participantIds: new Map(),
  currentRows: new Map(),
  ringTimer: null,
  waitTimer: null,
  answeredBy: new Set(),
  lostTimer: null,
  heartbeat: null,
  qualityTimer: null,
  lastQualityReport: 0,
  retry: null,
  cameraBeforeShare: false,
  loop: null,
  telemetry: createTelemetry(0),
  alertTimers: new Map(),
  recordingPeers: new Set(),
  unwatchNetwork: null,
  troubled: false,
  captions: null,
  mutedWhileRinging: false,
  heldRemote: new Map(),
  heldJoined: new Map(),
  resuming: false,
  joinRefusal: null,
});

export function baseCall(request: StartCallRequest, direction: ActiveCall['direction'], phase: ActiveCall['phase']): ActiveCall {
  return {
    callId: null,
    conversationId: request.conversationId,
    media: request.media,
    direction,
    isGroup: request.isGroup,
    title: request.title,
    avatar: request.avatar,
    peerKey: request.isGroup ? null : (request.peerKey ?? null),
    callerName: null,
    initiatorId: null,
    invitedBy: null,
    phase,
    connectedAt: null,
    endedDurationSec: null,
    micMuted: false,
    cameraOn: request.media === 'video',
    facing: 'user',
    screenSharing: false,
    members: {},
    display: 'full',
    localStream: null,
    remoteStreams: {},
    captions: [],
    journalNotes: [],
    captionsMode: 'off',
    captionPeers: [],
    transcription: 'idle',
    quality: null,
    preview: null,
    previewed: false,
  };
}
