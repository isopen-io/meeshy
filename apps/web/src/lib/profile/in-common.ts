import { historyTimelineOf } from '@/lib/profile/pair-history';
import type { InCommon, InCommonCommunity, InCommonFriend, InCommonHistoryStep, InCommonMedia, InCommonPart } from '@/lib/api/in-common';

/**
 * **« EN COMMUN » EN VALEURS** (#19343) — miroir de `ProfileInCommonDigest.resolve`
 * (`packages/MeeshySDK/Sources/MeeshyUI/Profile/ProfileInCommonDigest.swift`) : ce que la Vitrine d'un autre montre,
 * décidé hors de la vue. Une partie ouverte donne son nombre et ses lignes ; une partie fermée ou absente ne donne
 * RIEN — ni carte verrouillée, ni nombre (#19674 : « une partie que le cercle commun n'ouvre pas ne se montre pas »).
 */

export type InCommonFigure = { readonly kind: 'conversations' | 'communities' | 'friends'; readonly count: number };

export type InCommonDigest = {
  readonly figures: readonly InCommonFigure[];
  readonly communities: readonly InCommonCommunity[];
  readonly communitiesTotal: number;
  readonly friends: readonly InCommonFriend[];
  readonly friendsTotal: number;
  readonly media: readonly InCommonMedia[];
  readonly mediaTotal: number;
  /** Où reprendre la lecture des médias, `null` quand tout est là. */
  readonly mediaCursor: string | null;
  /** Les étapes à relier, ou rien : une seule étape ne fait pas une frise. */
  readonly history: readonly InCommonHistoryStep[];
  /** Ni conversation, ni partie ouverte qui contienne quelque chose. */
  readonly isNothingInCommon: boolean;
};

const openRows = <T>(part: InCommonPart<T>): { readonly items: readonly T[]; readonly total: number } =>
  part?.state === 'open' ? { items: part.items, total: Math.max(part.total, part.items.length) } : { items: [], total: 0 };

/**
 * `null` tant que les conversations partagées OU la réponse ne sont pas connues : « Vous n'avez encore rien en
 * commun » ne se dit jamais sur une ignorance.
 */
export function inCommonDigestOf({ conversations, served }: { readonly conversations: number | null; readonly served: InCommon | null }): InCommonDigest | null {
  if (conversations === null || served === null) return null;
  const communities = openRows(served.communities);
  const friends = openRows(served.friends);
  const media = openRows(served.media);
  const candidates: readonly InCommonFigure[] = [
    { kind: 'conversations', count: conversations },
    { kind: 'communities', count: communities.total },
    { kind: 'friends', count: friends.total },
  ];
  return {
    figures: candidates.filter((figure) => figure.count > 0),
    communities: communities.items,
    communitiesTotal: communities.total,
    friends: friends.items,
    friendsTotal: friends.total,
    media: media.items,
    mediaTotal: media.total,
    mediaCursor: served.mediaCursor ?? null,
    history: historyTimelineOf(served.history ?? []),
    isNothingInCommon: conversations === 0 && communities.total === 0 && friends.total === 0 && media.total === 0,
  };
}

type QueryRead<T> = { readonly data: T | undefined; readonly isError: boolean };

const NOTHING_SERVED: InCommon = { communities: null, friends: null, media: null };

/**
 * Une lecture des conversations en échec reste INCONNUE, jamais zéro : une panne ne se lit pas comme « rien en
 * commun ». La réponse « en commun » en échec, elle, ne ferme que ses parties.
 */
export const inCommonDigestFrom = ({ shared, inCommon }: { readonly shared: QueryRead<readonly unknown[]>; readonly inCommon: QueryRead<InCommon> }): InCommonDigest | null =>
  inCommonDigestOf({ conversations: shared.data?.length ?? null, served: inCommon.data ?? (inCommon.isError ? NOTHING_SERVED : null) });

const firstName = (friend: InCommonFriend): string =>
  friend.displayName === null ? friend.username : (friend.displayName.split(' ').find((part) => part !== '') ?? friend.username);

/** « Mina, Kwame et 10 autres » : deux prénoms au plus, puis le reste en nombre (miroir de `friendLead`). */
export function friendLeadOf(friends: readonly InCommonFriend[], total: number): { readonly names: readonly string[]; readonly others: number } {
  const names = friends.slice(0, 2).map(firstName);
  return { names, others: Math.max(total - names.length, 0) };
}
