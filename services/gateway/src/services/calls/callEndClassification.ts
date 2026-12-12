/**
 * Classement d'une fin d'appel P2P en (statut, raison) — `CallService.endCall`.
 *
 * - Le critère « répondu » est `answeredAt`, posé une seule fois à la réponse
 *   SDP, jamais une liste de statuts (appel prod 6a47689d, 2026-07-03).
 * - Avant la réponse, une fin sans raison est `missed`, jamais `completed`
 *   (audit C3/C4, 2026-07-02).
 * - `reason` est une entrée client brute : seul un rapporteur qui n'est PAS
 *   l'initiateur fait tenir `rejected` (audit 2026-08-15). L'initiateur se
 *   reconnaît à sa ligne `CallParticipant` de rôle `initiator` — même espace
 *   d'identité que `participantId`, contrairement à `CallSession.initiatorId`.
 * - Un refus explicite garde le statut `rejected` : normalisé `missed`, il
 *   déclenchait une notification « appel manqué » pour un appel REFUSÉ.
 * - #23539 : un appelé qui a REJOINT (ligne active, hors `preJoinDecline`) et
 *   raccroche sans raison avant la réponse refuse l'appel — comme Android et
 *   les boutons Refuser. Appel DIRECT seulement : en groupe, le dernier qui
 *   raccroche ne refuse pas pour les invités jamais joints, qui l'ont manqué.
 */

import { CallEndReason, CallStatus, ParticipantRole } from '@meeshy/shared/prisma/client';

export type CallEndParticipantRow = {
  readonly participantId: string;
  readonly role: ParticipantRole;
  readonly leftAt: Date | null;
};

export type CallEndClassificationInput = {
  readonly resolvedReason: CallEndReason;
  readonly answeredAt: Date | null;
  readonly reporterParticipantId: string;
  readonly participants: ReadonlyArray<CallEndParticipantRow>;
  readonly preJoinDecline: boolean;
  readonly isDirectCall: boolean;
};

export type CallEndClassification = {
  readonly status: CallStatus;
  readonly endReason: CallEndReason;
};

const reporterIsInitiator = (input: CallEndClassificationInput): boolean => {
  const initiator = input.participants.find((p) => p.role === ParticipantRole.initiator);
  return !!initiator && initiator.participantId === input.reporterParticipantId;
};

const reporterIsJoinedCallee = (input: CallEndClassificationInput): boolean =>
  input.isDirectCall &&
  !input.preJoinDecline &&
  !reporterIsInitiator(input) &&
  input.participants.some((p) => p.participantId === input.reporterParticipantId && !p.leftAt);

const effectiveReason = (input: CallEndClassificationInput): CallEndReason => {
  if (reporterIsInitiator(input) && input.resolvedReason === CallEndReason.rejected) return CallEndReason.completed;
  return input.resolvedReason;
};

export const classifyCallEnd = (input: CallEndClassificationInput): CallEndClassification => {
  const reason = effectiveReason(input);
  if (input.answeredAt) return { status: CallStatus.ended, endReason: reason };
  if (reason === CallEndReason.rejected) return { status: CallStatus.rejected, endReason: reason };
  if (reason !== CallEndReason.completed) return { status: CallStatus.missed, endReason: reason };
  if (reporterIsJoinedCallee(input)) return { status: CallStatus.rejected, endReason: CallEndReason.rejected };
  return { status: CallStatus.missed, endReason: CallEndReason.missed };
};
