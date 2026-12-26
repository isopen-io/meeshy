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

export type CallEventDeps = {
  readonly prisma: PrismaClient;
  readonly callService: CallService;
  readonly rateLimiter: SocketRateLimiter;
  readonly callHolders: CallDeviceHolders;
  readonly peerReconnection: PeerReconnectionAnnouncer;
  /** Partagée avec le gestionnaire, qui la vide à la fin de l'appel. */
  readonly qualityDegradedStreaks: Map<string, { streak: number; lastAt: number }>;
  readonly participantResolverDependencies: () => CallParticipantResolverDeps;
  readonly transcriptionRelayDependencies: () => CallTranscriptionRelayDeps;
  readonly resolveActiveCallParticipantId: (userId: string, callId: string) => Promise<string | null>;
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
