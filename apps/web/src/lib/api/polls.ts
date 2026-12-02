import type { QueryClient } from '@tanstack/react-query';
import * as conversationsEndpoints from '@meeshy/shared/api/endpoints/conversations';
import { POLL_ERROR_CODES } from '@meeshy/shared/types/poll-limits';
import type { PollOptionResult, PollResults, PollViewerResults } from '@meeshy/shared/types/poll';

import { canSendPlaintext } from '@/lib/end-to-end-regime-ledger';

import type { ApiResult, HttpRequest } from './http';

/**
 * LE SONDAGE DANS UN MESSAGE, CÔTÉ WEB (#12639) — les routes de la passerelle
 * (#12638, `routes/conversations/polls.ts`) et le cache de chaque sondage.
 *
 * Le message `poll` voyage comme tout message (sa question est son texte, le
 * Prisme la traduit) ; ses options et ses décomptes vivent sous
 * `pollQueryKey`, lus par `GET …/poll`, écrits par le geste du lecteur
 * (optimiste, rendu au refus) et par le temps réel (`poll:voted`,
 * `poll:closed`), qui n'apporte jamais le choix du lecteur : il reste le sien.
 *
 * Aucun validateur `zod` ici : le décodeur est écrit à la main, pour que le
 * chunk du sondage n'embarque pas le validateur classique.
 */

type Transport = { readonly request: <T>(request: HttpRequest) => Promise<ApiResult<T>> };

export const pollQueryKey = (conversationId: string, messageId: string) => ['polls', conversationId, messageId] as const;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string';
const isInstant = (value: unknown): value is string | null => value === null || typeof value === 'string';
const isTextList = (value: unknown): value is readonly string[] => Array.isArray(value) && value.every(isText);

function decodeOption(value: unknown): PollOptionResult | null {
  if (!isRecord(value) || !isText(value.id) || !isText(value.text) || typeof value.votes !== 'number') return null;
  const voters = value.voterParticipantIds;
  if (voters !== undefined && !isTextList(voters)) return null;
  return { id: value.id, text: value.text, votes: value.votes, ...(voters === undefined ? {} : { voterParticipantIds: voters }) };
}

/** La charge de la passerelle, ou `null`. Une diffusion n'a pas de `myOptionIds` : il est vide, jamais inventé. */
export function decodePollResults(value: unknown): PollViewerResults | null {
  if (!isRecord(value) || !Array.isArray(value.options)) return null;
  const { pollId, messageId, conversationId, question, multipleChoice, anonymous, closesAt, closedAt, totalVoters } = value;
  const options = value.options.map(decodeOption);
  const mine = value.myOptionIds ?? [];
  const valid =
    isText(pollId) && isText(messageId) && isText(conversationId) && isText(question) &&
    typeof multipleChoice === 'boolean' && typeof anonymous === 'boolean' &&
    isInstant(closesAt) && isInstant(closedAt) && typeof totalVoters === 'number' && isTextList(mine);
  if (!valid || options.some((option) => option === null)) return null;
  return {
    pollId, messageId, conversationId, question, multipleChoice, anonymous, closesAt, closedAt, totalVoters,
    options: options.filter((option): option is PollOptionResult => option !== null),
    myOptionIds: mine,
  };
}

export async function readPoll(params: { readonly transport: Transport; readonly conversationId: string; readonly messageId: string; readonly signal?: AbortSignal }): Promise<PollViewerResults | null> {
  const result = await params.transport.request<unknown>({
    method: 'GET',
    path: conversationsEndpoints.byIdMessagesByMessageIdPoll(params.conversationId, params.messageId),
    ...(params.signal === undefined ? {} : { signal: params.signal }),
  });
  if (!result.ok) throw new Error(result.error);
  return decodePollResults(result.data);
}

export function pollQueryOptions(params: { readonly transport: Transport; readonly conversationId: string; readonly messageId: string }) {
  return {
    queryKey: pollQueryKey(params.conversationId, params.messageId),
    queryFn: ({ signal }: { readonly signal?: AbortSignal }) => readPoll({ ...params, ...(signal === undefined ? {} : { signal }) }),
  };
}

/** Le décompte que le geste produit : la voix quitte l'ancien choix, rejoint le nouveau ; le votant se compte une fois. */
export function withMyChoice(results: PollViewerResults, optionIds: readonly string[]): PollViewerResults {
  const before = new Set(results.myOptionIds);
  const after = new Set(optionIds);
  const shift = (id: string): number => (after.has(id) ? 1 : 0) - (before.has(id) ? 1 : 0);
  const voted = (ids: ReadonlySet<string>): number => (ids.size > 0 ? 1 : 0);
  return {
    ...results,
    options: results.options.map((option) => ({ ...option, votes: Math.max(0, option.votes + shift(option.id)) })),
    totalVoters: Math.max(0, results.totalVoters + voted(after) - voted(before)),
    myOptionIds: results.options.map((option) => option.id).filter((id) => after.has(id)),
  };
}

export type PollVoteOutcome = 'done' | 'closed' | 'offline' | 'failed';

const sameChoice = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id, index) => id === b[index]);

/**
 * LE RETOUR ARRIÈRE d'un geste refusé : le cache encore tel que le geste l'a
 * posé revient entier ; un décompte poussé pendant le vol se garde, mais le
 * choix du lecteur y redevient celui d'avant — sauf si un geste plus récent
 * l'a changé depuis.
 */
function rolledBack(input: { readonly now: PollViewerResults | undefined; readonly placed: PollViewerResults; readonly before: PollViewerResults | undefined }): PollViewerResults | undefined {
  const { now, placed, before } = input;
  if (now === placed) return before;
  if (now === undefined || before === undefined || !sameChoice(now.myOptionIds, placed.myOptionIds)) return now;
  return { ...now, myOptionIds: before.myOptionIds };
}

/**
 * VOTER (#12639) — optimiste : le décompte bouge avant l'aller-retour ; la
 * réponse du serveur fait foi. Un refus ou une coupure REND le décompte
 * d'avant, mais seulement si le cache porte encore celui que le geste a posé :
 * un `poll:voted` reçu pendant le vol a dit plus juste que l'instantané.
 * Un choix vide RETIRE le vote.
 */
export async function performPollVote(params: {
  readonly queryClient: QueryClient;
  readonly transport: Transport;
  readonly conversationId: string;
  readonly messageId: string;
  readonly optionIds: readonly string[];
}): Promise<PollVoteOutcome> {
  const { queryClient, transport, conversationId, messageId, optionIds } = params;
  const key = pollQueryKey(conversationId, messageId);
  /* Une lecture en vol rendrait l'état d'AVANT le geste par-dessus le geste : elle s'annule d'abord. */
  await queryClient.cancelQueries({ queryKey: key });
  const before = queryClient.getQueryData<PollViewerResults>(key);
  /* CE QUE LE CACHE PORTE après le geste — `setQueryData` partage la structure : on compare à ce qu'il a rangé, jamais à l'objet remis. */
  const placed = before === undefined ? undefined : queryClient.setQueryData<PollViewerResults>(key, withMyChoice(before, optionIds));

  const path = conversationsEndpoints.byIdMessagesByMessageIdPollVote(conversationId, messageId);
  const request: HttpRequest = optionIds.length === 0 ? { method: 'DELETE', path } : { method: 'PUT', path, body: { optionIds } };
  const result = await transport.request<unknown>(request).catch(() => null);
  const served = result !== null && result.ok ? decodePollResults(result.data) : null;
  if (served !== null) {
    queryClient.setQueryData(key, served);
    return 'done';
  }
  if (placed !== undefined) queryClient.setQueryData<PollViewerResults>(key, (now) => rolledBack({ now, placed, before }));
  if (result === null || result.status === 0) return 'offline';
  if (!result.ok && result.code === POLL_ERROR_CODES.CLOSED) return 'closed';
  return 'failed';
}

/** `poll:voted` / `poll:closed` — les décomptes poussés ; le choix du lecteur reste le sien. Un sondage absent du cache n'est pas inventé. */
export function applyPollEvent(queryClient: QueryClient, payload: unknown): void {
  const pushed = decodePollResults(payload);
  if (pushed === null) return;
  const key = pollQueryKey(pushed.conversationId, pushed.messageId);
  const known = queryClient.getQueryData<PollViewerResults>(key);
  if (known === undefined) return;
  queryClient.setQueryData<PollViewerResults>(key, { ...pushed, myOptionIds: known.myOptionIds });
}

export type PollCreateDraft = {
  readonly question: string;
  readonly options: readonly string[];
  readonly multipleChoice: boolean;
  readonly anonymous: boolean;
  readonly clientMessageId: string;
};

export type PollCreateOutcome = 'sent' | 'refused' | 'offline';

/**
 * CRÉER UN SONDAGE — `POST /conversations/:id/polls`. Une conversation vue
 * chiffrée de bout en bout ne voit rien partir (#12949) : la passerelle le
 * refuserait (`POLL_E2EE_UNSUPPORTED`), et la question n'y part jamais en
 * clair. Le sondage rendu entre en cache : la bulle qui arrive par
 * `message:new` montre ses options sans aller-retour.
 */
export async function createPoll(params: {
  readonly queryClient: QueryClient;
  readonly transport: Transport;
  readonly conversationId: string;
  readonly request: PollCreateDraft;
}): Promise<PollCreateOutcome> {
  const { queryClient, transport, conversationId, request } = params;
  if (!canSendPlaintext({ conversationId })) return 'refused';
  const result = await transport.request<unknown>({ method: 'POST', path: conversationsEndpoints.byIdPolls(conversationId), body: request }).catch(() => null);
  if (result === null || (!result.ok && result.status === 0)) return 'offline';
  const poll = result.ok && isRecord(result.data) ? decodePollResults(result.data.poll) : null;
  if (poll === null) return 'refused';
  queryClient.setQueryData(pollQueryKey(poll.conversationId, poll.messageId), poll);
  return 'sent';
}

export type { PollResults, PollViewerResults };
