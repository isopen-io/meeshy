import * as meEndpoints from '@meeshy/shared/api/endpoints/me';

import { unwrap } from './client';
import type { ConversationsDeps } from './conversations';
import { isBool, isInt, isRec, isText } from './game-guards';
import type { ApiResult } from './http';

/**
 * LE DÉFI DE GROUPE, CÔTÉ WEB (#21069, client de #21062, chantier #17380) — la semaine d'un groupe :
 * les trois défis proposés et celui que le groupe a choisi. La loi (tirage, cibles, refus) vit dans
 * `@meeshy/shared/utils/game/group-challenge` et la passerelle l'applique ; ce port ne fait que lire et
 * écrire, sous garde.
 *
 * Ce qui se sert ne nomme ni ne date personne : ni qui a choisi, ni quand.
 */

export type GroupChallengeOffer = { readonly key: string; readonly partTarget: number; readonly commonTarget: number };

/**
 * L'avancée du défi retenu (#21154, servie depuis #21145) : le total du groupe, MA part, la cible commune, fini ou
 * non, et le signe d'un contributeur d'un défi fini. Ni part d'autrui, ni classement, ni heure.
 */
export type GroupChallengeProgress = {
  readonly total: number;
  readonly mine: number;
  readonly commonTarget: number;
  readonly done: boolean;
  readonly sign: boolean;
};

export type GroupChallengeWeek = {
  readonly weekKey: string;
  readonly eligible: boolean;
  readonly proposals: readonly GroupChallengeOffer[];
  readonly chosen: GroupChallengeOffer | null;
  /** `null` sans défi retenu, d'une passerelle d'avant #21145, ou illisible : l'avancée seule s'efface. */
  readonly progress: GroupChallengeProgress | null;
};

const offerOf = (raw: unknown): GroupChallengeOffer | null =>
  isRec(raw) && isText(raw['key']) && isInt(raw['partTarget']) && isInt(raw['commonTarget'])
    ? { key: raw['key'], partTarget: raw['partTarget'], commonTarget: raw['commonTarget'] }
    : null;

const progressOf = (raw: unknown): GroupChallengeProgress | null =>
  isRec(raw) && isInt(raw['total']) && isInt(raw['mine']) && isInt(raw['commonTarget']) && isBool(raw['done']) && isBool(raw['sign'])
    ? { total: raw['total'], mine: raw['mine'], commonTarget: raw['commonTarget'], done: raw['done'], sign: raw['sign'] }
    : null;

/** Une proposition illisible est ÉCARTÉE ; une avancée illisible est ABSENTE ; une semaine sans clé, sans drapeau ou au choix illisible est illisible. */
export function decodeGroupChallengeWeek(raw: unknown): GroupChallengeWeek | null {
  if (!isRec(raw) || !isText(raw['weekKey']) || !isBool(raw['eligible'])) return null;
  const chosen = raw['chosen'] === null || raw['chosen'] === undefined ? null : offerOf(raw['chosen']);
  if (chosen === null && raw['chosen'] !== null && raw['chosen'] !== undefined) return null;
  const proposals = Array.isArray(raw['proposals'])
    ? raw['proposals'].flatMap((entry: unknown) => {
        const offer = offerOf(entry);
        return offer === null ? [] : [offer];
      })
    : [];
  return { weekKey: raw['weekKey'], eligible: raw['eligible'], proposals, chosen, progress: progressOf(raw['progress']) };
}

const unreadable = { ok: false, status: 502, error: 'La réponse du jeu est illisible — défi de groupe', code: 'MALFORMED_PAYLOAD' } as const;

const decoded = (result: ApiResult<unknown>): ApiResult<GroupChallengeWeek> => {
  if (!result.ok) return result;
  const week = decodeGroupChallengeWeek(result.data);
  return week === null ? unreadable : { ok: true, data: week };
};

/** Le banc de recette : un groupe sans défi proposé, aucun réseau. */
const FIXTURE_WEEK: GroupChallengeWeek = { weekKey: '1970-01-05', eligible: false, proposals: [], chosen: null, progress: null };

export async function loadGroupChallengeWeek(
  params: ConversationsDeps & { readonly conversationId: string; readonly signal?: AbortSignal },
): Promise<ApiResult<GroupChallengeWeek>> {
  if (__FIXTURES__ && params.source === 'fixtures') return { ok: true, data: FIXTURE_WEEK };
  return decoded(
    await params.transport.request<unknown>({
      method: 'GET',
      path: meEndpoints.gameGroupChallengesByConversationId(params.conversationId),
      ...(params.signal === undefined ? {} : { signal: params.signal }),
    }),
  );
}

export async function chooseGroupChallenge(
  params: ConversationsDeps & { readonly conversationId: string; readonly templateKey: string; readonly requestId: string },
): Promise<ApiResult<GroupChallengeWeek>> {
  return decoded(
    await params.transport.request<unknown>({
      method: 'POST',
      path: meEndpoints.gameGroupChallengesByConversationIdChoose(params.conversationId),
      body: { requestId: params.requestId, templateKey: params.templateKey },
    }),
  );
}

/** Une clé HORS de `['conversations', …]`, comme les statistiques : la liste ne la purge pas. */
export const GROUP_CHALLENGE_QUERY_ROOT = ['game-group-challenge'] as const;

export const groupChallengeWeekQueryKey = (conversationId: string) => [...GROUP_CHALLENGE_QUERY_ROOT, conversationId] as const;

/** Un défi change au plus une fois par semaine : une minute avant de revalider suffit. */
export const GROUP_CHALLENGE_STALE_TIME = 60_000;

export function groupChallengeWeekQueryOptions(deps: ConversationsDeps, conversationId: string) {
  return {
    queryKey: groupChallengeWeekQueryKey(conversationId),
    staleTime: GROUP_CHALLENGE_STALE_TIME,
    queryFn: async ({ signal }: { readonly signal?: AbortSignal }) =>
      unwrap(await loadGroupChallengeWeek({ ...deps, conversationId, ...(signal === undefined ? {} : { signal }) })),
  };
}
