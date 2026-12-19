/**
 * La messagerie d'appel manqué (#21180) : à quelles conditions un audio
 * déclaré `voicemail` se rattache au résumé de l'appel qu'il suit.
 *
 * Règle pure, lue par la passerelle quand la pièce rejoint son message. Elle ne
 * lit que des MÉTADONNÉES d'appel et de conversation, jamais le contenu : elle
 * vaut donc aussi pour une conversation chiffrée de bout en bout.
 *
 * Un refus ne rejette jamais l'envoi : la pièce reste un vocal ordinaire
 * (`voice`), qu'un client ancien ou futur reçoit sans erreur.
 *
 * @see docs/product/planche-origine-et-audios.html § 5
 * @see packages/shared/decisions/2026-12-01-la-messagerie-d-appel-manque-se-rattache-a-l-appel-et-se-notifie-par-version-21180.md
 */
import { buildCallSummary } from './call-summary.js';

/**
 * Dix secondes d'offre, 75 s d'enregistrement, la réécoute et un envoi sur un
 * réseau lent, avec ses reprises : quinze minutes couvrent le geste réel sans
 * laisser rattacher, des heures plus tard, un vocal à un appel oublié.
 */
export const VOICEMAIL_ADMISSION_WINDOW_MS = 15 * 60_000;

export type VoicemailCallFacts = {
  readonly conversationId: string;
  readonly initiatorId: string;
  readonly mode: string;
  readonly status: string;
  readonly endReason: string | null;
  readonly answeredAt: Date | null;
  readonly startedAt: Date;
  readonly endedAt: Date | null;
  readonly voicemailMessageId: string | null;
};

export type VoicemailAttempt = {
  readonly call: VoicemailCallFacts | null;
  readonly conversationId: string;
  readonly conversationType: string | null;
  /** `User.id` de l'expéditeur, comparé à `CallSession.initiatorId`. */
  readonly senderUserId: string | null;
  readonly now: Date;
};

export type VoicemailRefusal =
  | 'unknown-call'
  | 'other-conversation'
  | 'not-direct'
  | 'not-the-caller'
  | 'call-not-ended'
  | 'call-answered'
  | 'too-late'
  | 'already-left';

const UNANSWERED_OUTCOMES: ReadonlySet<string> = new Set(['missed', 'rejected', 'failed']);

const OBJECT_ID = /^[0-9a-f]{24}$/i;

export const parseDeclaredVoicemailCallId = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return OBJECT_ID.test(trimmed) ? trimmed : null;
};

const outcomeOf = (call: VoicemailCallFacts): string | null =>
  buildCallSummary({ status: call.status, endReason: call.endReason })?.outcome ?? null;

/** `null` : la messagerie est admise ; sinon la raison du refus, journalisable. */
export const voicemailRefusal = (attempt: VoicemailAttempt): VoicemailRefusal | null => {
  const { call } = attempt;
  if (!call) return 'unknown-call';
  if (call.conversationId !== attempt.conversationId) return 'other-conversation';
  if (attempt.conversationType !== 'direct' || call.mode !== 'p2p') return 'not-direct';
  if (!attempt.senderUserId || call.initiatorId !== attempt.senderUserId) return 'not-the-caller';
  const outcome = outcomeOf(call);
  if (outcome === null) return 'call-not-ended';
  if (call.answeredAt !== null || !UNANSWERED_OUTCOMES.has(outcome)) return 'call-answered';
  const endedAt = call.endedAt ?? call.startedAt;
  if (attempt.now.getTime() - endedAt.getTime() > VOICEMAIL_ADMISSION_WINDOW_MS) return 'too-late';
  if (call.voicemailMessageId) return 'already-left';
  return null;
};

/** Une pièce est une messagerie ADMISE quand la liaison lui a gardé sa nature ET son appel. */
export const isAdmittedVoicemail = (piece: { readonly audioKind?: string | null; readonly voicemailCallId?: string | null }): boolean =>
  piece.audioKind === 'voicemail' && Boolean(piece.voicemailCallId);
