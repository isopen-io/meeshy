import * as z from 'zod/mini';
import * as directoryEndpoints from '@meeshy/shared/api/endpoints/directory';
import type {
  FriendSuggestion,
  FriendSuggestionReason,
  FriendSuggestionReasonKind,
  FriendSuggestionsResponse,
} from '@meeshy/shared/types/friend-suggestions';

import { unwrap } from './client';
import type { FriendRequestsDeps, PersonSummary } from './friend-requests';
import { FRIENDS_QUERY_PREFIX, FRIENDS_STALE_TIME } from './friends-keys';
import type { ApiResult } from './http';

/**
 * **LE PORT DES SUGGESTIONS D'AMIS DU JOUR** (#21316) — `GET
 * directory/suggestions`, `POST directory/suggestions/:userId/dismiss`.
 *
 * Le contrat est `@meeshy/shared/types/friend-suggestions` : ses TYPES sont
 * importés, jamais recopiés. Ses schémas et `primarySuggestionReason` ne le
 * sont pas — ce module partagé importe `zod` classique, que le web ne tire
 * jamais à l'exécution (`no-classic-zod.test.ts`). Le décodeur d'ici est donc
 * écrit en `zod/mini`, TYPÉ par le contrat (une raison ajoutée au contrat et
 * absente d'ici ne compile plus) et confronté à lui par
 * `friend-suggestions.test.ts`.
 *
 * **Tolérant là où le contrat est strict** : une raison d'un `kind` inconnu
 * (un serveur plus récent que ce client) est écartée, la personne reste ; une
 * personne illisible est écartée, jamais toutes. Aucune présence n'entre dans
 * le cache persisté : la projection ne garde que les champs du contrat.
 */

export type { FriendSuggestion, FriendSuggestionReason, FriendSuggestionsResponse };

/** De la raison la plus forte à la plus faible — l'ordre de `FRIEND_SUGGESTION_REASON_KINDS`. */
export const SUGGESTION_REASON_STRENGTH = [
  'in-your-contacts',
  'has-you-in-contacts',
  'mutual-friends',
  'in-a-friends-contacts',
  'shared-community',
  'shared-language',
] as const satisfies readonly FriendSuggestionReasonKind[];

type CoversEveryKind = Exclude<FriendSuggestionReasonKind, (typeof SUGGESTION_REASON_STRENGTH)[number]> extends never ? true : never;
export const SUGGESTION_REASONS_COVER_CONTRACT: CoversEveryKind = true;

/** La raison à AFFICHER quand il n'y a de place que pour une : la plus forte. */
export function primaryReasonOf(reasons: readonly FriendSuggestionReason[]): FriendSuggestionReason | null {
  const strength = (reason: FriendSuggestionReason): number => SUGGESTION_REASON_STRENGTH.indexOf(reason.kind);
  return [...reasons].sort((left, right) => strength(left) - strength(right))[0] ?? null;
}

const positiveCount = z.number().check(z.int(), z.positive());

const WireReason = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('in-your-contacts') }),
  z.object({ kind: z.literal('has-you-in-contacts') }),
  z.object({ kind: z.literal('mutual-friends'), count: positiveCount }),
  z.object({ kind: z.literal('in-a-friends-contacts'), count: positiveCount }),
  z.object({ kind: z.literal('shared-community'), count: positiveCount, communityName: z.nullable(z.string()) }),
  z.object({ kind: z.literal('shared-language'), languages: z.array(z.string()).check(z.minLength(1)) }),
]);

export function decodeSuggestionReason(raw: unknown): FriendSuggestionReason | null {
  const parsed = WireReason.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

const WireSuggestion = z.object({
  id: z.string().check(z.minLength(1)),
  username: z.string(),
  displayName: z.string(),
  avatarUrl: z.nullable(z.string()),
  reasons: z.array(z.unknown()),
});

export function decodeFriendSuggestion(raw: unknown): FriendSuggestion | null {
  const parsed = WireSuggestion.safeParse(raw);
  if (!parsed.success) return null;
  const { id, username, displayName, avatarUrl, reasons } = parsed.data;
  return {
    id,
    username,
    displayName,
    avatarUrl: avatarUrl === null || avatarUrl.trim() === '' ? null : avatarUrl,
    reasons: reasons.flatMap((reason) => {
      const known = decodeSuggestionReason(reason);
      return known === null ? [] : [known];
    }),
  };
}

const WireResponse = z.object({
  day: z.string(),
  dailyLimit: z.number(),
  refreshesAt: z.string(),
  suggestions: z.array(z.unknown()),
});

export function decodeFriendSuggestions(raw: unknown): FriendSuggestionsResponse | null {
  const parsed = WireResponse.safeParse(raw);
  if (!parsed.success) return null;
  const { day, dailyLimit, refreshesAt, suggestions } = parsed.data;
  return {
    day,
    dailyLimit,
    refreshesAt,
    suggestions: suggestions.flatMap((row) => {
      const suggestion = decodeFriendSuggestion(row);
      return suggestion === null ? [] : [suggestion];
    }),
  };
}

/** La personne d'une suggestion, sous la forme que les gestes d'amitié et les lignes de l'écran prennent. */
export const personOfSuggestion = (suggestion: FriendSuggestion): PersonSummary => ({
  id: suggestion.id,
  username: suggestion.username,
  displayName: suggestion.displayName.trim() === '' ? null : suggestion.displayName,
  avatar: suggestion.avatarUrl,
});

/**
 * LES DEUX ADRESSES, EN ATTENDANT LE CATALOGUE — `directory.suggestions` et
 * `directory.suggestionsByUserIdDismiss` n'y sont pas encore générées (la
 * route s'écrit en parallèle, #21314). Elles se dérivent du groupe `directory`
 * du catalogue, jamais d'une adresse écrite en dur ; elles se remplacent par
 * les deux entrées générées dès qu'elles existent.
 */
const DIRECTORY_BASE = directoryEndpoints.people.slice(0, -'people'.length);
export const suggestionsPath = `${DIRECTORY_BASE}suggestions`;
export const suggestionDismissPath = (userId: string): string => `${suggestionsPath}/${encodeURIComponent(userId)}/dismiss`;

export const FRIEND_SUGGESTIONS_QUERY_KEY = [...FRIENDS_QUERY_PREFIX, 'suggestions'] as const;

export async function loadFriendSuggestions(
  params: FriendRequestsDeps & { readonly signal?: AbortSignal },
): Promise<ApiResult<FriendSuggestionsResponse>> {
  if (__FIXTURES__ && params.source === 'fixtures') {
    const { fixtureFriendSuggestions } = await import('./fixtures-friend-suggestions');
    return { ok: true, data: fixtureFriendSuggestions() };
  }
  const result = await params.transport.request<unknown>({
    method: 'GET',
    path: suggestionsPath,
    ...(params.signal === undefined ? {} : { signal: params.signal }),
  });
  if (!result.ok) return result;
  const decoded = decodeFriendSuggestions(result.data);
  return decoded === null ? { ok: false, status: 0, error: 'Suggestions illisibles' } : { ok: true, data: decoded };
}

export async function dismissFriendSuggestion(deps: FriendRequestsDeps, userId: string): Promise<ApiResult<null>> {
  if (__FIXTURES__ && deps.source === 'fixtures') {
    const { fixtureDismissFriendSuggestion } = await import('./fixtures-friend-suggestions');
    return fixtureDismissFriendSuggestion(userId);
  }
  const result = await deps.transport.request<unknown>({ method: 'POST', path: suggestionDismissPath(userId) });
  return result.ok ? { ok: true, data: null } : result;
}

/**
 * La sélection est stable toute la journée : la fenêtre de la famille
 * `['friends']` suffit, et `friend-request:*` l'invalide avec elle
 * (`socket.ts`) — une personne dont la demande vient d'arriver quitte les
 * suggestions sans attendre.
 */
export function friendSuggestionsQueryOptions(deps: FriendRequestsDeps) {
  return {
    queryKey: FRIEND_SUGGESTIONS_QUERY_KEY,
    staleTime: FRIENDS_STALE_TIME,
    queryFn: async ({ signal }: { readonly signal?: AbortSignal }) =>
      unwrap(await loadFriendSuggestions({ ...deps, ...(signal === undefined ? {} : { signal }) })),
  };
}
