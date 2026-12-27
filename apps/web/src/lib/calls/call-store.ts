import type { ConnectionQualityLevel } from '@meeshy/shared/types/video-call';
import { createStore, type StoreApi } from 'zustand/vanilla';

import type { DataProfile } from './call-data-profile';
import type { CallCaption, CaptionsMode, TranscriptionState } from './call-captions';
import type { CallFeedbackPrompt } from './call-feedback';
import type { CallJournalNote } from './call-journal-notes';
import type { SurvivalStage } from './call-survival';
import type { VoicemailOffer } from './voicemail-offer';
import type { IncomingChoice } from './incoming-self-preview';

/**
 * **L'ÉTAT D'UN APPEL** (#6382) — le magasin que lisent l'écran d'appel, la
 * pastille, l'en-tête du fil et le journal, et qu'écrit SEUL le moteur
 * (`calls/engine.ts`). Il ne connaît ni WebRTC ni le socket : c'est ce qui
 * permet à la coquille, au fil et au journal de l'importer sans payer le
 * moteur.
 *
 * Miroir de la machine d'`CallManager.swift` (`idle`, `ringing(isOutgoing)`,
 * `connecting`, `connected`, `reconnecting`, `ended(reason)`) et de ses
 * raisons de fin (`CallEndReason`, `WebRTCTypes.swift`).
 */

export type CallMedia = 'audio' | 'video';

export type CallEndReason = 'local' | 'remote' | 'rejected' | 'missed' | 'connectionLost' | 'failed' | 'busy' | 'permission' | 'removed';

/** Le motif LOCAL d'une fin `failed` par le guet de « Connexion… » (#24459) : « Délai d'appel dépassé » (`call.error.timeout`, iOS). */
export const CONNECT_TIMEOUT = 'CALL_TIMEOUT';
/** Le motif LOCAL d'une fin dont l'appel continue sur un autre appareil du compte (#26276, `takenOver` de `call:already-answered`). */
export const TAKEN_OVER = 'CALL_TAKEN_OVER';

export type CallPhase =
  | { readonly kind: 'outgoing' }
  | { readonly kind: 'incoming' }
  | { readonly kind: 'connecting' }
  | { readonly kind: 'connected' }
  | { readonly kind: 'reconnecting' }
  | { readonly kind: 'ended'; readonly reason: CallEndReason; readonly detail: string | null };

export type CallMember = {
  readonly userId: string;
  readonly name: string;
  readonly avatar: string | null;
  readonly micMuted: boolean;
  readonly cameraOn: boolean;
  /** Le pair partage son écran (#8063) : sa piste vidéo porte l'écran, pas sa caméra. */
  readonly screenSharing: boolean;
  /** La passerelle signale que SON lien reste dégradé (`call:quality-alert`, #8047) ; s'éteint seul. */
  readonly weakNetwork: boolean;
  /** L'AUTRE se reconnecte (`call:peer-reconnecting`, #24471, #25359) : levé par `call:peer-reconnected`, son départ, la fin de l'appel ou la grâce de rejointe. Absent ⇒ faux (aucun événement reçu). */
  readonly peerReconnecting?: boolean;
  /** Il capture l'écran de l'appel (`call:screen-capture-alert`, #8047). */
  readonly capturing: boolean;
  /** `ringing` : invité dans l'appel en cours (#8433), il sonne et n'a pas encore décroché. */
  readonly link: 'ringing' | 'waiting' | 'connecting' | 'connected' | 'reconnecting';
};

/**
 * Ce que la boucle de qualité (`call-quality-loop.ts`, #8047) a lu au dernier
 * relevé : le niveau du PIRE lien, son détail, et le stade de survie de MA vidéo.
 */
export type CallQuality = {
  readonly level: ConnectionQualityLevel;
  readonly packetLoss: number;
  readonly rtt: number;
  readonly jitter: number;
  readonly audioKbps: number;
  readonly videoKbps: number;
  readonly survival: SurvivalStage;
  /** Le profil de données que la boucle a retenu (`degraded` compris) et le débit Opus qu'elle a posé (#24467) ; absents avant le premier relevé. */
  readonly profile?: DataProfile;
  readonly audioBitrate?: number;
};

/** `full` : l'écran d'appel ; `pill` : la pastille du haut ; `bubble` : la bulle déplaçable (`CallBubbleView.swift`). */
export type CallDisplay = 'full' | 'pill' | 'bubble';

export type ActiveCall = {
  readonly callId: string | null;
  readonly conversationId: string;
  readonly media: CallMedia;
  readonly direction: 'outgoing' | 'incoming';
  readonly isGroup: boolean;
  /** Le nom de ce qu'on appelle : le pair en direct, le groupe sinon. */
  readonly title: string;
  readonly avatar: string | null;
  /** LA CLÉ DE PRÉSENCE DU PAIR d'un appel direct (#10956) — son compte, que la carte vivante indexe ; `null` pour un groupe ou un pair inconnu. */
  readonly peerKey?: string | null;
  /** Qui appelle, pour l'écran entrant d'un groupe (« Alice appelle… »). */
  readonly callerName: string | null;
  /** Qui a lancé l'appel — son admin tant qu'il y est (#8438) ; `null` tant qu'on ne le sait pas. */
  readonly initiatorId: string | null;
  /** Le nom de qui m'invite dans un appel DÉJÀ en cours (#8433) : l'écran entrant le dit. */
  readonly invitedBy: string | null;
  readonly phase: CallPhase;
  /** Appelant : six secondes se sont écoulées sans que l'autre appareil se manifeste (#24240) ; absent avant. */
  readonly waitedLong?: boolean;
  readonly connectedAt: number | null;
  readonly endedDurationSec: number | null;
  readonly micMuted: boolean;
  readonly cameraOn: boolean;
  /** Le système a repris le micro (appel GSM, alarme : piste `mute`, #18397) : « En attente ». Absent ⇒ faux. */
  readonly onHold?: boolean;
  readonly facing: 'user' | 'environment';
  /** J'émets mon écran (#8063) : la caméra est éteinte le temps du partage et revient à son arrêt. */
  readonly screenSharing: boolean;
  readonly members: Readonly<Record<string, CallMember>>;
  readonly display: CallDisplay;
  readonly localStream: MediaStream | null;
  /** Pendant MON partage : ma caméra, aperçu local seulement — jamais émise (S2.8). */
  readonly cameraPreview?: MediaStream | null;
  readonly remoteStreams: Readonly<Record<string, MediaStream>>;
  /** Le journal des sous-titres de l'appel (#8048), les deux sens, borné. */
  readonly captions: readonly CallCaption[];
  /** Les captures d'écran et les moments de l'enregistrement consenti, rangés à leur heure dans le journal (#16665). Absent : aucun. */
  readonly journalNotes?: readonly CallJournalNote[];
  readonly captionsMode: CaptionsMode;
  /** Les pairs qui ont ouvert LEUR panneau (`call:transcription-active`) : mon micro est transcrit pour eux. */
  readonly captionPeers: readonly string[];
  readonly transcription: TranscriptionState;
  readonly quality: CallQuality | null;
  /** Appelé (#8480) : l'appelant tel qu'on le voit et l'entend AVANT de décrocher ; `null` sans aperçu. */
  readonly preview: MediaStream | null;
  /** Appelant (#8480) : l'appelé me voit et m'entend pendant que ça sonne. */
  readonly previewed: boolean;
  /** Appelant (#8796) : ce que l'appelé voit et entend avant de décrocher, retenu pour CE correspondant. Absent : pas encore lu. */
  readonly previewConsent?: { readonly sendsAudio: boolean; readonly sendsVideo: boolean } | null;
  /** Appelant (#8796) : l'appelé a activé le son de l'aperçu, et l'a dit par le canal de contrôle. */
  readonly previewHeard?: boolean;
  /** La messagerie offerte par l'écran de fin, chiffrement compris (`voicemail-offer.ts`) ; absente = aucune. */
  readonly voicemail?: VoicemailOffer | null;
};

export type WaitingCall = {
  readonly callId: string;
  readonly conversationId: string;
  readonly media: CallMedia;
  readonly callerName: string;
  readonly callerAvatar: string | null;
  /** Le compte de qui appelle (#10956) : sa présence servie se peint sur la bannière. */
  readonly callerKey?: string | null;
  readonly isGroup: boolean;
  readonly title: string;
};

export type CallStoreState = {
  readonly call: ActiveCall | null;
  readonly waiting: WaitingCall | null;
  /** Un refus qui n'ouvre aucun écran (« un appel est déjà en cours »). */
  readonly notice: 'already-in-call' | null;
  /** La note demandée après l'appel qui vient de finir (#8072), échantillonnée par `feedbackPromptFor`. */
  readonly feedback: CallFeedbackPrompt | null;
};

export type CallStoreApi = StoreApi<CallStoreState>;

export function createCallStore(): CallStoreApi {
  return createStore<CallStoreState>(() => ({ call: null, waiting: null, notice: null, feedback: null }));
}

export const callStore = createCallStore();

export function isCallLive(call: ActiveCall | null): boolean {
  return call !== null && call.phase.kind !== 'ended';
}

type Reducible = Pick<ActiveCall, 'phase' | 'screenSharing' | 'cameraOn' | 'members'>;

/** Y a-t-il quelque chose à REGARDER : ma caméra, la sienne, ou un écran (`CallReducedForm`, #24161). */
export const carriesVideo = (call: Reducible): boolean => call.cameraOn || call.screenSharing || Object.values(call.members).some((member) => member.cameraOn || member.screenSharing);

/** Réduire (#24161, iOS `reducedMode`) : une vidéo part en vignette, un audio en bandeau. Une sonnerie et mon partage (P18.10) restent le bandeau. */
export const reducedDisplay = (call: Reducible | null): Extract<CallDisplay, 'pill' | 'bubble'> =>
  call !== null && call.phase.kind !== 'incoming' && !call.screenSharing && carriesVideo(call) ? 'bubble' : 'pill';

/**
 * **DANS LA CONVERSATION DE L'APPEL, NI BANDEAU NI VIGNETTE** (#24161 ; `CallReducedPresence.swift` d'iOS) — l'en-tête
 * y porte le compteur qui ramène à l'appel. Une VIDÉO y garde sa forme réduite (#24191 : on écrit en voyant l'appel) ;
 * une sonnerie aussi, sa seule porte vers la bannière. L'en-tête du fil DIT quelle conversation est à l'écran : lui
 * seul la connaît quel que soit le chemin qui l'a ouverte (deux volets, adresse par identifiant).
 */
export const visibleThreadStore = createStore<{ readonly conversationId: string | null }>(() => ({ conversationId: null }));

/** L'en-tête montre ce fil ; rend ce qui le retire. */
export function showThread(conversationId: string): () => void {
  visibleThreadStore.setState({ conversationId });
  return () => {
    if (visibleThreadStore.getState().conversationId === conversationId) visibleThreadStore.setState({ conversationId: null });
  };
}

/** Un audio effacé ici le reste à sa fin : il ne reparaît pas pour la dire (iOS `CallReducedEnding.farewell` ne part que d'une vignette qui se voyait). */
export function hiddenInThread(call: Reducible & Pick<ActiveCall, 'conversationId'>, visibleConversationId: string | null): boolean {
  if (call.phase.kind === 'incoming') return false;
  return visibleConversationId !== null && call.conversationId === visibleConversationId && !carriesVideo(call);
}

/** L'appel en cours DANS cette conversation — ce qui change le bouton du fil en « Revenir à l'appel ». */
export function liveCallIn(state: CallStoreState, conversationId: string): ActiveCall | null {
  return isCallLive(state.call) && state.call?.conversationId === conversationId ? state.call : null;
}

/** Ce qui rattache un appel à une autre conversation (`call:conversation-changed`, #19650). */
export type CallConversationSwitch = { readonly callId: string; readonly conversationId: string; readonly title: string | null };

const presentNames = (call: ActiveCall): string | null => {
  const names = Object.values(call.members).map((member) => member.name.trim()).filter((name) => name !== '');
  return names.length === 0 ? null : names.join(', ');
};

/**
 * L'APPEL CHANGE DE LIEU, PAS DE MÉDIA (#19650) — un tête-à-tête qui invite est
 * rattaché au groupe des présents : l'appel devient de groupe et porte le titre
 * du groupe, ou les noms des présents s'il n'en a pas. Un autre appel : rien.
 */
export function rebranchCall(call: ActiveCall, change: CallConversationSwitch): ActiveCall {
  if (call.callId !== change.callId) return call;
  return { ...call, conversationId: change.conversationId, isGroup: true, peerKey: null, title: change.title ?? presentNames(call) ?? call.title };
}

/**
 * Ce que la session rendue par `call:join` apprend à l'appel : son admin, et
 * son lieu. Rejoint depuis le tête-à-tête d'origine, la passerelle sert l'appel
 * du groupe (#19650) : la conversation servie, si elle diffère, est ce groupe.
 */
export function adoptJoinedSession(call: ActiveCall, session: { readonly initiatorId: string | null; readonly conversationId: string | null }): ActiveCall {
  const { callId } = call;
  const served = session.conversationId;
  const placed = callId !== null && served !== null && call.conversationId !== '' && served !== call.conversationId ? rebranchCall(call, { callId, conversationId: served, title: null }) : call;
  return session.initiatorId === null ? placed : { ...placed, initiatorId: session.initiatorId };
}

export function switchCallConversation(state: CallStoreState, change: CallConversationSwitch): CallStoreState {
  if (state.call === null) return state;
  const call = rebranchCall(state.call, change);
  return call === state.call ? state : { ...state, call };
}

/** `formattedDuration` d'iOS : `M:SS`, `H:MM:SS` passé une heure. */
export function formatCallClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const rest = String(safe % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

export function elapsedSeconds(call: Pick<ActiveCall, 'connectedAt'>, now: number): number {
  return call.connectedAt === null ? 0 : Math.max(0, Math.floor((now - call.connectedAt) / 1000));
}

export function withMember(call: ActiveCall, member: CallMember): ActiveCall {
  return { ...call, members: { ...call.members, [member.userId]: member } };
}

export function withoutMember(call: ActiveCall, userId: string): ActiveCall {
  const { [userId]: _gone, ...members } = call.members;
  const { [userId]: _stream, ...remoteStreams } = call.remoteStreams;
  return { ...call, members, remoteStreams };
}

export function patchMember(call: ActiveCall, userId: string, patch: Partial<Omit<CallMember, 'userId'>>): ActiveCall {
  const current = call.members[userId];
  return current === undefined ? call : withMember(call, { ...current, ...patch });
}

/** La fin de l'appel lève la marque « se reconnecte » de chaque pair (#25359). */
export const withoutPeerReconnecting = (members: Readonly<Record<string, CallMember>>): Readonly<Record<string, CallMember>> => Object.fromEntries(Object.entries(members).map(([id, member]) => [id, member.peerReconnecting === true ? { ...member, peerReconnecting: false } : member]));

/** La phase d'ensemble d'un maillage : le meilleur lien l'emporte (connecté > reconnexion > connexion). */
export function meshPhase(members: Readonly<Record<string, CallMember>>): 'connected' | 'reconnecting' | 'connecting' | null {
  const links = Object.values(members).map((member) => member.link);
  if (links.includes('connected')) return 'connected';
  if (links.includes('reconnecting')) return 'reconnecting';
  if (links.includes('connecting')) return 'connecting';
  return null;
}

/**
 * **LA FORME D'UN APPEL ENTRANT** (#23184 ; iOS `CallInAppBannerRule.incomingRingingMode`) — au premier plan, la
 * grande bannière ; onglet masqué, le plein écran (la sonnerie est alors celle de la notification du worker,
 * `sw-push.js`). La forme se décide UNE fois, à l'arrivée de l'appel, et tient pendant qu'il sonne.
 *
 * Dans le magasin d'appel, lu par la couche de présentation et par l'overlay : un module de plus ajouterait une entrée à la
 * liste de préchargement de `call_overlay` (`budgets.json`). La bannière elle-même (`call-incoming-banner`) vit dans son chunk.
 */

export type IncomingForm = 'banner' | 'full';

type Ringing = Pick<ActiveCall, 'callId' | 'conversationId' | 'phase' | 'display'>;

let decided: { readonly key: string; readonly form: IncomingForm; readonly choice?: IncomingChoice } | null = null;

export const forgetIncomingForm = (): void => {
  decided = null;
};

const keyOf = (call: Ringing): string => call.callId ?? `conversation:${call.conversationId}`;

const tabVisible = (): boolean => typeof document === 'undefined' || document.visibilityState !== 'hidden';

/** `visible` : l'onglet est au premier plan. Sans appel qui sonne, la forme est le plein écran. */
export function incomingFormOf(call: Ringing | null, visible: boolean = tabVisible()): IncomingForm {
  if (call === null || call.phase.kind !== 'incoming') return 'full';
  const key = keyOf(call);
  if (decided?.key !== key) decided = { key, form: visible ? 'banner' : 'full' };
  return decided.form;
}

/**
 * Toucher l'aperçu de la bannière (#26272, `actions.expand` d'iOS) : la sonnerie passe au plein écran SANS décrocher,
 * micro et caméra choisis gardés. La copie de l'appel réveille ceux qui lisent la forme dans le magasin.
 */
export function expandIncomingForm(choice: IncomingChoice): void {
  const { call } = callStore.getState();
  if (call === null || call.phase.kind !== 'incoming') return;
  decided = { key: keyOf(call), form: 'full', choice };
  callStore.setState({ call: { ...call } });
}

/** Les choix faits sur la bannière de CET appel, pour l'écran qui la remplace ; `null` s'il n'y en a pas eu. */
export const incomingChoiceOf = (call: Ringing): IncomingChoice | null => (decided?.key === keyOf(call) ? (decided.choice ?? null) : null);

/* Décidée à l'ARRIVÉE, pas à la première lecture : l'étage qui la lit est un chunk, qui peut venir après un retour sur l'onglet. */
callStore.subscribe((state) => void incomingFormOf(state.call));

/** La bannière se montre pour une sonnerie à décrocher, tant qu'on ne l'a pas rangée. */
export const bannerShown = (call: Ringing | null, form: IncomingForm): boolean => call !== null && call.phase.kind === 'incoming' && call.display === 'full' && form === 'banner';

/** Rangée, la sonnerie reste dans le bandeau d'appel réduit, quelle que soit la forme réduite demandée (aucune vignette ne sonne) ; le toucher y ramène la bannière. */
export const stowedRinging = (call: Ringing | null, form: IncomingForm): boolean => call !== null && call.phase.kind === 'incoming' && call.display !== 'full' && form === 'banner';
