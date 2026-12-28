/**
 * CE QUE LES ÉVÉNEMENTS D'APPEL EMPRUNTENT À `CallEventsHandler` (appels-12, #26465).
 *
 * Chaque module d'événements prend ici les seules dépendances qu'il nomme (`Pick`). L'état partagé (offres
 * retenues, délais de grâce, minuteurs) reste au gestionnaire : une fonction le relit à chaque appel.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { CallEndedEvent, CallSignalEvent } from '@meeshy/shared/types/video-call';
import type { CallAlreadyEndedError, CallService } from '../services/CallService';
import type { NotificationService } from '../services/notifications/NotificationService';
import type { PushNotificationService } from '../services/PushNotificationService';
import type { NoticingCallCaptureJournal } from '../services/calls/callActionNotice';
import type { CallRecordingService } from '../services/calls/callRecording';
import type { SocketRateLimiter } from '../utils/socket-rate-limiter';
import type { CallSocketAuth } from './call-client-reports';
import type { CallDeviceHolders } from './call-device-holders';
import type { CallInvitationLifecycle } from './call-invite-lifecycle';
import type { CallParticipantResolverDeps, resolveActiveCallParticipantDetailed } from './call-participants';
import type { PeerReconnectionAnnouncer } from './call-peer-reconnection';
import type { CallSignalReplay } from './call-signal-replay';
import type { CallTranscriptionRelayDeps } from './call-transcription-relay';
import type { MeeshyIOServer as SocketIOServer, MeeshySocket as Socket } from './typed-socket';

/** Un départ qui a levé : qui partait, de quel appel, et ce qui a échoué. */
export type FailedDeparture = {
  callId?: string;
  userId?: string;
  error: unknown;
  reason?: string;
  declines?: boolean;
};

/** La participation active lue à la coupure d'une socket, et le statut de son appel. */
export type DisconnectParticipation = {
  id: string;
  participantId: string;
  callSessionId: string;
  /** Posé quand le départ est déjà écrit : la reprise ne fait que l'annoncer. */
  leftAt?: Date | null;
  callSession: { mode: string; conversationId: string; status: string };
};

export type DisconnectGrace = {
  io: SocketIOServer;
  getUserId: (socketId: string) => string | undefined;
  participation: DisconnectParticipation;
  userId: string;
};

export type CallEventDeps = {
  readonly prisma: PrismaClient;
  readonly callService: CallService;
  readonly rateLimiter: SocketRateLimiter;
  readonly callHolders: CallDeviceHolders;
  readonly callInvitations: CallInvitationLifecycle;
  readonly callRecording: CallRecordingService;
  readonly captureJournal: NoticingCallCaptureJournal;
  readonly peerReconnection: PeerReconnectionAnnouncer;
  readonly signalReplay: CallSignalReplay;
  readonly bufferedOffers: ReadonlyMap<string, { readonly signal: CallSignalEvent; readonly bufferedAt: number }>;
  /** Partagée avec le gestionnaire, qui la vide à la fin de l'appel. */
  readonly qualityDegradedStreaks: Map<string, { streak: number; lastAt: number }>;
  /** Posé après la construction : relu à chaque usage. */
  readonly pushService: () => PushNotificationService | null;
  /** Posé après la construction : relu à chaque usage. */
  readonly notificationService: () => NotificationService | null;
  readonly isShuttingDown: () => boolean;
  readonly participantResolverDependencies: () => CallParticipantResolverDeps;
  readonly transcriptionRelayDependencies: () => CallTranscriptionRelayDeps;
  readonly resolveParticipantId: (userId: string, conversationId: string) => Promise<string | null>;
  readonly resolveActiveCallParticipantId: (userId: string, callId: string) => Promise<string | null>;
  readonly resolveActiveCallParticipantDetailed: (userId: string, callId: string) => ReturnType<typeof resolveActiveCallParticipantDetailed>;
  readonly resolvePreJoinDeclineParticipantId: (userId: string, callId: string) => Promise<string | null>;
  readonly getSignalSession: (callId: string) => ReturnType<CallService['getCallSession']>;
  readonly refreshSignalSession: (callId: string) => ReturnType<CallService['getCallSession']>;
  readonly invalidateSignalSession: (callId: string) => void;
  readonly bufferOffer: (callId: string, signal: CallSignalEvent) => void;
  readonly bufferedOfferFor: (callId: string, userId: string, participantId: string | null) => CallSignalEvent | null;
  /** Vide TOUTES les places de l'appel ; pour un seul départ, `clearBufferedOfferFor`. */
  readonly clearBufferedOffer: (callId: string) => void;
  readonly clearBufferedOfferFor: (callId: string, ...participantIdentities: readonly (string | null | undefined)[]) => void;
  readonly buildRingingTimeoutHandler: (io: SocketIOServer, callId: string) => () => Promise<void>;
  readonly postLiveCallMessage: (callId: string) => Promise<void>;
  readonly postCallSummary: (callId: string) => Promise<void>;
  readonly handleMissedCall: (callId: string) => Promise<void>;
  readonly broadcastCallEnded: (io: SocketIOServer, callId: string, conversationId: string | undefined, endedEvent: CallEndedEvent) => Promise<void>;
  readonly absorbAlreadyEndedLeave: (io: SocketIOServer, callId: string, error: CallAlreadyEndedError) => Promise<void>;
  readonly recoverDeparture: (io: SocketIOServer, socket: Socket, departure: FailedDeparture) => Promise<void>;
  readonly cancelDisconnectGrace: (callId: string, userId: string) => void;
  readonly armDisconnectGrace: (opts: DisconnectGrace, delayMs: number) => void;
  readonly refreshLateCallSummary: (callId: string) => Promise<void>;
};

/** Ce qu'une socket sait d'elle-même, posé une fois par `setupCallEvents`. */
export type CallSocketContext = CallSocketAuth & {
  readonly io: SocketIOServer;
  readonly getUserInfo?: (socketId: string) => { id: string; isAnonymous: boolean } | undefined;
  /** Le compte de la socket, même quand le gestionnaire de sockets l'a déjà oublié. */
  readonly recoverUserId: () => string | undefined;
  /** Refuse un invité et le lui dit ; vrai si c'en est un. */
  readonly denyAnonymous: () => boolean;
};
