/**
 * CallService - Business logic for video/audio calls (Phase 1A: P2P MVP)
 *
 * Handles:
 * - Call initiation (P2P mode only)
 * - Participant joining/leaving
 * - Call state management
 * - Validation (DIRECT/GROUP conversations only)
 *
 * Unified Participant model: all calls use participantId
 */

import { noteAnsweredCall } from './relations/callInteractions.js';
import { PrismaClient, CallMode, CallStatus, CallEndReason, ParticipantRole, Prisma } from '@meeshy/shared/prisma/client';
import { logger } from '../utils/logger';
import { MESSAGE_ATTACHMENT_ORDER } from './attachments/attachmentIncludes';
import { CALL_ERROR_CODES, type CallEndedEvent, type CallParticipantLeftEvent } from '@meeshy/shared/types/video-call';
import {
  CALL_BACKGROUND_HEARTBEAT_TIMEOUT_MS,
  CALL_CONNECTING_GRACE_MS,
  CALL_HEARTBEAT_TIMEOUT_MS,
  CALL_MAX_PARTICIPANTS,
  CALL_REJOIN_GRACE_MS,
  CALL_RING_TIMEOUT_MS
} from '@meeshy/shared/types/call-rules';
import {
  buildCallSummaryWithMetadata,
  buildGarbageCollectedConversion,
  buildLiveCallMetadata,
  callSummaryClientMessageId
} from '@meeshy/shared/utils/call-summary';
import { TURNCredentialService } from './TURNCredentialService';
import { ActiveCallClaim, type ActiveCallChangedListener } from './calls/activeCallClaim';
import { fireAndForget } from './calls/fireAndForget';
import { notifyMissedCallAfterEndDetached } from './calls/missedCallAfterEnd';
import { LoneSurvivorGrace } from './calls/loneSurvivorGrace';
import { isDuoCall } from './calls/answeredCallRoster';
import { LIVE_MESSAGE_MARK, lifetimeAtSend } from './messaging/liveMessage';
import { lifetimeAtRewrite } from './messaging/messageLifetime';
import { isConversationClosed } from './messaging/conversationWriteAdmission';
import type { CallHistoryItem } from './callHistory';
import { listCallHistory } from './calls/callHistoryList';
import { unrespondedParticipantUserIds } from './calls/unrespondedParticipants';
import { clearRingJoin, isRingJoinOnly, ringJoinStamp } from './calls/ringJoin';
import { preAnswerEndOutcome, leaveEffectiveReason, reporterIsCallInitiator } from './calls/preAnswerPickup';
import { resolveCallSummaryParticipantIds } from './calls/callSummaryParticipants';
import { assertDirectCalleeReachable } from './calls/callRingPolicy';
import { mayReadCallSession } from './calls/callSessionReadAccess';
import { assertCallableConversationType, assertViewerMayStartCall } from './calls/callStartAdmission';
import { commitCallEnd } from './calls/endCallRetry';
import { callEngagementCrediter } from './calls/callEngagementCredits';
import { guardedTimeout } from '../utils/guarded-timer';
import { KeyedMutex } from '../utils/keyed-mutex';
import { accountParticipantIds, LIVE_CALL_PARTICIPATION } from './calls/liveCallParticipations';
import { prismaCallCaptureJournal, toTranscriptCaptures } from './calls/callCaptureJournal';
import type { CallTranscriptCapture } from '@meeshy/shared/types/call-capture';
import { persistCallStats as persistCallStatsOn, type CallStatsReport } from './calls/callStatsPersistence';
import { CALL_SUMMARY_FACTS_SELECT, callSummaryFacts, isLiveCallBubble } from './calls/callSummaryFacts';

// Mirror of `CALL_TERMINAL_STATUSES` (@meeshy/shared/types/video-call),
// typed on the Prisma enum — keep both lists in sync.
const TERMINAL_STATUSES: CallStatus[] = [
  CallStatus.ended,
  CallStatus.missed,
  CallStatus.rejected,
  CallStatus.failed
];

/**
 * Thrown by `joinCallAttempt` when the call is already in a terminal state.
 * Carries the call's REAL `endReason` (Prisma `CallSession.endReason`) on top
 * of the usual `CODE: message` string `parseCallHandlerError` still parses
 * from `.message` (unchanged, so every existing `CALL_ENDED` gate keeps
 * working unmodified) — `CallEventsHandler`'s `call:join` catch block reads
 * `.endReason` off the instance to enrich the ack. Without this, a client
 * rejoining after a reconnect (`rejoinActiveCallAfterReconnect`, web) cannot
 * tell a benign hangup (`completed`, `missed`, `rejected`) from a transient
 * failure the reconnect grace window lost the race against
 * (`connectionLost`, `heartbeatTimeout`) — the one case where offering the
 * caller a "Retry" affordance is correct.
 */
export class CallAlreadyEndedError extends Error {
  constructor(readonly endReason: CallEndReason) {
    super(`${CALL_ERROR_CODES.CALL_ENDED}: This call has already ended`);
    this.name = 'CallAlreadyEndedError';
  }
}

const ACTIVE_STATUSES: CallStatus[] = [
  CallStatus.initiated,
  CallStatus.ringing,
  CallStatus.connecting,
  CallStatus.active,
  CallStatus.reconnecting
];

// P3 — sender include for the call-summary system message, mirroring the
// `message:new` broadcast shape produced by the normal message path so iOS/web
// can render it like any other message.
export const CALL_SUMMARY_MESSAGE_INCLUDE = {
  sender: {
    select: {
      id: true,
      displayName: true,
      avatar: true,
      type: true,
      nickname: true,
      userId: true,
      user: {
        select: {
          id: true,
          username: true,
          displayName: true,
          firstName: true,
          lastName: true,
          avatar: true
        }
      }
    }
  },
  attachments: { orderBy: MESSAGE_ATTACHMENT_ORDER }
} as const satisfies Prisma.MessageInclude;

// Type for CallSession with populated participants
type CallSessionWithParticipants = Prisma.CallSessionGetPayload<{
  include: {
    participants: {
      include: {
        participant: {
          include: {
            user: {
              select: {
                id: true;
                username: true;
                displayName: true;
                avatar: true;
              };
            };
          };
        };
      };
    };
    initiator: {
      select: {
        id: true;
        username: true;
        displayName: true;
        avatar: true;
      };
    };
    conversation: {
      select: {
        id: true;
        identifier: true;
        type: true;
        title: true;
      };
    };
  };
}>;

/** `rejoined` : l'utilisateur était déjà participant actif — le join n'a rien écrit (#11468). */
type JoinCallResult = {
  callSession: CallSessionWithParticipants;
  iceServers: RTCIceServer[];
  rejoined: boolean;
};

const callSessionInclude = {
  participants: {
    include: {
      participant: {
        include: {
          user: {
            select: {
              id: true,
              username: true,
              displayName: true,
              avatar: true
            }
          }
        }
      }
    }
  },
  initiator: {
    select: {
      id: true,
      username: true,
      displayName: true,
      avatar: true
    }
  },
  conversation: {
    select: {
      id: true,
      identifier: true,
      type: true,
      title: true
    }
  }
} as const;

interface InitiateCallData {
  conversationId: string;
  initiatorId: string;
  participantId: string;
  type: 'video' | 'audio';
  settings?: {
    audioEnabled?: boolean;
    videoEnabled?: boolean;
    screenShareEnabled?: boolean;
  };
}

interface JoinCallData {
  callId: string;
  userId: string;
  participantId: string;
  isAnonymous?: boolean;
  /** #24453 — le client rejoint pendant la sonnerie : sa ligne ne prouve pas un décroché. */
  onRing?: boolean;
  settings?: {
    audioEnabled?: boolean;
    videoEnabled?: boolean;
  };
}

interface LeaveCallData {
  callId: string;
  userId: string;
  participantId: string;
  // Overrides the default `completed` end reason for a post-answer leave.
  // Set by CallEventsHandler.leaveParticipationAndBroadcast (the only caller
  // reached from a disconnect-grace expiry, never an explicit call:leave/
  // call:end) to `connectionLost` — otherwise a genuine involuntary
  // disconnect is indistinguishable from a deliberate hangup, which also
  // silently excludes it from the web retry-on-failure feature
  // (isRetryableCallFailure only treats failed/connectionLost as retryable).
  endReasonHint?: CallEndReason;
  // #9088 — endCall() delegating a group hang-up hands over what it already read.
  snapshot?: { call: Prisma.CallSessionGetPayload<{ include: { participants: true } }>; isDirectCall: boolean };
}

export class CallService {
  private turnCredentialService: TURNCredentialService;
  private heartbeats: Map<string, Map<string, number>> = new Map();
  private ringingTimeouts: Map<string, NodeJS.Timeout> = new Map();
  private heartbeatDbWriteTimers: Map<string, NodeJS.Timeout> = new Map();
  // Participants that signalled call:backgrounded; they receive an extended
  // heartbeat grace period so CallKit audio calls survive iOS socket suspension.
  private backgroundedParticipants: Map<string, Set<string>> = new Map();
  // Sonnerie, grâces et battements : `@meeshy/shared/types/call-rules` (#8074).
  private readonly RINGING_TIMEOUT_MS = CALL_RING_TIMEOUT_MS;
  private readonly RINGING_REHYDRATE_FLOOR_MS = 5_000; // item H — min budget after boot rehydration
  private readonly HEARTBEAT_DB_DEBOUNCE_MS = 30_000; // Write at most every 30s per participant
  private readonly BACKGROUND_HEARTBEAT_TIMEOUT_MS = CALL_BACKGROUND_HEARTBEAT_TIMEOUT_MS;
  // Phantom-cleanup staleness (`isPhantomCallStale`): the SAME yardstick the
  // periodic GC sweep uses, evaluated immediately instead of on the next tick.
  private readonly PHANTOM_CONNECTING_GRACE_MS = CALL_CONNECTING_GRACE_MS;
  private readonly PHANTOM_HEARTBEAT_GRACE_MS = CALL_HEARTBEAT_TIMEOUT_MS;
  // Live-call message — initiateCall's own GC sweeps (phantom/zombie) end
  // calls with `garbageCollected` WITHOUT going through any summary path: an
  // already-posted live message would read "en cours" forever. The socket
  // layer wires this to `postCallSummaryForTerminatedCall`, which converts
  // an orphaned live message to `failed`. Fire-and-forget, never blocking.
  private reapedCallCallback: ((callId: string) => Promise<void> | void) | null = null;

  // Wired in server.ts to CallEventsHandler.broadcastCallEndedForTerminatedCall.
  // The REST end/leave routes have no `io`, so they delegate the `call:ended`
  // fanout through this callback (same audience as the socket handlers).
  private callEndedBroadcaster:
    | ((callId: string, conversationId: string | undefined, endedEvent: CallEndedEvent) => Promise<void> | void)
    | null = null;

  // #23568 — même pont, autre canal : les écrivains terminaux non-socket n'ont
  // pas d'`io`, donc la notification « appel manqué » passe par ce rappel.
  // Câblé dans server.ts à CallEventsHandler.createMissedCallNotifications,
  // jumeau de CallCleanupService.setMissedCallNotificationCallback.
  private missedCallNotifier: ((callId: string) => Promise<void> | void) | null = null;

  // Wired in server.ts to CallEventsHandler.invalidateSignalSession. Bridges
  // this service's own GC sweeps (which write `CallParticipant.leftAt`) into
  // that handler's documented invariant: every path writing `leftAt` must
  // evict its 2s `call:signal` session cache entry. Mirrors callEndedBroadcaster.
  private signalCacheInvalidator: ((callId: string) => void) | null = null;

  readonly activeCallClaim: ActiveCallClaim;

  // Wired in server.ts to CallEventsHandler.broadcastParticipantLeftForRest.
  // Sibling of callEndedBroadcaster: the REST end/leave routes have no `io`,
  // so `DELETE /calls/:id/participants/:pid` (self-leave AND moderator kick)
  // never emitted CALL_EVENTS.PARTICIPANT_LEFT at all — only the socket
  // `call:leave` handler did. Unlike callEndedBroadcaster this must fire
  // UNCONDITIONALLY, not just when the call goes terminal: a group-call leave
  // that keeps the call alive still needs its former peers' WebRTC teardown
  // (VideoCallInterface's own PARTICIPANT_LEFT listener) and roster update
  // (CallManager's), which otherwise only happened ~120s later at GC.
  private participantLeftBroadcaster:
    | ((callId: string, event: CallParticipantLeftEvent) => Promise<void> | void)
    | null = null;

  constructor(
    private prisma: PrismaClient,
    // CALL-RESILIENCE (item H bug class, re-opened by the 2026-07-06 P0 fix)
    // — liveness floor for `isPhantomCallStale`'s no-heartbeat-data fallback:
    // `this.heartbeats` is always empty right after a restart, so without
    // this floor a real, healthy, long-running call reads as instantly stale
    // (its DB `startedAt` is old) the moment ANY user's phantom-cleanup sweep
    // touches it, before clients have had a chance to reconnect and re-beat.
    // Mirrors `CallCleanupService`'s own `bootedAt` floor. Injectable for tests.
    private readonly bootedAt: Date = new Date()
  ) {
    this.turnCredentialService = new TURNCredentialService();
    this.activeCallClaim = new ActiveCallClaim(prisma, ACTIVE_STATUSES);
    this.creditCallEngagement = callEngagementCrediter(prisma, (callId, error) =>
      logger.warn('Call engagement credit failed', { callId, error })
    );
  }

  /** #8959 — les points d'un appel terminé, crédités à l'écriture de son résumé terminal. */
  private readonly creditCallEngagement: (callId: string) => void;

  /** #9109 — un groupe réduit à un seul participant se termine après la grâce de reprise. */
  private readonly loneSurvivorGrace = new LoneSurvivorGrace({
    graceMs: CALL_REJOIN_GRACE_MS,
    readCall: (callId) => this.getCallSession(callId),
    endFor: async ({ callId, userId, participantId, lastLeaverUserId }) => {
      this.broadcastCallEndedIfTerminal(await this.leaveCall({ callId, userId, participantId, endReasonHint: CallEndReason.completed }), lastLeaverUserId);
      this.finalizeCallSummary(callId);
    },
    endAbandoned: async ({ callId, lastLeaverUserId }) => {
      const ended = await this.forceEndOrphanedCallSession(callId, CallEndReason.completed);
      if (ended === null) return;
      this.broadcastCallEndedIfTerminal({ id: callId, ...ended, endedAt: new Date() }, lastLeaverUserId);
      this.finalizeCallSummary(callId);
    },
    onError: (callId, error) => logger.warn('lone-survivor end failed', { callId, error })
  });

  /**
   * Register the callback notified with every callId force-ended by
   * `initiateCall`'s own GC sweeps (phantom stale participations + zombie
   * active call). Pattern mirrors CallCleanupService's
   * `setPostSummaryCallback`; wired in server.ts.
   */
  setReapedCallCallback(callback: (callId: string) => Promise<void> | void): void {
    this.reapedCallCallback = callback;
  }

  /** Fire-and-forget notification — a failing callback never affects initiate. */
  private notifyReapedCall(callId: string): void {
    const callback = this.reapedCallCallback;
    if (!callback) {
      return;
    }
    fireAndForget(() => callback(callId), 'reaped-call callback', callId);
  }

  /**
   * Bug — initiateCall's own GC sweeps (phantom stale participations, zombie
   * active call) force-end a CallSession through `notifyReapedCall` alone,
   * which only reaches `postCallSummaryForTerminatedCall` (chat bubble
   * fix-up). Unlike every OTHER terminal path (endCall, leaveCall, GC's
   * `forceEndCall`, REST end/leave via `broadcastCallEndedIfTerminal`), it
   * never reached `callEndedBroadcaster` — the other participant never
   * received `call:ended` and their WebRTC/CallKit UI hung indefinitely.
   * Because the sweep already wrote `status: ended`, `CallCleanupService`'s
   * own status-filtered GC queries never see the row again either, so no
   * later broadcast rescues it. Fire-and-forget, mirrors `notifyReapedCall`.
   */
  private notifyReapedCallEnded(
    callId: string,
    conversationId: string | undefined,
    duration: number
  ): void {
    this.notifyReapedCall(callId);
    this.invalidateSignalCache(callId);

    const broadcaster = this.callEndedBroadcaster;
    if (!broadcaster) {
      return;
    }

    const endedEvent: CallEndedEvent = {
      callId,
      duration,
      // No specific ender — mirrors CallCleanupService.forceEndCall's own
      // GC broadcast, which likewise has no acting user for this callId.
      endedBy: undefined as unknown as string,
      reason: CallEndReason.garbageCollected
    };

    fireAndForget(() => broadcaster(callId, conversationId, endedEvent), 'call-ended broadcaster (reaped call)', callId);
  }

  /**
   * P0 (bulles « Appel … en cours » orphelines) — finalise le message live
   * après une transition terminale déclenchée par un appelant qui ne poste PAS
   * le summary lui-même. Les handlers socket `call:end` / `call:leave` le
   * postent explicitement ; les routes REST end/leave n'appellent que
   * `endCall()`/`leaveCall()` et laissaient la bulle live orpheline pour
   * toujours (GC ne re-balaye pas un CallSession déjà terminal).
   *
   * Réutilise le câblage reaped déjà en place (→ postCallSummaryForTerminatedCall
   * → createCallSummaryMessage) : fire-and-forget, idempotent et auto-gardé —
   * createCallSummaryMessage est un no-op pour un appel non-terminal et n'édite
   * qu'une bulle encore live. Un appel redondant (chemin socket) ou un appel de
   * groupe encore en cours est donc sans effet.
   */
  finalizeCallSummary(callId: string): void {
    this.notifyReapedCall(callId);
  }

  /**
   * Register the broadcaster that emits `call:ended` to the full termination
   * audience (call room + conversation room + member user rooms). Wired in
   * server.ts to `CallEventsHandler.broadcastCallEndedForTerminatedCall`
   * (which owns `io`). Pattern mirrors `setReapedCallCallback`.
   */
  setCallEndedBroadcaster(
    callback: (callId: string, conversationId: string | undefined, endedEvent: CallEndedEvent) => Promise<void> | void
  ): void {
    this.callEndedBroadcaster = callback;
  }

  /** Register the callback bridging this service's GC sweeps to CallEventsHandler's signal-session cache eviction. */
  setSignalCacheInvalidationCallback(callback: (callId: string) => void): void {
    this.signalCacheInvalidator = callback;
  }

  /**
   * Bug (parité socket, sibling de broadcastCallEndedIfTerminal) — les routes
   * REST `DELETE /calls/:id` (end) et `.../participants/:pid` (leave)
   * appellent endCall()/leaveCall() (qui écrivent `CallParticipant.leftAt`)
   * mais n'invalidaient jamais le cache de session `call:signal` de
   * `CallEventsHandler` (TTL 2s). Contrairement aux handlers socket
   * `call:end`/`call:leave`/`call:force-leave`, qui appellent tous
   * `invalidateSignalSession` juste après un `leaveCall()`/`endCall()`
   * réussi — inconditionnellement, PAS seulement quand l'appel devient
   * terminal (un leave de groupe qui continue écrit quand même `leftAt` pour
   * le partant). Public pour que les routes REST puissent l'appeler
   * directement, symétrique à `broadcastCallEndedIfTerminal`.
   */
  invalidateSignalCache(callId: string): void {
    this.signalCacheInvalidator?.(callId);
  }

  /**
   * Bug (parité socket) — les routes REST `DELETE /calls/:id` (end) et
   * `.../participants/:pid` (leave) appellent endCall()/leaveCall() puis
   * renvoient, SANS jamais diffuser `call:ended`. Contrairement aux handlers
   * socket `call:end`/`call:leave` (broadcastCallEnded), le pair n'apprenait
   * la fin qu'au balayage GC (~120s) : son UI WebRTC/CallKit restait « en
   * appel » (classe d'incident 2026-07-03 que broadcastCallEnded corrige).
   *
   * Auto-gardé sur le statut terminal : no-op pour un leave de groupe qui
   * continue (endedAt null, statut actif). Fire-and-forget — un broadcaster
   * qui échoue ne casse jamais la réponse REST (parité finalizeCallSummary).
   *
   * #23568 — CETTE FONCTION EST LE POINT DE PARITÉ DU TRANSPORT NON-SOCKET, et
   * pas seulement une diffusion. Elle a EXACTEMENT quatre appelants, tous
   * non-socket : les deux routes REST (`DELETE /calls/:id` et
   * `.../participants/:pid`) et les deux chemins de grâce du dernier survivant.
   * Elle porte donc aussi la notification « appel manqué », que `handleMissedCall`
   * ne servait qu'aux gestionnaires Socket.IO — mesuré :
   * `grep -rln handleMissedCall services/gateway/src/routes` ne rendait rien, donc
   * une fin d'appel par REST écrivant `missed` ne prévenait PERSONNE.
   *
   * **Le défaut venait d'une ÉNUMÉRATION incomplète, et il se lit dans le code** :
   * la route REST de fin mirroite quatre comportements du handler socket, chacun
   * sous un commentaire « Parité socket call:end », et manquait le cinquième. La
   * liste avait été bâtie en énumérant ce que fait le handler. **Toute parité
   * socket ajoutée plus tard se pose ICI**, pas dans une route : une règle qu'il
   * faut retaper à chaque site est une règle qu'un site finira par ne pas avoir.
   */
  broadcastCallEndedIfTerminal(
    callSession: { id: string; conversationId?: string; status?: CallStatus | string; endedAt?: Date | null; duration?: number | null; endReason?: CallEndReason | string | null } | null | undefined,
    endedBy: string
  ): void {
    if (!callSession) {
      return;
    }

    const status = callSession.status as CallStatus | undefined;
    const isTerminal = callSession.endedAt != null || (status != null && TERMINAL_STATUSES.includes(status));
    if (!isTerminal) {
      return;
    }

    // #23568 — les DEUX canaux sont INDÉPENDANTS, et ce n'est pas cosmétique :
    // le retour anticipé sur un diffuseur absent rendrait la notification
    // tributaire d'un canal qui n'a rien à voir avec elle. C'est exactement la
    // forme du défaut qu'on corrige — une parité qui manque parce qu'elle vit
    // derrière la garde d'une autre.
    notifyMissedCallAfterEndDetached(
      { notify: this.missedCallNotifier, label: 'non-socket terminal end' },
      { callId: callSession.id, status: callSession.status },
    );

    const broadcaster = this.callEndedBroadcaster;
    if (!broadcaster) {
      return;
    }

    const endedEvent: CallEndedEvent = {
      callId: callSession.id,
      duration: callSession.duration || 0,
      endedBy,
      reason: (callSession.endReason || CallEndReason.completed) as CallEndReason
    };

    fireAndForget(() => broadcaster(callSession.id, callSession.conversationId, endedEvent), 'call-ended broadcaster', callSession.id);
  }

  /**
   * Enregistre le producteur de la notification « appel manqué » pour les
   * écrivains terminaux NON-SOCKET (#23568). Câblé dans `server.ts` à
   * `CallEventsHandler.createMissedCallNotifications`, exactement comme
   * `CallCleanupService.setMissedCallNotificationCallback` — et pour la même
   * raison qu'elle : on appelle `createMissedCallNotifications` et NON
   * `handleMissedCall`, l'écriture terminale `missed` ayant déjà eu lieu, donc
   * rejouer `markCallAsMissed` y serait redondant.
   */
  setMissedCallNotifier(callback: (callId: string) => Promise<void> | void): void {
    this.missedCallNotifier = callback;
  }

  /**
   * Register the broadcaster that emits CALL_EVENTS.PARTICIPANT_LEFT to the
   * call room. Wired in server.ts to CallEventsHandler.broadcastParticipantLeftForRest
   * (which owns `io`). Pattern mirrors setCallEndedBroadcaster.
   */
  setParticipantLeftBroadcaster(
    callback: (callId: string, event: CallParticipantLeftEvent) => Promise<void> | void
  ): void {
    this.participantLeftBroadcaster = callback;
  }

  /**
   * Bug (parité socket) — `DELETE /calls/:id/participants/:pid` calls
   * leaveCall() (self-leave OR moderator kick) but never broadcast
   * PARTICIPANT_LEFT, unlike the socket `call:leave` handler which always
   * does — terminal or not. A departing/kicked member of a still-live group
   * call therefore stayed in every other participant's video grid/roster and
   * kept its WebRTC peer connection open until the ~120s GC sweep.
   *
   * Unconditional (no terminal guard, unlike broadcastCallEndedIfTerminal):
   * the socket handler emits this for EVERY leave, since it drives per-peer
   * WebRTC teardown that must happen whether or not the call itself ends.
   * Fire-and-forget — a failing broadcaster never breaks the REST response
   * (parité broadcastCallEndedIfTerminal).
   *
   * @param participantRowId - The CallParticipant's own `id` (NOT the
   *   conversation Participant.id passed to leaveCall) — this is what
   *   CallManager's store keys removal on, client-side.
   * @param userId - The departing/removed participant's userId — required by
   *   VideoCallInterface's own listener to tear down the right WebRTC peer
   *   connection (event.userId, "for removing WebRTC connections").
   */
  broadcastParticipantLeft(
    callId: string,
    participantRowId: string,
    userId: string,
    mode: CallMode | string
  ): void {
    const broadcaster = this.participantLeftBroadcaster;
    if (!broadcaster) {
      return;
    }

    const event: CallParticipantLeftEvent = {
      callId,
      participantId: participantRowId,
      userId,
      mode: mode as CallMode
    };

    fireAndForget(() => broadcaster(callId, event), 'participant-left broadcaster', callId);
  }

  /**
   * Phase 1 fix P2 — Schedule a 60s timeout for a ringing call. If no answer
   * arrives in time, the callback is invoked (caller will transition the call
   * to `missed`). Replaces any previously scheduled timeout for this callId.
   *
   * NOTE: Phase 1 uses in-process setTimeout. Multi-instance gateway deployments
   * may race on the timeout; Phase 4 introduces optimistic-locked transitions
   * which are idempotent against this race.
   *
   * Reference: docs/superpowers/specs/2026-05-10-calls-sota-redesign-design.md §2.5
   */
  scheduleRingingTimeout(
    callId: string,
    onTimeout: () => void,
    delayMs: number = this.RINGING_TIMEOUT_MS
  ): void {
    this.clearRingingTimeout(callId);
    const handle = guardedTimeout({ name: 'call-ringing-timeout', afterMs: delayMs, logger, run: () => {
      this.ringingTimeouts.delete(callId);
      onTimeout();
    } });
    handle.unref?.();
    this.ringingTimeouts.set(callId, handle);
  }

  /**
   * CALL-RESILIENCE (item H) — re-arm a ringing timer lost to a process
   * restart. Fires at `startedAt + RINGING_TIMEOUT_MS`, as if the in-process
   * timer had never been wiped; when that budget is already exhausted the
   * short floor still gives just-rebooted clients a beat to answer or cancel
   * before the call resolves to missed.
   */
  rescheduleRingingTimeout(callId: string, startedAt: Date, onTimeout: () => void): void {
    const elapsedMs = Date.now() - startedAt.getTime();
    const remainingMs = Math.max(
      this.RINGING_REHYDRATE_FLOOR_MS,
      this.RINGING_TIMEOUT_MS - elapsedMs
    );
    this.scheduleRingingTimeout(callId, onTimeout, remainingMs);
  }

  clearRingingTimeout(callId: string): void {
    const handle = this.ringingTimeouts.get(callId);
    if (handle) {
      clearTimeout(handle);
      this.ringingTimeouts.delete(callId);
    }
  }

  /**
   * Generate ICE servers with per-user TURN credentials
   */
  generateIceServers(userId: string): RTCIceServer[] {
    return this.turnCredentialService.generateCredentials(userId);
  }

  getIceServerTtl(): number {
    return this.turnCredentialService.getStatus().credentialTTL;
  }

  /**
   * Record a heartbeat from a participant. Updates in-memory immediately and
   * schedules a debounced write to MongoDB (30s) so liveness data survives restarts.
   */
  recordHeartbeat(callId: string, participantId: string): void {
    if (!this.heartbeats.has(callId)) {
      this.heartbeats.set(callId, new Map());
    }
    this.heartbeats.get(callId)!.set(participantId, Date.now());

    const key = `${callId}:${participantId}`;
    if (!this.heartbeatDbWriteTimers.has(key)) {
      const timer = guardedTimeout({ name: 'call-heartbeat-db-write', afterMs: this.HEARTBEAT_DB_DEBOUNCE_MS, logger, run: () => {
        this.heartbeatDbWriteTimers.delete(key);
        // Détachée DANS un `setTimeout` : il n'y a aucun `try/catch` englobant à
        // invoquer, et le rappel se déclenche longtemps après le heartbeat qui
        // l'a armé. Un rejet n'aurait donc nulle part où être vu, et son seul
        // effet observable serait l'arrêt du process (leçon 230).
        void this.persistHeartbeatToDb(callId, participantId)
          .catch(err => logger.warn('Failed to persist heartbeat to DB', { callId, participantId, err }));
      } });
      timer.unref?.();
      this.heartbeatDbWriteTimers.set(key, timer);
    }
  }

  /**
   * Clear every in-flight ringing/heartbeat-debounce timer. Called on
   * gateway shutdown so no stray timer fires (and touches the DB) after the
   * process has begun tearing down — mirrors CallEventsHandler's own
   * prepareForShutdown()/destroy() timer discipline for its disconnect-grace
   * and buffer-cleanup timers.
   */
  destroy(): void {
    this.loneSurvivorGrace.destroy();
    for (const handle of this.ringingTimeouts.values()) {
      clearTimeout(handle);
    }
    this.ringingTimeouts.clear();
    for (const timer of this.heartbeatDbWriteTimers.values()) {
      clearTimeout(timer);
    }
    this.heartbeatDbWriteTimers.clear();
  }

  private async persistHeartbeatToDb(callId: string, participantId: string): Promise<void> {
    try {
      await this.prisma.callParticipant.updateMany({
        where: { callSessionId: callId, participantId, OR: [{ leftAt: null }, { leftAt: { isSet: false } }] },
        data: { lastHeartbeatAt: new Date() }
      });
    } catch (err) {
      logger.warn('Failed to persist heartbeat to DB', { callId, participantId, err });
    }
  }

  /**
   * Returns true when at least one heartbeat has been recorded in-memory for
   * this call. Used by CallCleanupService to distinguish "no data yet" (post-restart)
   * from "data exists but no stale entries".
   */
  hasHeartbeatData(callId: string): boolean {
    return (this.heartbeats.get(callId)?.size ?? 0) > 0;
  }

  /**
   * Clear heartbeat tracking for a call and cancel any pending DB write timers.
   */
  clearHeartbeats(callId: string): void {
    this.heartbeats.delete(callId);
    this.backgroundedParticipants.delete(callId);
    for (const [key, timer] of this.heartbeatDbWriteTimers) {
      if (key.startsWith(`${callId}:`)) {
        clearTimeout(timer);
        this.heartbeatDbWriteTimers.delete(key);
      }
    }
  }

  /**
   * Force-terminates a CallSession that a normal endCall/leaveCall path could
   * not cleanly resolve — e.g. the ending participant no longer resolves, or
   * the authoritative write itself failed — after the caller has already told
   * the call room the call ended (CallEventsHandler's disconnect force-cleanup
   * fallback and call:end optimistic-broadcast recovery paths). Mirrors
   * CallCleanupService.forceEndCall's terminal-write protocol: scoped to
   * ACTIVE_STATUSES (a no-op, returning null, if another path already resolved
   * the call) and bumps `version` so a version-guarded writer that read the
   * row moments earlier can't silently clobber this terminal state.
   */
  async forceEndOrphanedCallSession(
    callId: string,
    endReason: CallEndReason
  ): Promise<{ duration: number; conversationId: string; status: CallStatus; endReason: CallEndReason } | null> {
    const session = await this.prisma.callSession.findUnique({
      where: { id: callId },
      select: { startedAt: true, conversationId: true, answeredAt: true }
    });
    if (!session) return null;

    const now = new Date();

    // Audit Vague 25 — mirror endCall()'s wasPreAnswered handling (see its
    // doc comment): a call force-ended before it was ever answered (e.g. the
    // caller's own participant row can't be resolved, or endCall() itself
    // threw, while the callee never picked up) must resolve to `missed`, not
    // `ended` — otherwise the callee gets no missed-call notification and
    // call history shows a phantom "completed" 0-duration call. `answeredAt`
    // is the authoritative "was ever answered" signal, stamped once on the
    // SDP answer. An explicit non-default reason (e.g. connectionLost) is
    // preserved; only the generic default `completed` is normalized to
    // `missed`, same rule as endCall().
    const wasPreAnswered = !session.answeredAt;
    // #23570 — LE TROISIÈME ÉCRIVAIN TERMINAL TIENT LA PAIRE, LUI AUSSI. #23559
    // a posé « un manque est une PAIRE » sur `endCall` et `leaveCall` et laissé
    // ce site de côté : il gardait `wasPreAnswered && endReason === completed`,
    // donc pré-réponse avec une raison ANNONCÉE il gravait `missed` /
    // `connectionLost` — la paire SCINDÉE, dont les deux moitiés partent chacune
    // de son côté : `handleMissedCall` lit le STATUT et notifie « appel
    // manqué », `sendCallCancellationPushes` lit la RAISON et n'éteint PAS la
    // sonnerie fantôme. L'appelé recevait donc sa notification pendant que son
    // téléphone continuait de sonner. Ce n'était pas hypothétique :
    // `CallEventsHandler` appelle ce site avec `connectionLost` CODÉ EN DUR sur
    // le chemin de récupération d'erreur de déconnexion.
    //
    // Pas de preuve de décroché à interroger ici : ce site force la fin d'une
    // session ORPHELINE, donc il n'a aucun émetteur dont la ligne prouverait
    // quoi que ce soit. Seule la règle de la paire s'applique.
    const forcedOutcome = preAnswerEndOutcome({
      wasPreAnswered,
      effectiveReason: endReason,
      pickup: { reporterHoldsLiveRow: false, reporterIsInitiator: false, isDirectCall: false }
    });
    const targetStatus = !forcedOutcome.isMissed
      ? CallStatus.ended
      : endReason === CallEndReason.rejected
        ? CallStatus.rejected
        : CallStatus.missed;
    const targetEndReason = forcedOutcome.endReason;
    // Audit Vague 27 — anchor duration on answeredAt (talk time), exactly
    // like endCall()'s `call.answeredAt ? … : 0`. This was the one terminal
    // writer still anchoring on startedAt unconditionally (ring+talk time),
    // producing a duration inconsistent with the same real-world call ending
    // via a different path (e.g. the explicit "End Call" button).
    const duration = wasPreAnswered
      ? 0
      : Math.max(0, Math.floor((now.getTime() - session.answeredAt!.getTime()) / 1000));

    const ended = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.callSession.updateMany({
        where: { id: callId, status: { in: ACTIVE_STATUSES } },
        data: {
          status: targetStatus,
          endedAt: now,
          duration,
          endReason: targetEndReason,
          version: { increment: 1 }
        }
      });
      if (updated.count === 0) return false;

      await tx.callParticipant.updateMany({
        where: { callSessionId: callId, OR: [{ leftAt: null }, { leftAt: { isSet: false } }] },
        data: { leftAt: now }
      });
      return true;
    }).catch((error) => {
      // Same protocol as joinCall/endCall/leaveCall (isTransientWriteConflict's
      // doc comment): a P2034 here means another terminal writer (call:end,
      // call:leave, the ringing-timeout GC) touched this same CallSession
      // document concurrently and won — functionally identical to this
      // transaction's own `updated.count === 0` no-op above, not a real
      // failure. Without this, it was misreported to the caller's catch as
      // "force cleanup also failed" and could leave the call non-terminal
      // until the 60s GC tier reaps it.
      if (this.isTransientWriteConflict(error)) return false;
      throw error;
    });

    if (!ended) return null;

    this.clearHeartbeats(callId);
    this.clearRingingTimeout(callId);
    await this.releaseActiveCallClaim(session.conversationId, callId);

    return { duration, conversationId: session.conversationId, status: targetStatus, endReason: targetEndReason };
  }

  /**
   * Mark a participant as backgrounded, granting them an extended heartbeat
   * grace period (BACKGROUND_HEARTBEAT_TIMEOUT_MS) so CallKit audio calls
   * survive iOS socket suspension (~45s after backgrounding).
   */
  recordParticipantBackgrounded(callId: string, participantId: string): void {
    if (!this.backgroundedParticipants.has(callId)) {
      this.backgroundedParticipants.set(callId, new Set());
    }
    this.backgroundedParticipants.get(callId)!.add(participantId);
  }

  /**
   * Remove a participant from the backgrounded set. Called on call:foregrounded
   * or when the participant leaves the call.
   */
  clearParticipantBackgrounded(callId: string, participantId: string): void {
    this.backgroundedParticipants.get(callId)?.delete(participantId);
  }

  /**
   * Get all participants with stale heartbeats (> maxAge ms ago).
   * Backgrounded participants use the extended BACKGROUND_HEARTBEAT_TIMEOUT_MS
   * grace period instead of maxAgeMs to survive iOS socket suspension.
   */
  getStaleHeartbeats(callId: string, maxAgeMs: number): string[] {
    const callHeartbeats = this.heartbeats.get(callId);
    if (!callHeartbeats) return [];

    const now = Date.now();
    const backgrounded = this.backgroundedParticipants.get(callId);
    const stale: string[] = [];
    for (const [participantId, lastBeat] of callHeartbeats) {
      const effectiveMaxAge = backgrounded?.has(participantId)
        ? this.BACKGROUND_HEARTBEAT_TIMEOUT_MS
        : maxAgeMs;
      if (now - lastBeat > effectiveMaxAge) {
        stale.push(participantId);
      }
    }
    return stale;
  }

  /**
   * Number of participants with at least one recorded in-memory heartbeat for
   * this call. Paired with `getStaleHeartbeats` to tell "everyone stale" (the
   * call is truly dead) from "someone is still fresh" (the call is alive) —
   * mirrors `CallCleanupService.hasFreshLiveness`'s `stale.length <
   * participants.length` check without needing a DB round-trip for the
   * participant list.
   */
  getHeartbeatParticipantCount(callId: string): number {
    return this.heartbeats.get(callId)?.size ?? 0;
  }

  /**
   * P0 fix (2026-07-06) — is an initiator-phantom candidate actually stale,
   * or is it a genuinely live call (e.g. a second device/tab) the initiator
   * happens to still be a live participant of? Without this gate,
   * `initiateCall`'s phantom-cleanup force-ends ANY non-terminal call the
   * initiator is still attached to — including a real, in-progress call in a
   * completely unrelated conversation — the instant the same user starts a
   * new call elsewhere. `CallService` holds no Socket.IO reference, so that
   * force-end never broadcasts `call:ended`: the other party's client is left
   * "connected" indefinitely, silently, until its own next action discovers
   * the row is already terminal.
   *
   * Mirrors `CallCleanupService`'s tiered staleness semantics: a
   * ringing/initiated call gets the same budget as its own scheduled ringing
   * timeout, a connecting call gets the GC's connecting budget anchored on
   * `answeredAt`, and an active/reconnecting call is stale only when there is
   * no evidence — in memory or otherwise — that anyone is still beating.
   *
   * The no-heartbeat-data fallback additionally floors its anchor at
   * `this.bootedAt` (CALL-RESILIENCE item H) — see constructor comment.
   */
  private isPhantomCallStale(
    session: { id: string; status?: CallStatus; startedAt: Date | null; answeredAt?: Date | null },
    now: Date
  ): boolean {
    // A call record missing its own start time is anomalous — safe to treat
    // as ancient (stale) rather than risk sparing a corrupt row forever.
    const startedAtMs = session.startedAt ? session.startedAt.getTime() : 0;

    if (session.status === CallStatus.initiated || session.status === CallStatus.ringing) {
      return now.getTime() - startedAtMs > this.RINGING_TIMEOUT_MS;
    }
    if (session.status === CallStatus.connecting) {
      const anchorMs = session.answeredAt ? session.answeredAt.getTime() : startedAtMs;
      return now.getTime() - anchorMs > this.PHANTOM_CONNECTING_GRACE_MS;
    }
    // active / reconnecting (ACTIVE_STATUSES guarantees a real status here in
    // production; the fallback below only matters for incomplete test doubles).
    if (this.hasHeartbeatData(session.id)) {
      const staleCount = this.getStaleHeartbeats(session.id, this.PHANTOM_HEARTBEAT_GRACE_MS).length;
      return staleCount >= this.getHeartbeatParticipantCount(session.id);
    }
    // Floored at `bootedAt` (CALL-RESILIENCE item H) — right after a restart
    // `this.heartbeats` is empty for every call regardless of true age, so an
    // anchor on `startedAt` alone would misclassify a real, long-running call
    // as stale the instant any sweep touches it, before clients re-beat.
    const anchorMs = Math.max(startedAtMs, this.bootedAt.getTime());
    return now.getTime() - anchorMs > this.PHANTOM_HEARTBEAT_GRACE_MS;
  }

  /**
   * Release the conversation's active-call claim taken by `initiateCall`'s
   * atomic claim step, so a future `initiateCall` on this conversation is no
   * longer blocked. Scoped to `activeCallId: callId` (compare-and-clear) so a
   * call that never held the claim — or one that already lost it to a newer
   * call — can never clobber someone else's live claim. Best-effort: a
   * failure here is logged, not thrown, since the call's own status write is
   * always the source of truth and the claim self-heals the next time a call
   * is attempted for this conversation and finds this one already terminal.
   * Public: the ringing-timeout handler (CallEventsHandler) owns the atomic
   * missed-transition and must release the claim itself — delegating to
   * markCallAsMissed hit the non-ringing guard and leaked the claim (prod
   * incident 2026-07-02, conversation blocked CALL_ALREADY_ACTIVE ~5 min).
   */
  async releaseActiveCallClaim(conversationId: string, callId: string): Promise<void> {
    await this.activeCallClaim.release(conversationId, callId);
  }

  /** La liste de conversations apprend chaque changement d'appel en cours (#7545) — branché dans server.ts. */
  setActiveCallChangedListener(listener: ActiveCallChangedListener): void {
    this.activeCallClaim.setListener(listener);
  }

  /**
   * Update call status with validation (state machine transition)
   */
  async updateCallStatus(callId: string, newStatus: CallStatus, endReason?: CallEndReason): Promise<CallSessionWithParticipants> {
    const call = await this.prisma.callSession.findUnique({
      where: { id: callId }
    });

    if (!call) {
      throw new Error(`${CALL_ERROR_CODES.CALL_NOT_FOUND}: Call session not found`);
    }

    if (TERMINAL_STATUSES.includes(call.status)) {
      logger.warn('Call already in terminal state', { callId, currentStatus: call.status, requestedStatus: newStatus });
      return this.getCallSession(callId);
    }

    // FSM guard (2026-07-03, prod call 6a47689d) — `reconnecting` only makes
    // sense for a call that was actually answered (media once established).
    // A stale client whose ring-time watchdog fires during the ring (the
    // pre-f86a907c4 iOS .offering bug) must not drag the session out of
    // `ringing`: it hid `ringing` from the boot-rehydration path and made
    // endCall/leaveCall classify the never-answered call as completed.
    // Server-side mirror of CallReliabilityPolicy.reconnectingAllowed.
    if (newStatus === CallStatus.reconnecting && !call.answeredAt) {
      logger.warn('⚠️ Ignoring reconnecting transition on a never-answered call', {
        callId, currentStatus: call.status
      });
      return this.getCallSession(callId);
    }

    const updateData: Prisma.CallSessionUpdateInput = { status: newStatus };

    if (TERMINAL_STATUSES.includes(newStatus)) {
      const now = new Date();
      updateData.endedAt = now;
      // Audit Vague 105 — anchor duration on `answeredAt` (talk time), not
      // `startedAt` (ring+talk time), mirroring the other 7 terminal writers
      // in this file (endCall/leaveCall/forceEndOrphanedCallSession/the
      // idempotent leaveCall branch/the phantom-cleanup and zombie sweeps in
      // CallCleanupService/markCallAsMissed — Vague 25/27/30). This writer is
      // currently unreachable with a terminal `newStatus` (grep confirms no
      // caller passes one today), but the next caller/refactor that does
      // would otherwise resurrect the "Manqué · N:NN" phantom duration bug
      // those Vagues fixed everywhere else.
      updateData.duration = call.answeredAt
        ? Math.floor((now.getTime() - call.answeredAt.getTime()) / 1000)
        : 0;
      if (endReason) {
        updateData.endReason = endReason;
      }
    }

    if (newStatus === CallStatus.active && !call.answeredAt) {
      updateData.answeredAt = new Date();
    }

    // Version-guarded write: the plain `update` this replaced could blind-write
    // over a concurrent terminal transition (e.g. endCall()/leaveCall() resolving
    // the call to `missed`/`ended` between our `findUnique` above and this write),
    // resurrecting an already-ended call back to a non-terminal status. Scoping
    // to the version we read makes a losing writer's update a no-op instead —
    // same optimistic-lock pattern as joinCallAttempt().
    const lock = await this.prisma.callSession.updateMany({
      where: { id: callId, version: call.version },
      data: { ...updateData, version: { increment: 1 } }
    });

    if (lock.count === 0) {
      logger.warn('⚠️ Call status update lost race to a concurrent write — no-op', {
        callId, requestedStatus: newStatus
      });
      return this.getCallSession(callId);
    }

    if (TERMINAL_STATUSES.includes(newStatus)) {
      await this.releaseActiveCallClaim(call.conversationId, callId);
    }

    // #24185 — le décroché change le compte de la pastille « appel en cours » de la liste.
    if (newStatus === CallStatus.active && !call.answeredAt) { noteAnsweredCall(this.prisma, { callId }); this.activeCallClaim.notifyChanged(call.conversationId, callId); }

    logger.info('Call status updated', { callId, from: call.status, to: newStatus, endReason });

    return this.getCallSession(callId);
  }

  /**
   * Initiate a new video call
   * - Validates conversation exists and type is DIRECT or GROUP
   * - Creates CallSession with mode='p2p' and status='initiated'
   * - Creates CallParticipant for initiator
   * - Returns CallSession with participants
   */
  async initiateCall(data: InitiateCallData): Promise<CallSessionWithParticipants> {
    const { conversationId, initiatorId, participantId, type, settings } = data;

    logger.info('📞 Initiating call', { conversationId, initiatorId, type });

    // Validate conversation exists.
    //
    // Les deux colonnes terminales font PARTIE du contrat de ce `select`, pas de
    // son confort : `isConversationClosed` accepte une ligne partielle, si bien
    // qu'en retirer une compile et laisse rentrer toute une population. Les fils
    // fermés par l'ancien `leave.ts` (avant le cycle 67) portent `isActive:
    // false` et AUCUN `closedAt` ; ceux fermés depuis portent les deux. Une
    // seule colonne lue = la moitié des fils morts redevient appelable.
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { id: true, type: true, identifier: true, isActive: true, closedAt: true }
    });

    if (!conversation) {
      logger.error('❌ Conversation not found', { conversationId });
      throw new Error(`${CALL_ERROR_CODES.CONVERSATION_NOT_FOUND}: Conversation not found`);
    }

    // « Conversation closed for all — no one can write, messages stay readable »
    // (`schema.prisma`). Un appel ÉCRIT : `postLiveCallMessage` pose une ligne
    // `Message` dans le fil dès la sonnerie, le résumé terminal une seconde, et
    // l'éventail réveille tous les membres (socket + push VoIP `bypassDnd`).
    // La phrase du schéma ne connaissait que le texte, l'édition et la réaction ;
    // elle vaut ici pour la même raison, et sur le point de passage UNIQUE des
    // deux transports d'ouverture (`call:initiate`, `POST /calls`).
    //
    // AVANT la garde de type : un fil terminé l'est quel que soit son type, et
    // répondre « les appels ne sont pas supportés ici » à une conversation
    // `direct` close décrirait la mauvaise cause.
    //
    // OUVERTURE seulement. Un appel déjà en cours quand la clôture tombe va à
    // son terme : ses messages sont déjà écrits, et raccrocher au nez de gens
    // qui se parlent serait une régression, pas une garde.
    if (isConversationClosed(conversation)) {
      logger.warn('❌ Conversation is closed — call refused', { conversationId, initiatorId });
      throw new Error(`${CALL_ERROR_CODES.CONVERSATION_CLOSED}: Conversation is closed`);
    }

    // Loi `canStartCall` (#10207) : un type que personne ne peut appeler.
    assertCallableConversationType(conversation.type);

    // Check if user is participant of conversation. `participantId` MUST be
    // checked explicitly before hitting Prisma: passing `id: undefined` in a
    // `where` clause makes Prisma treat the field as omitted rather than
    // "match nothing", so the query silently degrades to "does this
    // conversation have ANY active participant" — true for virtually every
    // real conversation. Without this guard a caller whose participantId
    // failed to resolve (e.g. genuinely not a member) would sail through the
    // membership check for a conversation they have no access to.
    if (!participantId) {
      logger.error('❌ Missing participantId — cannot verify conversation membership', {
        conversationId,
        initiatorId
      });
      throw new Error(`${CALL_ERROR_CODES.NOT_A_PARTICIPANT}: You are not a participant in this conversation`);
    }

    const membership = await this.prisma.participant.findFirst({
      where: {
        conversationId,
        id: participantId,
        isActive: true
      }
    });

    if (!membership) {
      logger.error('❌ User is not a participant in conversation', {
        conversationId,
        initiatorId
      });
      throw new Error(`${CALL_ERROR_CODES.NOT_A_PARTICIPANT}: You are not a participant in this conversation`);
    }

    await assertViewerMayStartCall(this.prisma, { conversationType: conversation.type, membership });

    if (conversation.type === 'direct') {
      await assertDirectCalleeReachable(this.prisma, { conversationId, callerUserId: initiatorId });
    }

    // PHANTOM CLEANUP (2026-06-05) — every initiate force-ends ANY non-ended call
    // the INITIATOR is still a live participant of (across ALL conversations).
    // The iOS long-poll transport churns (transport close/error) and frequently
    // leaves the initiator as a leftAt:null participant in a stale call whose
    // leave/end never processed; that stale call then makes the next initiate
    // throw CALL_ALREADY_ACTIVE and surfaces as a stuck "phantom" call on the
    // device. Clearing the initiator's phantoms here guarantees a fresh start on
    // every call. We end the WHOLE stale session (all remaining participants
    // marked left + status ended) so it can never block the conversation either.
    const initiatorParticipantIds = await accountParticipantIds(this.prisma, initiatorId);
    const initiatorStaleParticipations = initiatorParticipantIds.length === 0 ? [] : await this.prisma.callParticipant.findMany({
      where: {
        ...LIVE_CALL_PARTICIPATION,
        participantId: { in: initiatorParticipantIds },
        callSession: {
          status: { in: ACTIVE_STATUSES },
          // P0 fix (2026-07-06) — never let this cross-conversation sweep
          // touch a call in the SAME conversation the caller is initiating
          // into: the zombie-active-call check a few lines below is already
          // scoped to `conversationId` and correctly handles a duplicate
          // initiate there (CALL_ALREADY_ACTIVE vs. genuinely zombie) without
          // this broader sweep's coarser, cross-conversation staleness gate.
          conversationId: { not: conversationId }
        }
      },
      include: {
        callSession: {
          select: { id: true, startedAt: true, conversationId: true, status: true, answeredAt: true }
        }
      }
    });

    if (initiatorStaleParticipations.length > 0) {
      const now = new Date();
      const staleCalls = Array.from(
        new Map(
          initiatorStaleParticipations.map(p => [p.callSessionId, p.callSession])
        ).entries()
      );
      logger.warn('🔬 [CALL-DIAG] phantom-cleanup on initiate — force-ending initiator stale calls', {
        initiatorId,
        conversationId,
        staleCallIds: staleCalls.map(([id]) => id)
      });
      for (const [staleCallId, staleSession] of staleCalls) {
        if (staleSession && !this.isPhantomCallStale(staleSession, now)) {
          logger.info('🔬 [CALL-DIAG] phantom-cleanup skipped — candidate still has fresh liveness', {
            initiatorId,
            conversationId,
            staleCallId,
            staleConversationId: staleSession.conversationId
          });
          continue;
        }
        // Audit — anchor duration on `answeredAt` (talk time), mirroring
        // endCall()/forceEndCall()'s `answeredAt ? … : 0` (Vague 25/27/30's
        // sibling fixes in CallCleanupService). This phantom-cleanup terminal
        // writer was still anchoring on `startedAt` unconditionally, so a
        // call that rang for minutes and was NEVER answered (status still
        // `initiated`/`ringing`/`connecting`) got a `duration` equal to its
        // ring time instead of 0 — the same "Manqué · N:NN" call-history leak
        // already fixed for the GC tiers, reproduced here via a different
        // caller (CallService.initiateCall's own phantom sweep).
        const answeredAt = staleSession?.answeredAt ? new Date(staleSession.answeredAt) : null;
        const staleDuration = answeredAt
          ? Math.max(0, Math.floor((now.getTime() - answeredAt.getTime()) / 1000))
          : 0;
        try {
          await this.prisma.$transaction(async (tx) => {
            await tx.callParticipant.updateMany({
              where: { callSessionId: staleCallId, OR: [{ leftAt: null }, { leftAt: { isSet: false } }] },
              data: { leftAt: now }
            });
            await tx.callSession.updateMany({
              where: { id: staleCallId, status: { in: ACTIVE_STATUSES } },
              data: {
                status: CallStatus.ended,
                endedAt: now,
                duration: staleDuration,
                endReason: CallEndReason.garbageCollected,
                // Terminal write protocol: every terminal writer MUST bump `version`
                // (see endCall/markCallAsMissed) — otherwise a version-guarded writer
                // that read this row a moment earlier still matches its stale `version`
                // and clobbers this terminal state right after.
                version: { increment: 1 }
              }
            });
          });
          this.clearHeartbeats(staleCallId);
          this.clearRingingTimeout(staleCallId);
          await this.releaseActiveCallClaim(staleSession?.conversationId ?? conversationId, staleCallId);
          this.notifyReapedCallEnded(staleCallId, staleSession?.conversationId ?? conversationId, staleDuration);
        } catch (cleanupErr) {
          logger.error('phantom-cleanup failed for stale call', { staleCallId, error: cleanupErr });
        }
      }
    }

    // IMPROVEMENT: Clean up any zombie calls before initiating new call
    // This prevents orphan calls from blocking new calls
    const activeCall = await this.prisma.callSession.findFirst({
      where: {
        conversationId,
        status: { in: ACTIVE_STATUSES }
      },
      include: {
        participants: true
      }
    });

    if (activeCall) {
      // Check if all participants have left (zombie call)
      const activeParticipants = activeCall.participants.filter(p => !p.leftAt);

      if (activeParticipants.length === 0) {
        // Zombie call - force cleanup before starting new call
        logger.warn('⚠️ Found zombie call, cleaning up before new call', {
          conversationId,
          zombieCallId: activeCall.id,
          callStatus: activeCall.status
        });

        const now = new Date();
        // Audit — same anchor fix as the phantom-cleanup sweep above: a
        // zombie call that was never answered (all participants left before
        // anyone joined) must persist `duration: 0`, not its ring time.
        const duration = activeCall.answeredAt
          ? Math.max(0, Math.floor((now.getTime() - activeCall.answeredAt.getTime()) / 1000))
          : 0;

        // Scoped to status still in ACTIVE_STATUSES (mirrors the
        // initiatorStaleParticipations cleanup above): if the last
        // participant reconnected/rejoined between the `activeParticipants`
        // read above and this write, this becomes a no-op instead of
        // force-ending a call that just resumed.
        await this.prisma.callSession.updateMany({
          where: { id: activeCall.id, status: { in: ACTIVE_STATUSES } },
          data: {
            status: CallStatus.ended,
            endedAt: now,
            duration,
            endReason: CallEndReason.garbageCollected,
            // Terminal write protocol: every terminal writer MUST bump `version`
            // (see endCall/markCallAsMissed) — otherwise a version-guarded writer
            // that read this row a moment earlier still matches its stale `version`
            // and clobbers this terminal state right after.
            version: { increment: 1 }
          }
        });

        this.clearHeartbeats(activeCall.id);
        this.clearRingingTimeout(activeCall.id);
        await this.releaseActiveCallClaim(conversationId, activeCall.id);
        this.notifyReapedCallEnded(activeCall.id, conversationId, duration);

        logger.info('Zombie call cleaned up', { zombieCallId: activeCall.id });
      } else {
        // Real active call with participants
        logger.error('❌ Call already active', { conversationId, callId: activeCall.id });
        throw new Error(`${CALL_ERROR_CODES.CALL_ALREADY_ACTIVE}: A call is already active in this conversation`);
      }
    }

    // Create call session with participant in a transaction
    const callSession = await this.prisma.$transaction(async (tx) => {
      // Create call session
      const session = await tx.callSession.create({
        data: {
          conversationId,
          initiatorId,
          mode: CallMode.p2p, // Phase 1A: P2P only
          status: CallStatus.initiated,
          isVideo: type === 'video',
          metadata: {
            type, // 'video' or 'audio'
            ...settings
          }
        }
      });

      // Create participant for initiator
      // Audit C5 (2026-07-02): `leftAt` must be written explicitly as `null`
      // — MongoDB has no NULL-vs-missing-field distinction at the storage
      // layer, but Prisma's query engine treats them differently: a field
      // omitted from `data` at create time is never written to the document,
      // so a later `findFirst({ where: { leftAt: null } })` (used throughout
      // this service, e.g. updateParticipantMedia) never matches it. That
      // caused 100% of media-toggle DB writes to silently no-op in prod.
      await tx.callParticipant.create({
        data: {
          callSessionId: session.id,
          participantId,
          role: ParticipantRole.initiator,
          leftAt: null,
          answeredAt: null,
          isAudioEnabled: settings?.audioEnabled ?? true,
          isVideoEnabled: type === 'video' ? (settings?.videoEnabled ?? true) : false
        }
      });

      return session;
    });

    // TOCTOU close (audit 2026-07-02): the zombie/active-call check above is a
    // plain read that ran BEFORE this session was created — two near-
    // simultaneous `initiateCall` calls for the same conversation (mutual
    // calling, or a client double-tap racing its own UI's disable-button)
    // can both pass that read and each create a `CallSession`. MongoDB
    // guarantees single-document writes are atomic even without a
    // transaction, so this conditional `updateMany` against `Conversation`
    // deterministically lets exactly one of two concurrent callers win the
    // claim; the loser observes `count === 0` and unwinds its own orphaned
    // session instead of leaving two live sessions for one conversation.
    // Prisma-on-MongoDB null semantics: `activeCallId: null` matches ONLY
    // documents where the field is explicitly null — NOT documents missing
    // the field entirely (every conversation created before this claim was
    // introduced, plus any new conversation Prisma creates while omitting
    // unset optionals). Without the `isSet: false` arm the claim can NEVER
    // succeed on those documents and every initiateCall fails
    // CALL_ALREADY_ACTIVE (prod incident 2026-07-02: 211/211 conversations
    // lacked the field; hot-fixed by backfilling `activeCallId: null`).
    if (!(await this.activeCallClaim.claim(conversationId, callSession.id))) {
      logger.error('❌ Call already active (lost race to claim conversation)', {
        conversationId,
        orphanedCallId: callSession.id
      });
      await this.prisma.$transaction(async (tx) => {
        await tx.callParticipant.deleteMany({ where: { callSessionId: callSession.id } });
        await tx.callSession.delete({ where: { id: callSession.id } });
      });
      throw new Error(`${CALL_ERROR_CODES.CALL_ALREADY_ACTIVE}: A call is already active in this conversation`);
    }

    logger.info('✅ Call initiated successfully', {
      callId: callSession.id,
      conversationId,
      initiatorId
    });

    // Fetch and return complete call session with participants
    return this.getCallSession(callSession.id);
  }

  /**
   * Join an existing call
   * - Validates call exists and status is 'initiated' or 'active'
   * - Validates user is participant of conversation
   * - Creates CallParticipant for joiner
   * - Updates call status to 'active' if was 'initiated'
   * - CVE-005: Returns dynamic TURN credentials via TURNCredentialService
   * - Returns updated CallSession with ICE servers
   */
  async joinCall(data: JoinCallData): Promise<JoinCallResult> {
    return this.joinsInFlight.runExclusive(`${data.callId}:${data.userId}`, () => this.joinCallAttempt(data, 0));
  }

  /**
   * #11468 — les joins d'un MÊME utilisateur sur un MÊME appel passent un par
   * un : un appelé à plusieurs appareils en envoie une rafale à la sonnerie, et
   * chacun ouvrait sa transaction sur la même ligne `CallSession` (conflit
   * d'écriture MongoDB, puis CALL_STATE_CONFLICT). Le suivant lit la ligne du
   * précédent et rejoint sans écrire. Les autres utilisateurs ne s'attendent pas.
   */
  private readonly joinsInFlight = new KeyedMutex();

  /**
   * MongoDB can detect two transactions racing on the same CallSession
   * document BEFORE either side's app-level `version` guard returns
   * `count: 0` — Prisma surfaces that as P2034 ("write conflict or
   * deadlock, please retry") instead of letting our own conditional
   * `updateMany` resolve the race. Every version-guarded terminal write
   * (join/end/leave) must treat P2034 the same as its own local
   * version-conflict signal — fall back to the fresh-state path instead of
   * throwing a raw Prisma error at the client (prod 2026-07-04, callId
   * observed on `call:join`: two `call:join` 3-11ms apart).
   */
  private isTransientWriteConflict(error: unknown): boolean {
    return (error as { code?: string } | null)?.code === 'P2034';
  }

  /**
   * Un DUO (conversation directe, personne d'invité) se termine au premier départ ; un appel direct devenu
   * groupe par invitation suit la règle du groupe (#19238). Une conversation absente n'est pas un duo —
   * on ne termine jamais un appel que d'autres occupent peut-être encore.
   */
  private async isDuoSession(call: { readonly conversationId: string; readonly invitedUserIds?: readonly string[] | null }): Promise<boolean> {
    const conversation = await this.prisma.conversation.findUnique({ where: { id: call.conversationId }, select: { type: true } });
    return isDuoCall({ conversation, invitedUserIds: call.invitedUserIds ?? null });
  }

  /**
   * **LA RELECTURE QUI SUIT L'ÉCRITURE NE SERT AUCUN CODE DE PREUVE** (#23458, trouvé par
   * l'audit adversarial du lot).
   *
   * `getCallSession` lève `CALL_NOT_FOUND` quand son `findUnique` rend `null` — ce que
   * produit une lecture servie par un secondaire en retard sur le jeu de réplicas (le
   * dépôt le documente comme réel : `CLAUDE.md` § « un verdict de garde a TROIS états »)
   * ou une suppression concurrente. Appelée d'ICI, elle est APRÈS le `$transaction` qui
   * vient de committer la ligne `CallParticipant`.
   *
   * Servi depuis ce point, `CALL_NOT_FOUND` est donc un MENSONGE pour le client : les
   * clients le lisent comme « il n'y a plus rien à quitter »
   * (`packages/shared/types/call-join-refusal.ts` côté web, `CALL_GONE_CODES` de
   * `CallJoinFlight.kt` côté Android) et renoncent au départ qu'ils doivent — la
   * participation reste, et aucun des quatre niveaux de `CallCleanupService` ne la retire
   * sur une session vivante. Pire : une ligne qui ne BAT jamais sort du relevé de
   * `getStaleHeartbeats`, donc le niveau 4 ne peut plus juger la session, qui survit
   * jusqu'au plafond horaire du niveau 2.
   *
   * Le message rendu ici n'est le préfixe d'AUCUN code connu : la loi le classe donc
   * `sans-preuve` et le départ reste dû. La cause, elle, est journalisée.
   */
  private async sessionReadBackAfterJoinWrite(callId: string): Promise<CallSessionWithParticipants> {
    try {
      return await this.getCallSession(callId);
    } catch (error) {
      logger.error('❌ Call session unreadable right after the join write', { callId, error });
      throw new Error('Call session not readable after joining');
    }
  }

  /**
   * TOCTOU close (audit 2026-07-02): the `activeParticipants.length >=
   * CALL_MAX_PARTICIPANTS` check below reads a snapshot fetched before this
   * method's own write, so two callers racing to join the same call (a third
   * party racing the intended callee, or the same user answering from two
   * devices within milliseconds) could both read below the cap and both
   * insert a `CallParticipant`, exceeding it. The join transaction now also
   * does a version-guarded conditional update on the shared `CallSession`
   * document — MongoDB detects the write conflict when two transactions
   * touch that same document concurrently, so at most one caller's
   * transaction commits. The loser retries once against freshly-read state,
   * where the cap check above will correctly reject it if the winner took
   * the last slot.
   */
  private async joinCallAttempt(data: JoinCallData, attempt: number): Promise<JoinCallResult> {
    const { callId, userId, participantId, settings } = data;

    logger.info('📞 User joining call', { callId, userId });

    // Validate call exists
    const call = await this.prisma.callSession.findUnique({
      where: { id: callId },
      include: { conversation: true, participants: true }
    });

    if (!call) {
      logger.error('❌ Call not found', { callId });
      throw new Error(`${CALL_ERROR_CODES.CALL_NOT_FOUND}: Call session not found`);
    }

    // Validate call is not in a terminal state (ended/missed/rejected/failed)
    if (TERMINAL_STATUSES.includes(call.status)) {
      logger.error('❌ Call is in terminal state', { callId, status: call.status, endReason: call.endReason });
      throw new CallAlreadyEndedError(call.endReason ?? CallEndReason.completed);
    }

    // Check if user is participant of conversation. See the matching guard in
    // `initiateCall` for why `participantId` must be checked before the
    // Prisma query: `id: undefined` is treated as an omitted field, not
    // "match nothing", which would otherwise let a non-member's join sail
    // through as long as the conversation has any active participant.
    if (!participantId) {
      logger.error('❌ Missing participantId — cannot verify conversation membership', {
        conversationId: call.conversationId,
        userId
      });
      throw new Error(`${CALL_ERROR_CODES.NOT_A_PARTICIPANT}: You are not a participant in this conversation`);
    }

    const membership = await this.prisma.participant.findFirst({
      where: {
        conversationId: call.conversationId,
        id: participantId,
        ...(call.invitedUserIds?.includes(userId) ? { userId } : { isActive: true })
      }
    });

    if (!membership) {
      logger.error('❌ User is not a participant in conversation', {
        conversationId: call.conversationId,
        userId
      });
      throw new Error(`${CALL_ERROR_CODES.NOT_A_PARTICIPANT}: You are not a participant in this conversation`);
    }

    // Check if user is already in the call
    const existingParticipant = call.participants.find(
      (p) => p.participantId === participantId && !p.leftAt
    );

    if (existingParticipant) {
      logger.warn('⚠️ User already in call', { callId, userId });
      await clearRingJoin(this.prisma, existingParticipant, data.onRing);
      // CVE-005: Return current state with dynamic ICE servers
      const iceServers = this.turnCredentialService.generateCredentials(userId);
      const callSession = await this.getCallSession(callId);
      return {
        callSession,
        iceServers,
        rejoined: true
      };
    }

    const activeParticipants = call.participants.filter((p) => !p.leftAt);
    if (activeParticipants.length >= CALL_MAX_PARTICIPANTS) {
      logger.error('❌ Max participants reached for call', {
        callId,
        activeParticipants: activeParticipants.length
      });
      throw new Error(
        `${CALL_ERROR_CODES.MAX_PARTICIPANTS_REACHED}: Maximum participants (${CALL_MAX_PARTICIPANTS}) reached for this call`
      );
    }

    // Privacy gate (audit 2026-07-07): the joiner's isVideoEnabled must be
    // derived from the call's actual media type, exactly like the
    // initiator's is at create time above — never trust `settings.videoEnabled`
    // on its own. Without this, a stale or malicious client answering an
    // AUDIO call with `videoEnabled: true` gets recorded (and, via the web
    // client, actually transmits) live camera video the callee never
    // consented to for this call.
    const metadataType = (call.metadata as Record<string, unknown> | null)?.type;
    const isVideoCall = metadataType === 'video';

    // Join call in transaction, guarded by an optimistic-lock claim on
    // CallSession.version so a concurrent joiner can't silently slip past
    // the cap check above (see joinCallAttempt's doc comment).
    const versionConflict = Symbol('versionConflict');
    const ringJoinedAt = ringJoinStamp(data.onRing);
    const outcome = await this.prisma.$transaction(async (tx) => {
      // Create participant. See the C5 note on the initiator's `create` above
      // — `leftAt: null` must be explicit or later `findFirst({ leftAt: null })`
      // lookups (e.g. updateParticipantMedia) never match this row.
      await tx.callParticipant.create({
        data: {
          callSessionId: callId,
          participantId,
          role: ParticipantRole.participant,
          leftAt: null,
          answeredAt: null,
          ringJoinedAt,
          isAudioEnabled: settings?.audioEnabled ?? true,
          isVideoEnabled: isVideoCall ? (settings?.videoEnabled ?? true) : false
        }
      });

      // Item F (chaos-test 2, callId 6a4690a2…) — the callee EARLY-joins while
      // still ringing (the SDP offer must flow during the ring), so this
      // transition means "it is ringing on their device", NOT "they answered".
      // Stamping connecting+answeredAt here made `ringing` invisible
      // server-side, gave the boot rehydration (initiated/ringing) nothing to
      // re-arm after a mid-ring restart (the call decayed to failed/91s via
      // the connecting GC tier instead of resolving missed), and inflated
      // `duration` with the ringing time. The real pick-up already stamps
      // active+answeredAt via updateCallStatus on the SDP answer.
      // Server FSM: initiated → ringing → active.
      const statusChange =
        call.status === CallStatus.initiated || call.status === CallStatus.ringing
          ? { status: CallStatus.ringing }
          : {};

      // Conditional update scoped to the version we read at the top of this
      // attempt: if a concurrent joiner already committed a change to this
      // CallSession, `count` is 0 and we roll back (including the
      // CallParticipant just created above) by throwing.
      const lock = await tx.callSession.updateMany({
        where: { id: callId, version: call.version },
        data: { version: { increment: 1 }, ...statusChange }
      });

      if (lock.count === 0) {
        throw versionConflict;
      }
    }).then(
      () => 'joined' as const,
      (error) => {
        if (error === versionConflict || this.isTransientWriteConflict(error)) {
          return 'conflict' as const;
        }
        throw error;
      }
    );

    if (outcome === 'conflict') {
      if (attempt >= 1) {
        logger.error('❌ Call state conflict persisted after retry', { callId, userId });
        throw new Error(`${CALL_ERROR_CODES.CALL_STATE_CONFLICT}: Call state changed concurrently, please retry`);
      }
      logger.warn('⚠️ Call state conflict on join — retrying with fresh state', { callId, userId });
      return this.joinCallAttempt(data, attempt + 1);
    }

    logger.info('✅ User joined call successfully', { callId, userId });

    // CVE-005: Generate dynamic TURN credentials for this user
    const iceServers = this.turnCredentialService.generateCredentials(userId);

    const callSession = await this.sessionReadBackAfterJoinWrite(callId);
    this.activeCallClaim.notifyChanged(callSession.conversationId, callId);

    return {
      callSession,
      iceServers,
      rejoined: false
    };
  }

  /**
   * Leave a call
   * - Updates CallParticipant.leftAt
   * - If last participant, end call (status='ended', endedAt=now)
   * - Returns updated CallSession
   */
  async leaveCall(data: LeaveCallData): Promise<CallSessionWithParticipants> {
    const { callId, userId, participantId, endReasonHint } = data;

    logger.info('📞 User leaving call', { callId, userId });

    // Find the call participant. Audit C5 (2026-07-02) — match both explicit
    // null and never-written leftAt (pre-C5 Mongo docs).
    const callParticipant = await this.prisma.callParticipant.findFirst({
      where: {
        callSessionId: callId,
        participantId,
        OR: [{ leftAt: null }, { leftAt: { isSet: false } }]
      }
    });

    if (!callParticipant) {
      // CALL-FIX 2026-06-06 — IDEMPOTENT LEAVE. The leaver's active (leftAt:null)
      // CallParticipant row is missing: either a racing path stamped it first
      // (socket `disconnect` auto-leave, a double `call:leave`), OR the handler
      // passed a fallback `participantId` (a User.id, when resolveParticipantId
      // returned null) that can never match `CallParticipant.participantId`
      // (a Participant.id). A legitimate hang-up must NEVER throw here — throwing
      // made the handler skip the `call:ended` broadcast, so the OTHER party
      // stayed "in call" until CallCleanupService force-FAILED the call 30s later.
      // Instead, ensure the call is terminal and RETURN it so the handler still
      // broadcasts `call:ended` cleanly.
      const existing = await this.prisma.callSession.findUnique({
        where: { id: callId },
        include: { participants: true }
      });

      if (!existing) {
        logger.error('❌ Call not found on idempotent leave', { callId, userId });
        throw new Error(`${CALL_ERROR_CODES.CALL_NOT_FOUND}: Call session not found`);
      }

      // Already ended by the racing path → return as-is; the handler still
      // broadcasts call:ended. (`endedAt != null` is the terminal signal.)
      if (existing.endedAt) {
        logger.info('ℹ️ Idempotent leave — call already ended, returning session', {
          callId, userId, status: existing.status
        });
        return this.getCallSession(callId);
      }

      // Mirror the normal direct/last-participant decision below.
      const idemIsDirect = await this.isDuoSession(existing);
      const idemRemaining = existing.participants.filter((p) => !p.leftAt).length;
      if (!idemIsDirect && idemRemaining > 1) {
        // Group call with others still active and this leaver already gone:
        // nothing to end. Return the live session unchanged.
        //
        // Vague 157 — this is the third branch that resolves a departed
        // participant without ending the call (siblings: the terminal-guard
        // branch below and the main-branch mid-call-leave `else`), and until
        // now the only one that skipped the per-participant in-memory
        // cleanup they both do. Reachable in production via
        // CallEventsHandler.forceCleanupParticipationAfterLeaveFailure (which
        // stamps leftAt directly, bypassing this method's normal cleanup) or
        // a raced/duplicate call:leave. Without this, the departed
        // participant's heartbeat entry lingers in `this.heartbeats` for the
        // rest of the call, inflating CallCleanupService's stale-vs-live
        // ratio and risking a force-end of a call still legitimately active.
        this.clearParticipantBackgrounded(callId, participantId);
        this.heartbeats.get(callId)?.delete(participantId);
        logger.info('ℹ️ Idempotent leave — leaver gone, group call continues', { callId, userId });
        return this.getCallSession(callId);
      }

      // Direct call (or last participant): end it so the OTHER party is notified.
      const idemNow = new Date();
      // Same `answeredAt` criterion as the main path below (2026-07-03).
      const idemPreAnswered = !existing.answeredAt;
      // Audit Vague 27 — anchor duration on answeredAt (talk time), mirroring
      // endCall()'s `call.answeredAt ? … : 0`. This idempotent branch was
      // still anchoring on startedAt unconditionally (ring+talk time),
      // producing a duration inconsistent with the same real-world call
      // ending via a different path (e.g. the main leaveCall branch, or the
      // explicit "End Call" button).
      const idemDuration = idemPreAnswered
        ? 0
        : Math.max(0, Math.floor((idemNow.getTime() - existing.answeredAt!.getTime()) / 1000));
      // #23559 — même loi que la branche principale et que `endCall`, dont
      // cette branche jetait aussi la raison annoncée. La preuve de décroché
      // est FAUSSE ici par la tautologie miroir : on n'atteint cette branche
      // que parce que l'émetteur n'a AUCUNE ligne vivante. Elle est passée
      // explicitement plutôt que supposée — le jour où cette branche gagne une
      // relecture de ligne, la loi reste celle qui décide.
      const idemOutcome_ = preAnswerEndOutcome({
        wasPreAnswered: idemPreAnswered,
        effectiveReason: leaveEffectiveReason(endReasonHint),
        pickup: { reporterHoldsLiveRow: false, reporterIsInitiator: false, isDirectCall: idemIsDirect }
      });
      // Version-guarded (see endCall()'s doc comment): a racing terminal
      // writer (call:end, force-end) could resolve this same call between
      // the `existing` read above and this write; scope to `existing.version`
      // so the losing writer no-ops instead of clobbering the winner's
      // duration/endReason.
      const idemVersionConflict = Symbol('idemVersionConflict');
      const idemOutcome = await this.prisma.$transaction(async (tx) => {
        await tx.callParticipant.updateMany({
          where: { callSessionId: callId, OR: [{ leftAt: null }, { leftAt: { isSet: false } }] },
          data: { leftAt: idemNow }
        });
        const lock = await tx.callSession.updateMany({
          where: { id: callId, version: existing.version },
          data: {
            status: idemOutcome_.isMissed ? CallStatus.missed : CallStatus.ended,
            endReason: idemOutcome_.endReason,
            endedAt: idemNow,
            duration: idemDuration,
            // Mirror endCall(): record WHO ended the call in the metadata
            // blob. A pre-answer leave by the initiator is how the summary
            // distinguishes "Appel annulé" (cancelled by caller) from a plain
            // "Appel manqué" (endedByInitiator, see createCallSummaryMessage).
            metadata: {
              ...(existing.metadata as Record<string, unknown>),
              endedBy: userId
            },
            version: { increment: 1 }
          }
        });
        if (lock.count === 0) {
          throw idemVersionConflict;
        }
      }).then(
        () => 'ended' as const,
        (error) => {
          if (error === idemVersionConflict || this.isTransientWriteConflict(error)) {
            return 'conflict' as const;
          }
          throw error;
        }
      );

      if (idemOutcome === 'conflict') {
        logger.warn('⚠️ Idempotent leave lost race to a concurrent terminal write — returning current session', {
          callId, userId
        });
        return this.getCallSession(callId);
      }

      this.clearHeartbeats(callId);
      this.clearRingingTimeout(callId);
      await this.releaseActiveCallClaim(existing.conversationId, callId);
      logger.info('✅ Idempotent leave — call force-ended for absent participant', {
        callId, userId, wasPreAnswered: idemPreAnswered
      });
      return this.getCallSession(callId);
    }

    // Get call with all participants
    const call = data.snapshot?.call ?? await this.prisma.callSession.findUnique({ where: { id: callId }, include: { participants: true } });

    if (!call) {
      logger.error('❌ Call not found', { callId });
      throw new Error(`${CALL_ERROR_CODES.CALL_NOT_FOUND}: Call session not found`);
    }

    // Terminal guard (probe prod 2026-07-02 22:41Z): a leave landing on a call
    // that another path already resolved (ringing timeout → missed, force-end,
    // concurrent hangup) must only stamp the leaver's leftAt. Recomputing the
    // outcome from a terminal status corrupts history — `missed` is not a
    // pre-answer status, so the old path rewrote it ended/completed with a
    // duration measured to the leave, and the handler posted a second summary.
    if (TERMINAL_STATUSES.includes(call.status) || call.endedAt) {
      await this.prisma.callParticipant.update({
        where: { id: callParticipant.id },
        data: { leftAt: new Date() }
      });
      this.clearParticipantBackgrounded(callId, participantId);
      this.heartbeats.get(callId)?.delete(participantId);
      await this.releaseActiveCallClaim(call.conversationId, callId);
      logger.info('ℹ️ Leave on already-terminal call — participant marked left, terminal status preserved', {
        callId, userId, status: call.status
      });
      return this.getCallSession(callId);
    }

    const leftAt = new Date();

    // CALL-FIX 2026-06-06 — a DIRECT (1:1) call cannot continue with a single
    // remaining participant, so ANY leave (callee decline, caller cancel, hangup)
    // must END the call so the OTHER party is notified (call:ended broadcast) and
    // stops ringing. Previously only the LAST participant leaving ended the call:
    // when the callee declined, the caller remained (isLastParticipant=false), the
    // call stayed open, no call:ended was broadcast, and the caller's ringback kept
    // playing until they manually hung up. GROUP calls still continue until the
    // last participant leaves.
    const isDirectCall = data.snapshot?.isDirectCall ?? await this.isDuoSession(call);

    // Vague 183 — `isLastParticipant` is decided FRESH inside the
    // transaction (see below), never from `call.participants` here. That
    // snapshot was read via the `findUnique` above, itself several awaits
    // before the transaction even starts (this very `conversation.findUnique`
    // sits in between) — a window wide enough that a GROUP call's last two
    // participants leaving within milliseconds of each other BOTH see the
    // OTHER as still active off their own stale snapshot, BOTH compute
    // `isLastParticipant=false`, and NEITHER attempts the version-guarded
    // terminal write (there is nothing for the two writers to conflict on).
    // Result: an `active` CallSession with zero live `CallParticipant` rows —
    // invisible to CallCleanupService's heartbeat tier (which requires
    // `staleParticipants.length > 0`, never true against zero rows) and
    // reaped only by its 2h wall-clock cap, during which the conversation's
    // `activeCallId` claim also stays locked, blocking any new call.
    let isLastParticipant = isDirectCall;

    // Audit P1-29 — distinguish "leave before the call was ever answered"
    // (callee declined or initiator cancelled before media negotiation
    // completed) from "leave during an active call". The pre-answer case
    // must map to `missed` (with `endReason: missed`) so:
    //   - the iOS UI surfaces a missed-call banner on the OTHER device,
    //   - Recents shows "Missed" / "Cancelled" instead of "Ended",
    //   - the gateway emits `call:missed` in addition to `call:ended` and
    //     can create missed-call push notifications for offline callees.
    // 2026-07-03 — keyed on `answeredAt` (stamped once, on the SDP answer),
    // not on a status list: `reconnecting` is reachable pre-answer via a
    // stale client's ring-time watchdog (see endCall's doc comment).
    const wasPreAnswered = !call.answeredAt;
    // #23559 — la MÊME loi que `endCall`, qui vivait ici en moins : la raison
    // annoncée était JETÉE dès que l'appel n'avait pas reçu sa réponse SDP
    // (`wasPreAnswered ? missed : (hint ?? completed)`), et la preuve de
    // décroché de #23539 n'était pas interrogée du tout. Site unique de la
    // décision : `services/calls/preAnswerEndOutcome`.
    const preAnswerLeave = preAnswerEndOutcome({
      wasPreAnswered,
      effectiveReason: leaveEffectiveReason(endReasonHint),
      pickup: {
        // On n'atteint cette branche QUE si le `findFirst` du haut a rendu la
        // ligne VIVANTE de l'émetteur. Cette ligne ne prouve le décroché que
        // si elle n'est pas une jointure de SONNERIE déclarée (`onRing`,
        // #24453) : iOS rejoint la room dès la sonnerie, donc « avoir une
        // ligne » ne vaut plus « avoir décroché » pour un client qui le dit.
        reporterHoldsLiveRow: true,
        reporterIsRingJoinOnly: isRingJoinOnly(callParticipant),
        reporterIsInitiator: reporterIsCallInitiator({ participants: call.participants, participantId }),
        isDirectCall
      }
    });
    const targetEndedStatus = preAnswerLeave.isMissed ? CallStatus.missed : CallStatus.ended;
    const targetEndReason = preAnswerLeave.endReason;

    // Update in transaction. Version-guarded on the terminal write (see
    // endCall()'s doc comment): a racing terminal writer for this same call
    // (e.g. a retried call:end, or the OTHER participant's own leave landing
    // concurrently) could resolve it between the `call` read above and this
    // write; scoping to `call.version` makes the losing writer's terminal
    // write a no-op instead of clobbering the winner's duration/endReason.
    // #8293 — same as endCall(): a P2034 is not proof of a concurrent
    // terminal writer; `commitCallEnd` re-reads and retries while the call
    // is still open.
    const leaveVersionConflict = Symbol('leaveVersionConflict');
    const leaveOutcome = await commitCallEnd({
      write: () => this.prisma.$transaction(async (tx) => {
        // Update participant left time
        await tx.callParticipant.update({
          where: { id: callParticipant.id },
          data: { leftAt }
        });

        // Vague 183 — fresh, in-transaction read: does any OTHER participant
        // still show `!leftAt` right now, not several awaits ago? This is what
        // closes (narrows — see the doc comment above `isLastParticipant`'s
        // declaration) the TOCTOU race: the outer `call.participants` snapshot
        // can no longer be the sole basis for "does this leave end the call".
        const remainingActive = await tx.callParticipant.count({
          where: {
            callSessionId: callId,
            id: { not: callParticipant.id },
            OR: [{ leftAt: null }, { leftAt: { isSet: false } }]
          }
        });
        isLastParticipant = isDirectCall || remainingActive === 0;

        // If last participant, end the call (status depends on pre/post-answer).
        if (isLastParticipant) {
          // Stamp leftAt on any OTHER still-active participant too (mirrors
          // endCall()'s updateMany and the idempotent-leave branch above). A
          // direct call always ends here regardless of whether the other party
          // has formally left — without this, the other party's CallParticipant
          // row keeps leftAt: null forever even though the CallSession is now
          // terminal, so every per-event authorization check that gates on
          // `!leftAt` (resolveActiveCallParticipantId — call:signal, heartbeat,
          // quality-report, reconnecting/reconnected, request-ice-servers,
          // backgrounded/foregrounded, screen-capture-detected) keeps accepting
          // that party's events against a dead call indefinitely.
          await tx.callParticipant.updateMany({
            where: {
              callSessionId: callId,
              id: { not: callParticipant.id },
              OR: [{ leftAt: null }, { leftAt: { isSet: false } }]
            },
            data: { leftAt }
          });

          // Audit Vague 27 — anchor duration on answeredAt (talk time),
          // mirroring endCall()'s `call.answeredAt ? … : 0`. This was still
          // anchoring on startedAt unconditionally (ring+talk time), producing
          // a duration inconsistent with the same real-world call ending via
          // a different path (e.g. the explicit "End Call" button).
          const duration = wasPreAnswered
            ? 0
            : Math.max(0, Math.floor((leftAt.getTime() - call.answeredAt!.getTime()) / 1000));

          const lock = await tx.callSession.updateMany({
            where: { id: callId, version: call.version },
            data: {
              status: targetEndedStatus,
              endReason: targetEndReason,
              endedAt: leftAt,
              duration,
              // Mirror endCall(): record WHO ended the call. The callee's
              // decline and the caller's cancel both land here — the summary
              // uses initiator equality to render "Appel annulé" per-viewer.
              metadata: {
                ...(call.metadata as Record<string, unknown>),
                endedBy: userId
              },
              version: { increment: 1 }
            }
          });

          if (lock.count === 0) {
            throw leaveVersionConflict;
          }

          logger.info('✅ Call closed - last participant left', {
            callId,
            duration,
            status: targetEndedStatus,
            endReason: targetEndReason,
            wasPreAnswered
          });
        }
      }).then(
        () => 'written' as const,
        (error) => {
          if (error === leaveVersionConflict) return 'version-conflict' as const;
          throw error;
        }
      ),
      readCurrent: () => this.getCallSession(callId),
      isTerminal: (current) => TERMINAL_STATUSES.includes(current.status),
      isTransientConflict: (error) => this.isTransientWriteConflict(error)
    });

    if (leaveOutcome.kind === 'lost') {
      // Vague 182 (#4202) — the loser of this race is "already ended by
      // someone else": resolving would make every caller re-broadcast
      // call:ended, re-post the summary and re-fire the missed-call
      // notification. Throw the same CallAlreadyEndedError as endCall().
      logger.warn('⚠️ Leave-triggered call end lost race to a concurrent terminal write', {
        callId, userId, currentStatus: leaveOutcome.current.status
      });
      throw new CallAlreadyEndedError(leaveOutcome.current.endReason ?? CallEndReason.completed);
    }

    if (isLastParticipant) {
      this.clearHeartbeats(callId);
      this.clearRingingTimeout(callId);
      await this.releaseActiveCallClaim(call.conversationId, callId);
    } else {
      // Mid-call leave: clear only this participant's backgrounded state and
      // heartbeat entry. clearHeartbeats() handles the full call cleanup when
      // the last participant leaves; for mid-call leaves we must clean up
      // individually, or the departed participant's stale heartbeat lingers
      // in memory for the rest of the call.
      this.clearParticipantBackgrounded(callId, participantId);
      this.heartbeats.get(callId)?.delete(participantId);
      this.loneSurvivorGrace.arm(callId);
    }

    logger.info('✅ User left call successfully', { callId, userId, wasPreAnswered });

    const leftSession = await this.getCallSession(callId);
    this.activeCallClaim.notifyChanged(leftSession.conversationId, callId);
    return leftSession;
  }

  /**
   * Get call session details with participants
   * CVE-003: Added authorization check — the requesting USER must be an active
   * member of the call's conversation (or already a call participant).
   *
   * @param callId - Call session ID
   * @param requestingUserId - Optional `User.id` requesting access. The REST route
   *   `GET /calls/:callId` passes `authContext.userId`. Authorization MUST be
   *   resolved by user (`Participant.userId`), NOT by `Participant.id`: a callee
   *   fetching an incoming call to answer it is not yet a `CallParticipant` and
   *   never has a `Participant` row whose `id` equals their `userId` — the old
   *   `id:` lookup 403'd every legitimate callee (regression from the Participant
   *   migration), which left incoming calls unjoinable.
   */
  async getCallSession(callId: string, requestingUserId?: string): Promise<CallSessionWithParticipants> {
    const call = await this.prisma.callSession.findUnique({
      where: { id: callId },
      include: callSessionInclude
    });

    if (!call) {
      logger.error('❌ Call not found', { callId });
      throw new Error(`${CALL_ERROR_CODES.CALL_NOT_FOUND}: Call session not found`);
    }

    // CVE-003 · #19238 — participant, membre actif ou invité en attente (`mayReadCallSession`).
    if (requestingUserId && !(await mayReadCallSession(this.prisma, call, requestingUserId))) {
      logger.warn('❌ Unauthorized call access attempt', { callId, userId: requestingUserId, conversationId: call.conversationId });
      throw new Error(`${CALL_ERROR_CODES.NOT_A_PARTICIPANT}: You do not have access to this call`);
    }

    return call;
  }

  /**
   * Replay du journal de transcription persisté (2026-08-13) — lit les
   * segments finaux stockés par CallEventsHandler pendant l'appel, avec
   * leurs traductions, ordonnés par horloge murale de capture.
   *
   * DONNÉE SENSIBLE : accès restreint aux participants EFFECTIFS de l'appel
   * — plus strict que `getCallSession`, qui autorise tout membre de la
   * conversation. Un membre qui n'a pas pris part à l'appel n'a pas à lire
   * ce qui s'y est dit.
   *
   * Rend une PAGE de segments (#4165), pas le journal entier : `total` est le
   * vrai compte, `hasMore` dit s'il reste à lire.
   */
  async getCallTranscript(
    callId: string,
    requestingUserId: string,
    offset: number = 0,
    limit: number = 100
  ): Promise<{
    callId: string;
    conversationId: string;
    callStartedAt: Date;
    segments: Array<{
      id: string;
      speakerId: string;
      speakerDisplayName: string | null;
      text: string;
      language: string;
      confidence: number | null;
      capturedAtMs: number;
      translations: Array<{ targetLanguage: string; translatedText: string }>;
    }>;
    captures: CallTranscriptCapture[];
    total: number;
    hasMore: boolean;
  }> {
    const call = await this.prisma.callSession.findUnique({
      where: { id: callId },
      include: callSessionInclude
    });

    if (!call) {
      throw new Error(`${CALL_ERROR_CODES.CALL_NOT_FOUND}: Call session not found`);
    }

    const isCallParticipant = call.participants.some(
      (p) => p.participant?.userId === requestingUserId
    );
    if (!isCallParticipant) {
      logger.warn('❌ Unauthorized call transcript access attempt', { callId, userId: requestingUserId });
      throw new Error(`${CALL_ERROR_CODES.NOT_A_PARTICIPANT}: You do not have access to this call transcript`);
    }

    // #4165 — un appel d'une heure produit des milliers de segments, chacun
    // avec ses traductions : le `findMany` nu rendait le journal ENTIER a
    // chaque ouverture du replay. La borne est posee DANS la requete ; un
    // `slice` apres coup aurait paye le chargement avant de le cacher.
    const [rows, total, captureRows] = await Promise.all([
      this.prisma.transcription.findMany({
        where: { callSessionId: callId },
        include: { translations: true },
        orderBy: { timestamp: 'asc' },
        skip: offset,
        take: limit
      }),
      this.prisma.transcription.count({ where: { callSessionId: callId } }),
      prismaCallCaptureJournal(this.prisma).list(callId)
    ]);

    const participantsById = new Map(
      call.participants.map((p) => [p.participantId, p.participant])
    );

    return {
      callId,
      conversationId: call.conversationId,
      callStartedAt: call.startedAt,
      total,
      hasMore: offset + rows.length < total,
      captures: toTranscriptCaptures(captureRows, participantsById),
      segments: rows.map((row) => {
        const participant = participantsById.get(row.participantId);
        return {
          id: row.segmentId ?? row.id,
          speakerId: participant?.userId ?? row.participantId,
          speakerDisplayName: participant?.user?.displayName ?? participant?.user?.username ?? null,
          text: row.text,
          language: row.language,
          confidence: row.confidence,
          capturedAtMs: row.timestamp.getTime(),
          translations: row.translations.map((t) => ({
            targetLanguage: t.targetLanguage,
            translatedText: t.translatedText
          }))
        };
      })
    };
  }

  /**
   * End call (force end)
   * CVE-004: Anonymous users cannot end calls for everyone (must leave instead).
   * DIRECT (1:1): any active participant may end the call for everyone (spec C4 fix).
   * GROUP: an active participant hanging up while other participants are
   * still active only removes THEMSELVES — delegated to leaveCall() (see the
   * group hang-up check below, calling-stack audit 2026-08-16). Only ends
   * the whole session when it's the last active participant, mirroring
   * leaveCall()'s own isDirectCall/isLastParticipant distinction.
   * SFU (Phase 2): TODO restrict to initiator/moderator once an SFU exists.
   *
   * @param callId - Call session ID
   * @param endedBy - User ID attempting to end the call
   * @param participantId - Participant ID of the user ending the call
   * @param isAnonymous - Whether the user is anonymous (anonymous users CANNOT end calls)
   * @param options.preJoinDecline - Set ONLY by the gateway's
   *   `resolvePreJoinDeclineParticipantId`, after it has independently
   *   verified `endedBy` is a genuine conversation member with NO
   *   CallParticipant row at all for this call (never joined, so `call:join`
   *   never created one) and the call was never answered. Bypasses the
   *   active-participant lookup below, which can never find a row for a
   *   callee declining before they joined — see decline-before-join fix,
   *   2026-08-14.
   */
  async endCall(
    callId: string,
    endedBy: string,
    participantId: string,
    isAnonymous?: boolean,
    reason?: string,
    options?: { preJoinDecline?: boolean; session?: CallSessionWithParticipants }
  ): Promise<CallSessionWithParticipants> {
    logger.info('Ending call', { callId, endedBy, isAnonymous, reason });

    // CVE-004: Anonymous users cannot end calls for everyone
    if (isAnonymous) {
      logger.warn('⚠️ Anonymous user attempted to end call', { callId, userId: endedBy });
      throw new Error(`${CALL_ERROR_CODES.PERMISSION_DENIED}: Anonymous users cannot end calls. Use leave instead.`);
    }

    // #9088 — `options.session` is the session the gateway already read to authorize the caller.
    const call = options?.session ?? await this.prisma.callSession.findUnique({ where: { id: callId }, include: { participants: true } });

    if (!call) {
      logger.error('❌ Call not found', { callId });
      throw new Error(`${CALL_ERROR_CODES.CALL_NOT_FOUND}: Call session not found`);
    }

    // Idempotency: `updateCallStatus`/`leaveCall` already short-circuit on
    // ANY terminal status, not just `ended` — this guard only checked
    // `ended`, so a call already resolved to `missed`/`rejected`/`failed`
    // by another path (e.g. the ringing-timeout's `markCallAsMissed`, which
    // never touches participant rows) could still be re-processed by a
    // delayed/retried `call:end` and get silently overwritten back to
    // `ended`/`completed` — reopening the exact "phantom completed call"
    // bug the C3/C4 pre-answer fix above was meant to close.
    //
    // Issue #3581 (2026-08-28) — this guard used to RETURN the current
    // session instead of throwing. `CallEventsHandler`'s `call:end` handler
    // has no way to tell "endCall() just genuinely ended the call" apart
    // from "endCall() no-oped on an already-terminal call" from a resolved
    // promise alone, so it fell straight through to re-broadcast
    // `call:ended` to the room, re-post the call-summary system message, and
    // (when the terminal status is `missed`) re-fire the missed-call
    // notification — on every retried/duplicate `call:end`. Throwing
    // `CallAlreadyEndedError` (same class `joinCallAttempt` already uses for
    // the identical "already terminal" condition) lets both callers
    // (`CallEventsHandler`, `routes/calls.ts`) special-case this as the
    // idempotent no-op it is, without touching the broadcast/summary/
    // notification side effects a SECOND time.
    if (TERMINAL_STATUSES.includes(call.status)) {
      logger.info('ℹ️ endCall() no-op — call already in terminal state', { callId, currentStatus: call.status });
      throw new CallAlreadyEndedError(call.endReason ?? CallEndReason.completed);
    }

    // CVE-004: Verify user has permission to end the call (initiator or moderator role)
    const userParticipant = call.participants.find(p => p.participantId === participantId && !p.leftAt);

    if (!userParticipant && !options?.preJoinDecline) {
      logger.error('❌ User not in call', { callId, endedBy });
      throw new Error(`${CALL_ERROR_CODES.NOT_A_PARTICIPANT}: You are not in this call`);
    }

    // Audit gateway-calls (2026-08-15) — `preJoinDecline` (decline-before-join
    // fix, 2026-08-14) authorizes a callee who never joined this call to end
    // it, but that callee is only ONE invitee among possibly several in a
    // GROUP call — the others haven't had a chance to answer yet. Falling
    // through to the transaction below stamps `leftAt` on EVERY participant
    // and moves the WHOLE CallSession to a terminal status, so one decline
    // silently kills the ring for everyone else. `leaveCall()` already makes
    // this exact direct/group distinction (`isDirectCall`, above) —
    // `endCall()` never got it because `preJoinDecline` didn't exist until
    // the call site above did. The decliner never had a CallParticipant row
    // to update in the first place, so a group decline is a pure no-op for
    // the CallSession: return it unchanged and let the other invitees keep
    // ringing. A missing/undeleted conversation resolves the same way as
    // "not direct" — fail toward NOT destroying a call that may still be
    // live for others.
    const isDirectCall = options?.session
      ? isDuoCall({ conversation: options.session.conversation ?? null, invitedUserIds: options.session.invitedUserIds ?? null })
      : await this.isDuoSession(call);
    if (options?.preJoinDecline) {
      if (!isDirectCall) {
        logger.info('ℹ️ Pre-join decline on a group call — session continues for other invitees', {
          callId, endedBy
        });
        return this.getCallSession(callId);
      }
    }

    // Group hang-up (calling-stack audit 2026-08-16) — endCall() force-ends
    // the ENTIRE session for every participant regardless of call type. That
    // is correct for a DIRECT (1:1) call (spec C4: any active participant may
    // end it — there is no one left to keep talking to) but wrong for a
    // GROUP call: one participant hanging up must only remove THEMSELVES,
    // exactly like leaveCall()'s isDirectCall/isLastParticipant distinction
    // above (same collapse already applied to preJoinDecline). Without this,
    // any participant's hang-up button (the only path iOS/web/Android wire
    // to call:end — none of them call call:leave on hang-up) silently killed
    // the call for every OTHER active participant still on it.
    // `preJoinDecline` is excluded here: it is handled entirely above (it
    // has no CallParticipant row to compare against) and always either
    // returns early (group) or falls through to the direct-call end path
    // below (direct).
    if (!options?.preJoinDecline) {
      const otherActiveParticipants = call.participants.filter(
        (p) => !p.leftAt && p.id !== userParticipant?.id
      );
      if (!isDirectCall && otherActiveParticipants.length > 0) {
        logger.info('ℹ️ endCall on a group call with other active participants — treated as a leave', {
          callId, endedBy
        });
        return this.leaveCall({
          callId,
          userId: endedBy,
          participantId,
          endReasonHint: this.resolveEndReason(reason),
          snapshot: { call, isDirectCall }
        });
      }
    }

    // P2P: ANY active participant can end the call (spec C4 fix)
    // SFU (Phase 2): only initiator/moderator can end for everyone

    const endedAt = new Date();
    const duration = call.answeredAt
      ? Math.floor((endedAt.getTime() - call.answeredAt.getTime()) / 1000)
      : 0;

    // Audit C3/C4 (2026-07-02 prod audit) — mirror leaveCall()'s pre-answer
    // handling: a call ended before it was ever answered must resolve to
    // `missed`, never `completed`. Without this, `call:end` fired before the
    // callee answered persisted status='ended'/duration=0/reason='completed'
    // — a phantom "completed" call in history that never triggered a
    // missed-call notification for the other party. An explicit non-default
    // reason (rejected/failed/...) is preserved as endReason; only the status
    // is normalized to `missed` so history/Recents filters stay consistent
    // with leaveCall().
    // 2026-07-03 (prod call 6a47689d) — the criterion is `answeredAt`, NOT a
    // status list: a pre-answer client watchdog dragged the session
    // ringing→reconnecting during the ring, and the old
    // initiated|ringing|connecting check classified that never-answered call
    // as completed. `answeredAt` is stamped exactly once, on the SDP answer
    // (updateCallStatus → active) — it is the authoritative "was ever
    // answered" signal across every status the session may pass through.
    const wasPreAnswered = !call.answeredAt;
    const resolvedReason = this.resolveEndReason(reason);
    // Security (calling-stack audit 2026-08-15): `reason` is raw, schema-gated
    // client input — nothing upstream verifies the reporter is actually the
    // callee. `endCall()` already lets ANY active participant end a P2P call
    // (spec C4), so without this guard the INITIATOR could send `call:end`
    // with `reason: 'rejected'` on their own outgoing call and have the
    // server persist `CallStatus.rejected` — mislabeling a self-cancellation
    // as "the callee declined" in both parties' call history/analytics.
    // Only a reporter who is NOT the initiator (the callee, in a 2-party
    // call) can make `rejected` stick; an initiator's `rejected` is treated
    // like the unset/default reason below.
    // #23559 — la dérivation est un site UNIQUE, partagé avec `leaveCall` :
    // `reporterIsCallInitiator` (`services/calls/preAnswerPickup.ts`), dont le
    // doc-comment porte l'espace d'identité et le sens de son fail-open.
    const reporterIsInitiator = reporterIsCallInitiator({ participants: call.participants, participantId });
    const effectiveReason = reporterIsInitiator && resolvedReason === CallEndReason.rejected
      ? CallEndReason.completed
      : resolvedReason;
    // #23539 / #23559 — une fin pré-réponse ne vaut « manqué » que si PERSONNE
    // n'avait décroché, et la raison ANNONCÉE traverse. Loi, bornes et raisons :
    // `services/calls/preAnswerEndOutcome` — site UNIQUE, partagé avec
    // `leaveCall`, qui portait la même règle en moins.
    //
    // #23559 a élargi la preuve de décroché à la fin pré-réponse QUI PORTE UNE
    // RAISON : elle était gatée sur `effectiveReason === completed`, si bien
    // qu'un lien perdu APRÈS le décroché et avant la réponse SDP était rangé
    // `missed` — « Appel audio manqué » pour un appel que l'appelé avait pris,
    // alors que la raison `connectionLost` dit déjà « interrompu ».
    const preAnswerOutcome = preAnswerEndOutcome({
      wasPreAnswered,
      effectiveReason,
      pickup: {
        reporterHoldsLiveRow: !!userParticipant,
        reporterIsRingJoinOnly: isRingJoinOnly(userParticipant),
        reporterIsInitiator,
        isDirectCall
      }
    });
    const endReason = preAnswerOutcome.endReason;
    // Un refus EXPLICITE (reason=rejected, envoyé par les boutons Refuser de
    // toutes les plateformes) garde son statut distinct : normalisé `missed`,
    // il déclenchait handleMissedCall — une notification « appel manqué »
    // pour un appel que le callee venait de REFUSER — et tombait dans le
    // filtre « manqués » du journal (dont le commentaire suppose, à raison,
    // un statut `rejected` que rien n'écrivait jusqu'ici).
    const targetStatus = !preAnswerOutcome.isMissed
      ? CallStatus.ended
      : effectiveReason === CallEndReason.rejected
        ? CallStatus.rejected
        : CallStatus.missed;

    // Version-guarded: a plain read-modify-write here raced with any other
    // terminal writer touching this same call (a retried `call:end`, a
    // concurrent `leaveCall`/force-end from CallCleanupService/disconnect
    // handling) — both read the same pre-terminal snapshot, both pass the
    // `TERMINAL_STATUSES` guard above, and whichever writes last silently
    // clobbers the other's `duration`/`endReason`. Scoping the final write to
    // `version: call.version` (same optimistic-lock field `joinCallAttempt`
    // uses) makes the losing writer's update a no-op and roll back its
    // participant `leftAt` stamps too, instead of corrupting the record.
    // #8293 — a P2034 is NOT proof of a concurrent terminal writer (the
    // hang-up's own `call:analytics` writes a CallParticipant row in the same
    // millisecond): `commitCallEnd` re-reads, retries while the call is still
    // open, and reports `lost` only once it is terminal.
    const versionConflict = Symbol('versionConflict');
    const outcome = await commitCallEnd({
      write: () => this.prisma.$transaction(async (tx) => {
        await tx.callParticipant.updateMany({
          where: { callSessionId: callId, OR: [{ leftAt: null }, { leftAt: { isSet: false } }] },
          data: { leftAt: endedAt }
        });

        const lock = await tx.callSession.updateMany({
          where: { id: callId, version: call.version },
          data: {
            status: targetStatus,
            endedAt,
            duration,
            endReason,
            metadata: { ...(call.metadata as Record<string, unknown>), endedBy },
            version: { increment: 1 }
          }
        });

        if (lock.count === 0) throw versionConflict;
      }).then(
        () => 'written' as const,
        (error) => {
          if (error === versionConflict) return 'version-conflict' as const;
          throw error;
        }
      ),
      readCurrent: () => this.getCallSession(callId),
      isTerminal: (current) => TERMINAL_STATUSES.includes(current.status),
      isTransientConflict: (error) => this.isTransientWriteConflict(error)
    });

    if (outcome.kind === 'lost') {
      // Issue #3581 follow-up — the loser of this race is the "already ended
      // by someone else" case: resolving would make both callers
      // (CallEventsHandler, routes/calls.ts) re-broadcast call:ended, re-post
      // the call-summary and re-fire the missed-call notification. Throw the
      // same CallAlreadyEndedError as the stale-read guard above.
      logger.warn('⚠️ Call end lost race to a concurrent terminal write', {
        callId, endedBy, currentStatus: outcome.current.status
      });
      throw new CallAlreadyEndedError(outcome.current.endReason ?? CallEndReason.completed);
    }

    this.clearHeartbeats(callId);
    this.clearRingingTimeout(callId);
    await this.releaseActiveCallClaim(call.conversationId, callId);

    logger.info('Call ended successfully', { callId, duration, endedBy, endReason, wasPreAnswered });

    return this.getCallSession(callId);
  }

  /**
   * Get active call for conversation
   */
  async getActiveCallForConversation(conversationId: string): Promise<CallSessionWithParticipants | null> {
    const call = await this.prisma.callSession.findFirst({
      where: {
        conversationId,
        status: { in: ACTIVE_STATUSES }
      },
      include: callSessionInclude
    });

    return call;
  }

  /** Le journal des appels — `listCallHistory` (`calls/callHistoryList.ts`). */
  async listHistory(
    userId: string,
    options: Parameters<typeof listCallHistory>[2]
  ): Promise<{ items: CallHistoryItem[]; hasMore: boolean; nextCursor?: string }> {
    return listCallHistory(this.prisma, userId, options);
  }

  /**
   * Update participant media state (audio/video toggle)
   */
  async updateParticipantMedia(
    callId: string,
    participantId: string,
    mediaType: 'audio' | 'video',
    enabled: boolean
  ): Promise<CallSessionWithParticipants> {
    logger.info('📞 Updating participant media state', {
      callId,
      participantId,
      mediaType,
      enabled
    });

    // Find the call participant. Audit C5 (2026-07-02) — the `{leftAt: null}`
    // filter alone never matched docs whose leftAt field was never written,
    // making this lookup (and the DB media flag below) a 100% no-op in prod.
    const callParticipant = await this.prisma.callParticipant.findFirst({
      where: {
        callSessionId: callId,
        participantId,
        OR: [{ leftAt: null }, { leftAt: { isSet: false } }]
      }
    });

    // CALL-FIX 2026-06-06 — TOLERANT media toggle. The DB media flag
    // (isAudioEnabled/isVideoEnabled) is bookkeeping; what actually matters is
    // that the handler BROADCASTS call:media-toggled to the peer (avatar
    // placeholder). When the resolved `participantId` doesn't match an active
    // CallParticipant row (participantId↔Participant.id resolution drift, or a
    // racing leave), THROWING aborted the whole toggle — the peer never learned
    // the camera turned off, and the error bubbled back to the toggling client.
    // Skip the bookkeeping update best-effort instead of throwing so the toggle
    // still propagates.
    if (!callParticipant) {
      logger.warn('⚠️ updateParticipantMedia — no active CallParticipant, skipping DB flag (toggle still broadcast)', {
        callId, participantId, mediaType, enabled
      });
      return this.getCallSession(callId);
    }

    // Update media state
    await this.prisma.callParticipant.update({
      where: { id: callParticipant.id },
      data:
        mediaType === 'audio'
          ? { isAudioEnabled: enabled }
          : { isVideoEnabled: enabled }
    });

    logger.info('✅ Participant media state updated', {
      callId,
      participantId,
      mediaType,
      enabled
    });

    return this.getCallSession(callId);
  }

  /**
   * Marquer un appel comme manqué
   * À appeler quand un appel n'est pas répondu après un timeout
   */
  async markCallAsMissed(callId: string): Promise<CallSessionWithParticipants> {
    logger.info('📞 Marking call as missed', { callId });

    const callSession = await this.prisma.callSession.findUnique({
      where: { id: callId },
      include: {
        participants: true,
        initiator: true
      }
    });

    if (!callSession) {
      logger.error('❌ Call session not found', { callId });
      throw new Error(`${CALL_ERROR_CODES.CALL_NOT_FOUND}: Call session not found`);
    }

    // Audit P2-GW-3 — guard against non-ringing states. The ringing
    // timeout callback already performs an atomic `updateMany` scoped to
    // `[initiated, ringing]`, so when this path runs the row is typically
    // already `missed`. Unconditionally re-writing it drifts `endedAt`
    // (+a few ms) and `duration` (+a few seconds) on every retry.
    if (callSession.status !== CallStatus.initiated && callSession.status !== CallStatus.ringing) {
      logger.info('Call already in non-ringing state — skipping markCallAsMissed write', {
        callId,
        currentStatus: callSession.status
      });
      // Audit 2026-07-02 — if the status write already landed via another
      // path (the ringing-timeout handler's own atomic `updateMany`), that
      // path only touches CallSession.status: it never stamps participant
      // rows, clears in-memory heartbeats/timers, or releases the
      // conversation's active-call claim. Skipping those here left the claim
      // locked forever (every future `call:initiate` on the conversation
      // failed CALL_ALREADY_ACTIVE) and left `call:signal` still relaying
      // SDP/ICE between "missed" participants (their `leftAt` was never
      // set). Only run this for genuinely terminal statuses — an `active`/
      // `connecting`/`reconnecting` call must never be torn down here.
      // Idempotent: a no-op if another terminal path already did it.
      if (TERMINAL_STATUSES.includes(callSession.status)) {
        await this.finalizeMissedCallCleanup(callSession.conversationId, callId);
      }
      return this.getCallSession(callId);
    }

    // Mettre à jour le statut de l'appel
    const now = new Date();
    // Anchor on answeredAt (talk time), mirroring every sibling terminal
    // writer (endCall/leaveCall/forceEndCall/the phantom+zombie cleanup
    // sweeps — Vague 25/27/30). The guard above only lets `initiated`/
    // `ringing` calls reach here, and `answeredAt` is stamped exclusively on
    // the transition to `active`, so a call resolved `missed` here was NEVER
    // answered — its duration must be 0, not `now - startedAt` (ring time),
    // else call history shows a phantom "Manqué · N:NN" instead of "Manqué".
    const duration = 0;

    // Version/status-scoped write, mirroring updateCallStatus()'s optimistic
    // lock — a concurrent terminal writer (call:end, call:leave, the ringing
    // timeout handler on another path, CallCleanupService GC) can resolve this
    // call between the findUnique read above and this write. Scoping the
    // update to the source statuses we actually read makes a losing writer's
    // update a no-op instead of clobbering endedAt/duration/endReason.
    const result = await this.prisma.callSession.updateMany({
      where: {
        id: callId,
        status: { in: [CallStatus.initiated, CallStatus.ringing] }
      },
      data: {
        status: CallStatus.missed,
        endedAt: now,
        duration,
        endReason: CallEndReason.missed,
        // Terminal write protocol: every terminal writer MUST bump `version`,
        // even one guarded by status rather than by version — otherwise a
        // version-guarded writer (endCall/leaveCall/updateCallStatus) that
        // read the row a moment before this write still matches its stale
        // `version` and clobbers this terminal state right after.
        version: { increment: 1 }
      }
    });

    if (result.count === 0) {
      logger.warn('⚠️ markCallAsMissed lost race to a concurrent terminal write — no-op', { callId });
      return this.getCallSession(callId);
    }

    await this.finalizeMissedCallCleanup(callSession.conversationId, callId);

    logger.info('Call marked as missed', { callId, duration });

    return this.getCallSession(callId);
  }

  /**
   * Shared terminal cleanup for a call resolved to `missed` — stamps any
   * still-open participant rows so `call:signal` stops relaying between them,
   * clears in-memory heartbeat/ringing-timer state, releases the
   * conversation's active-call claim, and invalidates the `call:signal`
   * session cache (doc invariant in `CallEventsHandler.invalidateSignalSession`:
   * every path writing `CallParticipant.leftAt` must evict the entry). Safe
   * to call more than once: every write here is scoped/idempotent.
   */
  private async finalizeMissedCallCleanup(conversationId: string, callId: string): Promise<void> {
    await this.prisma.callParticipant.updateMany({
      where: {
        callSessionId: callId,
        OR: [{ leftAt: null }, { leftAt: { isSet: false } }]
      },
      data: { leftAt: new Date() }
    });
    this.clearHeartbeats(callId);
    this.clearRingingTimeout(callId);
    await this.releaseActiveCallClaim(conversationId, callId);
    this.invalidateSignalCache(callId);
  }

  /**
   * Récupérer les participants d'un appel qui n'ont pas rejoint
   */
  async getUnrespondedParticipants(callId: string): Promise<string[]> {
    return unrespondedParticipantUserIds(this.prisma, callId);
  }

  /**
   * Resolve a string reason to a Prisma CallEndReason enum. Public: the single
   * normalization point for any raw client-supplied `reason` string reaching a
   * `CallEndReason`-typed field — callers must never cast client input directly.
   */
  resolveEndReason(reason?: string): CallEndReason {
    switch (reason) {
      case 'missed': return CallEndReason.missed;
      case 'rejected': return CallEndReason.rejected;
      case 'failed': return CallEndReason.failed;
      case 'connectionLost': return CallEndReason.connectionLost;
      case 'heartbeatTimeout': return CallEndReason.heartbeatTimeout;
      case 'garbageCollected': return CallEndReason.garbageCollected;
      default: return CallEndReason.completed;
    }
  }

  /** Persiste octets + qualité d'un relevé ; `true` ⇒ le résumé d'un appel terminé est périmé (`calls/callStatsPersistence.ts`). */
  persistCallStats(callId: string, stats: CallStatsReport): Promise<boolean> {
    return persistCallStatsOn(this.prisma, callId, stats);
  }

  /**
   * P3 — post (or now UPDATE) the call-summary system message when a call
   * reaches a terminal state ("Appel vidéo · 04:32", "Appel audio manqué",
   * "Appel refusé").
   *
   * Upsert semantics (live-call message): `call:initiate` may already have
   * posted the live "Appel … en cours" message under the SAME deterministic
   * `clientMessageId`. Every terminal path therefore:
   *   1. looks the message up with `findFirst(conversationId, clientMessageId)`
   *      (the composite `findUnique` selector does NOT exist in the generated
   *      client — the schema comment is misleading);
   *   2. live found → edits it in-place to the canonical terminal state
   *      (`kind: 'call'`) → `{ kind: 'updated' }`;
   *   3. terminal found → `null` (all 7 terminal paths stay idempotent);
   *   4. absent → creates it → `{ kind: 'created' }`; on P2002 it RE-READS:
   *      a live message that committed mid-race is updated (anti-freeze —
   *      otherwise the bubble stays "en cours" forever), an already-terminal
   *      one is left alone (`null`).
   * `garbageCollected` stays silent when no message exists (housekeeping),
   * but converts an orphaned live message to `failed` ("Appel … interrompu").
   *
   * The caller routes the result: `created` → `message:new` broadcast,
   * `updated` → `message:edited` broadcast.
   */
  async createCallSummaryMessage(
    callId: string,
    options: { readonly participantsBestEffort?: boolean } = {}
  ): Promise<{ kind: 'created' | 'updated'; message: Prisma.MessageGetPayload<{ include: typeof CALL_SUMMARY_MESSAGE_INCLUDE }> } | null> {
    const call = await this.prisma.callSession.findUnique({
      where: { id: callId },
      select: { ...CALL_SUMMARY_FACTS_SELECT, invitedUserIds: true, conversation: { select: { type: true } } }
    });
    if (!call) {
      return null;
    }

    const facts = callSummaryFacts(call);
    const { callType } = facts;

    const findExisting = () => this.prisma.message.findFirst({
      where: {
        conversationId: call.conversationId,
        clientMessageId: callSummaryClientMessageId(call.id)
      },
      select: { id: true, senderId: true, metadata: true }
    });
    const applyUpdate = async (
      bubble: { readonly id: string; readonly senderId: string },
      content: string,
      metadata: unknown
    ): Promise<{ kind: 'updated'; message: Prisma.MessageGetPayload<{ include: typeof CALL_SUMMARY_MESSAGE_INCLUDE }> }> => {
      const message = await this.prisma.message.update({
        where: { id: bubble.id },
        data: {
          content,
          metadata: metadata as Prisma.InputJsonValue,
          ...(await lifetimeAtRewrite(this.prisma, { conversationId: call.conversationId, senderId: bubble.senderId }))
        },
        include: CALL_SUMMARY_MESSAGE_INCLUDE
      });
      logger.info('Live call message updated to terminal state', {
        callId,
        conversationId: call.conversationId
      });
      return { kind: 'updated', message };
    };

    // Compute the human-readable label AND the structured call facts the client
    // renders into a rich, actionable bubble (direction resolved per-viewer from
    // initiatorId, media glyph, outcome tint, and the "duration · data · quality"
    // line) in a single pass. Persisted on `Message.metadata`; survives both the
    // socket broadcast and REST history.
    // #18242 — participants lus APRÈS `findExisting()` ; une panne remonte (reprise de postCallSummary) sauf en best-effort.
    const readParticipantIds = (): Promise<ReadonlyArray<string>> =>
      resolveCallSummaryParticipantIds(this.prisma, call).catch((error: unknown) => {
        if (!options.participantsBestEffort) throw error;
        logger.warn('Call summary posted without participants', { callId, error: error instanceof Error ? error.message : String(error) });
        return [];
      });
    const terminal = buildCallSummaryWithMetadata(facts);
    if (!terminal) {
      // Non-terminal → nothing to do. GC housekeeping stays silent UNLESS a
      // live message was already posted: that bubble would read "en cours"
      // forever, so it converts to the failed terminal state.
      if (call.endReason !== 'garbageCollected') {
        return null;
      }
      const existing = await findExisting();
      if (!isLiveCallBubble(existing?.metadata)) {
        return null;
      }
      const conversion = buildGarbageCollectedConversion({
        callId: call.id,
        initiatorId: call.initiatorId,
        callType,
        participantUserIds: await readParticipantIds()
      });
      return applyUpdate(existing, conversion.summary.content, conversion.metadata);
    }
    const existing = await findExisting();
    if (existing && !isLiveCallBubble(existing.metadata)) {
      // A concurrent terminal path already posted the final summary.
      return null;
    }
    const { summary, metadata: callMetadata } = buildCallSummaryWithMetadata({ ...facts, participantUserIds: await readParticipantIds() }) ?? terminal;
    if (existing) {
      const updated = await applyUpdate(existing, summary.content, callMetadata);
      this.creditCallEngagement(call.id);
      return updated;
    }

    // `Message.senderId` references a Participant (not a User); resolve the
    // initiator's participant row in this conversation to attribute the
    // summary. iOS/web center system messages regardless of sender, so the
    // attribution is bookkeeping, not a visible "from".
    const initiatorParticipant = await this.prisma.participant.findFirst({
      where: { userId: call.initiatorId, conversationId: call.conversationId },
      select: { id: true }
    });
    if (!initiatorParticipant) {
      logger.warn('Cannot attribute call summary: initiator has no participant row', {
        callId,
        conversationId: call.conversationId,
        initiatorId: call.initiatorId
      });
      return null;
    }

    try {
      const message = await this.prisma.message.create({
        data: {
          conversationId: call.conversationId,
          senderId: initiatorParticipant.id,
          content: summary.content,
          originalLanguage: 'fr',
          messageType: 'system',
          messageSource: 'system',
          metadata: (callMetadata ?? undefined) as unknown as Prisma.InputJsonValue | undefined,
          clientMessageId: callSummaryClientMessageId(call.id),
          ...LIVE_MESSAGE_MARK, ...(await lifetimeAtSend(this.prisma, { conversationId: call.conversationId, senderId: initiatorParticipant.id }))
        },
        include: CALL_SUMMARY_MESSAGE_INCLUDE
      });
      logger.info('Call summary message posted', {
        callId,
        conversationId: call.conversationId,
        outcome: summary.outcome,
        callType: summary.callType
      });
      this.creditCallEngagement(call.id);
      return { kind: 'created', message };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        // Anti-freeze: the losing side of the race MUST re-read. If the
        // live-create committed between our lookup and this insert, nobody
        // else will ever edit that message — convert it here. If the winner
        // was another terminal path, stay idempotent.
        const raced = await findExisting();
        if (isLiveCallBubble(raced?.metadata)) {
          const updated = await applyUpdate(raced, summary.content, callMetadata);
          this.creditCallEngagement(call.id);
          return updated;
        }
        return null;
      }
      throw error;
    }
  }

  /**
   * Post the LIVE call message ("Appel audio/vidéo en cours", `kind:
   * 'call-live'`) into the conversation at `call:initiate`, BEFORE any
   * terminal fact exists. It shares the terminal summary's deterministic
   * `clientMessageId`, so the terminal path later edits this same message
   * in-place — one message per call, at its chronological position.
   *
   * Returns `null` (never throws P2002) when nothing should be posted:
   * unknown call, call already terminal (a fast terminal path won the race —
   * its own create posted the final summary), no initiator participant row,
   * or the unique index rejected a duplicate.
   */
  async createLiveCallMessage(
    callId: string
  ): Promise<Prisma.MessageGetPayload<{ include: typeof CALL_SUMMARY_MESSAGE_INCLUDE }> | null> {
    const call = await this.prisma.callSession.findUnique({
      where: { id: callId },
      select: {
        id: true,
        conversationId: true,
        initiatorId: true,
        status: true,
        metadata: true
      }
    });
    if (!call) {
      return null;
    }
    if (TERMINAL_STATUSES.includes(call.status)) {
      return null;
    }

    const metadataType = (call.metadata as Record<string, unknown> | null)?.type;
    const callType = typeof metadataType === 'string' ? metadataType : null;
    const { summary, metadata: callMetadata } = buildLiveCallMetadata({
      callId: call.id,
      initiatorId: call.initiatorId,
      callType
    });

    const initiatorParticipant = await this.prisma.participant.findFirst({
      where: { userId: call.initiatorId, conversationId: call.conversationId },
      select: { id: true }
    });
    if (!initiatorParticipant) {
      logger.warn('Cannot attribute live call message: initiator has no participant row', {
        callId,
        conversationId: call.conversationId,
        initiatorId: call.initiatorId
      });
      return null;
    }

    try {
      const message = await this.prisma.message.create({
        data: {
          conversationId: call.conversationId,
          senderId: initiatorParticipant.id,
          content: summary.content,
          originalLanguage: 'fr',
          messageType: 'system',
          messageSource: 'system',
          metadata: callMetadata as unknown as Prisma.InputJsonValue,
          clientMessageId: callSummaryClientMessageId(call.id),
          ...LIVE_MESSAGE_MARK // #26334 — l'appel vit : l'échéance se grave avec son résumé
        },
        include: CALL_SUMMARY_MESSAGE_INCLUDE
      });
      logger.info('Live call message posted', {
        callId,
        conversationId: call.conversationId,
        callType: summary.callType
      });
      return message;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        // The call terminated concurrently and its terminal path already
        // posted the final summary — the live message must not exist.
        return null;
      }
      throw error;
    }
  }
}
