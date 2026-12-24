import type { CallReactionEmoji } from '@meeshy/shared/types/call-control-law';
import type { DecodedPerson } from './call-decode';
import type { CallReports } from './call-analytics';
import type { Facing, MediaFailure } from './call-media';
import type { ActiveCall, CallMedia, CallStoreApi } from './call-store';
import type { CaptionsContext, CaptionsPort } from './call-captions-controller';
import type { CameraEffectsPort } from './camera-effects';
import type { CallFeedbackIssue, CallFeedbackRating } from './call-feedback';
import type { QualityLoop, QualityLoopDeps } from './call-quality-loop';
import type { playCue, primeTones, startTone, stopTone } from './call-tones';
import type { CallTransport } from './call-transport';
import type { CallNoticeStoreApi, CallReactionStoreApi } from './call-control-state';
import type { EngineExtras, EngineExtrasDeps } from './engine-extras';
import type { EngineQuality, EngineQualityDeps } from './engine-quality';
import type { EngineConnectWatch, EngineConnectWatchDeps } from './engine-connect-watch';
import type { CallPreviewConsentStore } from './call-preview-consent';
import type { EnginePreview, EnginePreviewDeps } from './engine-preview';
import type { PeerLink, PeerLinkDeps } from './peer-link';

/**
 * **LE CONTRAT DU MOTEUR** (#26280) — ce que `engine.ts` reçoit (ses
 * dépendances) et ce qu'il offre à l'écran. Types seuls : rien ici ne pèse
 * dans le chunk.
 */

/** Décrocher (P17) : caméra coupée (« Sans vidéo »), micro coupé — choisis AVANT de décrocher, rien ne part avant. */
export type AcceptOptions = { readonly audioOnly?: boolean; readonly micMuted?: boolean };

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

export type CallEngineDeps = {
  readonly store: CallStoreApi;
  readonly transport: () => CallTransport | null;
  readonly viewerId: () => string;
  /** La conversation accepte-t-elle un clair ? Un régime inconnu répond non (#26110). */
  readonly servesPlaintext: (conversationId: string) => boolean;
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
  /** Le micro par défaut, repris quand sa piste se termine en cours d'appel (#25568) ; absent, le micro est coupé et dit. */
  readonly acquireMicrophone?: () => Promise<MediaStreamTrack>;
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
