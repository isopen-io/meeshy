import * as usersEndpoints from '@meeshy/shared/api/endpoints/users';
import { parseRequestLevel, type RelationRequestLevel } from '@meeshy/shared/types/relation';

import { unwrap } from './client';
import type { DataSource } from './config';
import type { ApiResult, HttpTransport } from './http';

/**
 * **« EN COMMUN »** (#19343) — le client web de `GET /users/:id/in-common` (#19200), miroir de
 * `UserInCommonService` (`packages/MeeshySDK/Sources/MeeshySDK/Services/UserInCommonService.swift`).
 *
 * La passerelle juge CHAQUE partie par la loi d'accès (`packages/shared/utils/profile-in-common.ts`) : une partie
 * ouverte porte son total et ses lignes, une partie fermée ne porte que le cercle qui l'ouvrirait. Le décodeur garde
 * cette promesse côté client : une partie fermée perd tout nombre et toute ligne que la charge porterait par erreur,
 * et une partie absente (ancien serveur, amis derrière `IN_COMMON_FRIENDS_ENABLED`) vaut « non servie ».
 *
 * Hors de la famille `['conversations']`, comme `shared-conversations.ts` : une lecture portée par un SUJET.
 */

export type InCommonDeps = { readonly source: DataSource; readonly transport: HttpTransport };

/** Les lignes de communautés et d'amis : la rangée qui défile et la pile n'en montrent qu'une poignée. */
export const IN_COMMON_LIST_LIMIT = 12;
/** La première page de médias, une grille de trois colonnes sur quatre rangs. */
export const IN_COMMON_MEDIA_LIMIT = 12;
/** La même fenêtre que la fiche qui l'héberge (`PUBLIC_PROFILE_STALE_TIME`). */
export const IN_COMMON_STALE_TIME = 60_000;

export type InCommonCommunity = {
  readonly id: string;
  readonly identifier: string;
  readonly name: string;
  readonly avatar: string | null;
  readonly isPrivate: boolean;
  /** L'effectif actif (#19379) ; `null` sur un serveur qui ne le sert pas encore. */
  readonly memberCount: number | null;
};

export type InCommonFriend = { readonly id: string; readonly username: string; readonly displayName: string | null; readonly avatar: string | null };

export type InCommonMedia = {
  readonly id: string;
  readonly kind: 'image' | 'video';
  readonly conversationId: string;
  /** La vignette servie, ou le fichier d'une image ; `null` pour une vidéo sans vignette. */
  readonly src: string | null;
  readonly name: string;
};

export type InCommonLocked = { readonly state: 'locked'; readonly circle: string };
export type InCommonOpen<T> = { readonly state: 'open'; readonly total: number; readonly items: readonly T[] };
export type InCommonPart<T> = InCommonOpen<T> | InCommonLocked | null;

/** Une étape de « Notre histoire » (#19378), `at` en millisecondes. */
export type InCommonHistoryStep =
  | { readonly kind: 'first-message'; readonly at: number }
  | { readonly kind: 'level'; readonly level: RelationRequestLevel; readonly at: number }
  | { readonly kind: 'messages-milestone'; readonly count: number; readonly at: number };

export type InCommon = {
  readonly communities: InCommonPart<InCommonCommunity>;
  readonly friends: InCommonPart<InCommonFriend>;
  readonly media: InCommonPart<InCommonMedia>;
  /** La suite des médias partagés (#20539), quand le serveur en annonce une. */
  readonly mediaCursor?: string;
  /** Absente d'un serveur ou d'un cache qui ne la connaît pas, comme d'une histoire fermée : on ne dit pas qu'elle existe. */
  readonly history?: readonly InCommonHistoryStep[];
};

const NOTHING_SERVED: InCommon = { communities: null, friends: null, media: null };

type Raw = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);

const decodeCommunity = (row: Raw): InCommonCommunity | null => {
  const id = text(row.id);
  if (id === null) return null;
  return {
    id,
    identifier: text(row.identifier) ?? id,
    name: text(row.name) ?? '',
    avatar: text(row.avatar),
    isPrivate: row.isPrivate === true,
    memberCount: typeof row.memberCount === 'number' && Number.isFinite(row.memberCount) ? Math.max(0, Math.floor(row.memberCount)) : null,
  };
};

const decodeFriend = (row: Raw): InCommonFriend | null => {
  const id = text(row.id);
  const username = text(row.username);
  if (id === null || username === null) return null;
  return { id, username, displayName: text(row.displayName), avatar: text(row.avatar) };
};

const decodeMedia = (row: Raw): InCommonMedia | null => {
  const id = text(row.id);
  const conversationId = text(row.conversationId);
  if (id === null || conversationId === null) return null;
  if (row.kind === 'image') return { id, kind: 'image', conversationId, src: text(row.thumbnailUrl) ?? text(row.fileUrl), name: text(row.originalName) ?? '' };
  if (row.kind === 'video') return { id, kind: 'video', conversationId, src: text(row.thumbnailUrl), name: text(row.originalName) ?? '' };
  return null;
};

const decodeHistoryStep = (row: Raw): InCommonHistoryStep | null => {
  const at = typeof row.at === 'string' ? Date.parse(row.at) : Number.NaN;
  if (Number.isNaN(at)) return null;
  if (row.kind === 'first-message') return { kind: 'first-message', at };
  if (row.kind === 'level') {
    const level = parseRequestLevel(row.level);
    return level === null ? null : { kind: 'level', level, at };
  }
  if (row.kind !== 'messages-milestone' || count(row.count) === 0) return null;
  return { kind: 'messages-milestone', count: count(row.count), at };
};

const rowsOf = <T>(items: unknown, decode: (row: Raw) => T | null): readonly T[] =>
  Array.isArray(items) ? items.filter(isRecord).map(decode).filter((row): row is T => row !== null) : [];

const decodePart = <T>(raw: unknown, decode: (row: Raw) => T | null, totalOf: (part: Raw) => number): InCommonPart<T> => {
  if (!isRecord(raw)) return null;
  if (raw.state === 'locked') return { state: 'locked', circle: text(raw.circle) ?? '' };
  if (raw.state !== 'open') return null;
  return { state: 'open', total: totalOf(raw), items: rowsOf(raw.items, decode) };
};

const nextCursorOf = (raw: unknown): string | null => (isRecord(raw) && raw.state === 'open' && isRecord(raw.pagination) && raw.pagination.hasMore === true ? text(raw.pagination.nextCursor) : null);

const listTotal = (part: Raw): number => count(part.total);
const mediaTotal = (part: Raw): number => (isRecord(part.counts) ? Object.values(part.counts).reduce<number>((sum, value) => sum + count(value), 0) : 0);

export function decodeInCommon(raw: unknown): InCommon {
  if (!isRecord(raw) || !isRecord(raw.parts)) return NOTHING_SERVED;
  const { parts } = raw;
  const history = isRecord(parts.history) && parts.history.state === 'open' ? rowsOf(parts.history.items, decodeHistoryStep) : [];
  const mediaCursor = nextCursorOf(parts.media);
  return {
    communities: decodePart(parts.communities, decodeCommunity, listTotal),
    friends: decodePart(parts.friends, decodeFriend, listTotal),
    media: decodePart(parts.media, decodeMedia, mediaTotal),
    ...(mediaCursor === null ? {} : { mediaCursor }),
    ...(history.length === 0 ? {} : { history }),
  };
}

export const inCommonQueryKey = (userId: string) => ['profile', 'in-common', userId] as const;

export async function loadInCommon(params: InCommonDeps & { readonly userId: string; readonly signal?: AbortSignal }): Promise<ApiResult<InCommon>> {
  if (__FIXTURES__ && params.source === 'fixtures') return { ok: true, data: NOTHING_SERVED };
  const query = new URLSearchParams({
    parts: 'communities,friends,media,history',
    listLimit: String(IN_COMMON_LIST_LIMIT),
    limit: String(IN_COMMON_MEDIA_LIMIT),
  });
  const result = await params.transport.request<unknown>({
    method: 'GET',
    path: `${usersEndpoints.byIdInCommon(params.userId)}?${query.toString()}`,
    ...(params.signal !== undefined ? { signal: params.signal } : {}),
  });
  if (!result.ok) return result;
  return { ok: true, data: decodeInCommon(result.data) };
}

export function inCommonQueryOptions(deps: InCommonDeps & { readonly userId: string }) {
  return {
    queryKey: inCommonQueryKey(deps.userId),
    staleTime: IN_COMMON_STALE_TIME,
    retry: false,
    queryFn: ({ signal }: { readonly signal: AbortSignal }) => loadInCommon({ ...deps, signal }).then(unwrap),
  };
}
