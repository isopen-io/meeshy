/**
 * LE SONDAGE DANS UN MESSAGE (#12638, décision porteur #11417).
 *
 * Un sondage est un message de type `poll` dont le texte est la QUESTION : la
 * question voyage, se traduit et s'aperçoit comme tout message. Ses options,
 * ses votes et son échéance vivent à côté, dans `Poll` / `PollVote`, clés par
 * `messageId` — le serveur seul les écrit.
 *
 * - de 2 à 10 options distinctes, choix unique ou multiple ;
 * - UN vote par membre (`PollVote` unique sur `(pollId, participantId)`),
 *   remplaçable et retirable tant que le sondage est ouvert ;
 * - un sondage ANONYME ne nomme jamais ses votants, à personne, auteur compris ;
 * - l'échéance passée ferme le sondage ; la fermeture s'annonce `poll:closed`.
 *
 * Chiffrement de bout en bout : refusé (`POLL_E2EE_UNSUPPORTED`, fail-closed).
 * Le serveur compterait des votes sur une question qu'il ne lit pas — la
 * décision est écrite dans `services/gateway/decisions/`.
 */
import { z } from 'zod';

import { POLL_LIMITS } from './poll-limits.js';

export { POLL_ERROR_CODES, POLL_LIMITS, type PollErrorCode } from './poll-limits.js';

const pollText = (max: number) => z.string().trim().min(1).max(max);

const distinctTexts = (texts: readonly string[]): boolean =>
  new Set(texts.map((text) => text.toLocaleLowerCase())).size === texts.length;

export const pollCreateRequestSchema = z
  .object({
    question: pollText(POLL_LIMITS.questionMaxLength),
    options: z
      .array(pollText(POLL_LIMITS.optionMaxLength))
      .min(POLL_LIMITS.minOptions)
      .max(POLL_LIMITS.maxOptions)
      .refine(distinctTexts, { message: 'poll options must be distinct' }),
    multipleChoice: z.boolean().default(false),
    anonymous: z.boolean().default(false),
    closesAt: z.iso.datetime({ offset: true }).optional(),
    clientMessageId: z.string().optional(),
    originalLanguage: z.string().min(2).max(10).optional(),
  })
  .strict();

export type PollCreateRequest = z.infer<typeof pollCreateRequestSchema>;

export const pollVoteRequestSchema = z
  .object({
    optionIds: z.array(z.string().min(1).max(16)).min(1).max(POLL_LIMITS.maxOptions),
  })
  .strict();

export type PollVoteRequest = z.infer<typeof pollVoteRequestSchema>;

export type PollOption = { readonly id: string; readonly text: string };

export type PollRecord = {
  readonly id: string;
  readonly conversationId: string;
  readonly messageId: string;
  readonly creatorParticipantId: string;
  readonly question: string;
  readonly options: readonly PollOption[];
  readonly multipleChoice: boolean;
  readonly anonymous: boolean;
  readonly closesAt: Date | null;
  readonly closedAt: Date | null;
};

export type PollVoteRecord = { readonly participantId: string; readonly optionIds: readonly string[] };

export type PollOptionResult = {
  readonly id: string;
  readonly text: string;
  readonly votes: number;
  /** Absent d'un sondage anonyme : la clé n'existe pas, elle n'est pas vide. */
  readonly voterParticipantIds?: readonly string[];
};

export type PollResults = {
  readonly pollId: string;
  readonly messageId: string;
  readonly conversationId: string;
  readonly question: string;
  readonly multipleChoice: boolean;
  readonly anonymous: boolean;
  readonly closesAt: string | null;
  readonly closedAt: string | null;
  readonly totalVoters: number;
  readonly options: readonly PollOptionResult[];
};

export type PollViewerResults = PollResults & { readonly myOptionIds: readonly string[] };

/** `poll:voted` — la room de la conversation : les décomptes après le geste, jamais « qui vient de voter » d'un anonyme. */
export type PollVotedEventData = PollResults;

/** `poll:closed` — la room de la conversation : les décomptes définitifs. */
export type PollClosedEventData = PollResults;

/** Les identifiants d'options sont des rangs stables : `o1` … `o10`. */
export const pollOptionsFrom = (texts: readonly string[]): readonly PollOption[] =>
  texts.map((text, index) => ({ id: `o${index + 1}`, text: text.trim() }));

export const pollIsClosed = (poll: Pick<PollRecord, 'closesAt' | 'closedAt'>, now: Date): boolean =>
  poll.closedAt !== null || (poll.closesAt !== null && poll.closesAt.getTime() <= now.getTime());

export type PollChoiceAdmission =
  | { readonly ok: true; readonly optionIds: readonly string[] }
  | { readonly ok: false };

/** Un choix existe, sans doublon, et unique si le sondage l'est. Rendu dans l'ordre des options. */
export function admitPollChoice(
  poll: Pick<PollRecord, 'options' | 'multipleChoice'>,
  optionIds: readonly string[],
): PollChoiceAdmission {
  const wanted = new Set(optionIds);
  const known = poll.options.map((option) => option.id);
  const allKnown = optionIds.every((id) => known.includes(id));
  if (!allKnown || wanted.size !== optionIds.length || wanted.size === 0) return { ok: false };
  if (!poll.multipleChoice && wanted.size > 1) return { ok: false };
  return { ok: true, optionIds: known.filter((id) => wanted.has(id)) };
}

/**
 * Une voix par membre, quoi que la base ait gardé : deux écritures simultanées peuvent laisser deux lignes
 * tant que l'index unique `PollVote(pollId, participantId)` n'est pas posé — la dernière ligne gagne.
 */
function oneVotePerParticipant(rows: readonly PollVoteRecord[]): readonly PollVoteRecord[] {
  return [...new Map(rows.map((row) => [row.participantId, row] as const)).values()];
}

export function tallyPoll(poll: PollRecord, rows: readonly PollVoteRecord[]): PollResults {
  const votes = oneVotePerParticipant(rows);
  const options = poll.options.map((option) => {
    const voters = votes.filter((vote) => vote.optionIds.includes(option.id)).map((vote) => vote.participantId);
    return {
      id: option.id,
      text: option.text,
      votes: voters.length,
      ...(poll.anonymous ? {} : { voterParticipantIds: voters }),
    };
  });
  return {
    pollId: poll.id,
    messageId: poll.messageId,
    conversationId: poll.conversationId,
    question: poll.question,
    multipleChoice: poll.multipleChoice,
    anonymous: poll.anonymous,
    closesAt: poll.closesAt?.toISOString() ?? null,
    closedAt: poll.closedAt?.toISOString() ?? null,
    totalVoters: votes.filter((vote) => vote.optionIds.length > 0).length,
    options,
  };
}

/** Le lecteur retrouve SON choix, même dans un sondage anonyme : c'est le sien. */
export function pollResultsForViewer(
  poll: PollRecord,
  votes: readonly PollVoteRecord[],
  viewerParticipantId: string,
): PollViewerResults {
  const mine = oneVotePerParticipant(votes).find((vote) => vote.participantId === viewerParticipantId);
  return { ...tallyPoll(poll, votes), myOptionIds: mine?.optionIds ?? [] };
}
