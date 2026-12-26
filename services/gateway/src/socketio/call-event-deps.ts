/**
 * CE QUE LES ÉVÉNEMENTS D'APPEL EMPRUNTENT À `CallEventsHandler` (appels-12, #26465).
 *
 * Chaque module d'événements prend ici les seules dépendances qu'il nomme (`Pick`). L'état partagé (offres
 * retenues, délais de grâce, minuteurs) reste au gestionnaire : une fonction le relit à chaque appel.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { CallService } from '../services/CallService';
import type { SocketRateLimiter } from '../utils/socket-rate-limiter';
import type { CallSocketAuth } from './call-client-reports';
import type { CallDeviceHolders } from './call-device-holders';
import type { CallParticipantResolverDeps } from './call-participants';
import type { PeerReconnectionAnnouncer } from './call-peer-reconnection';
import type { CallTranscriptionRelayDeps } from './call-transcription-relay';
import type { MeeshyIOServer as SocketIOServer } from './typed-socket';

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
  readonly peerReconnection: PeerReconnectionAnnouncer;
  /** Partagée avec le gestionnaire, qui la vide à la fin de l'appel. */
  readonly qualityDegradedStreaks: Map<string, { streak: number; lastAt: number }>;
  readonly isShuttingDown: () => boolean;
  readonly participantResolverDependencies: () => CallParticipantResolverDeps;
  readonly transcriptionRelayDependencies: () => CallTranscriptionRelayDeps;
  readonly resolveActiveCallParticipantId: (userId: string, callId: string) => Promise<string | null>;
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
