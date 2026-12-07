import { RELATION_LEVELS, type RelationLevel, type RelationRequestLevel } from '@meeshy/shared/types/relation';

import type { RelationLink } from '@/lib/api/relations';

/**
 * **CE QUI M'ATTEND DANS MES CERCLES, SUR LE BOUTON AMIS** (#22738) — pur, sans écran. La pastille de coin du
 * bouton montre l'icône du niveau qui m'attend :
 *
 * - une demande reçue en attente signale le cran qu'elle vise (`targetLevel`, absent = Ami) ;
 * - un lien éligible au Proche ou au Sang (`eligibleFor`) signale ce cran, sauf si la passerelle ferme la montée
 *   (`canRaise` servi faux) ou si le lien y est déjà ;
 * - une promotion en Connaissance non lue (`relation_acquaintance`) signale Connaissance.
 *
 * La liste va du niveau le plus élevé au plus bas, une fois chacun. Plusieurs niveaux : la pastille en montre un
 * par tour (`FRIENDS_DOOR_ROTATION_MS`). Aucun : aucune pastille.
 */

export const FRIENDS_DOOR_LEVELS = ['BLOOD', 'CLOSE', 'FRIEND', 'ACQUAINTANCE'] as const satisfies readonly RelationLevel[];

export type FriendsDoorLevel = (typeof FRIENDS_DOOR_LEVELS)[number];

export const FRIENDS_DOOR_ROTATION_MS = 3000;

export type FriendsDoorRequest = { readonly targetLevel?: Exclude<RelationRequestLevel, 'FRIEND'> };

export type FriendsDoorSource = {
  readonly requests: readonly FriendsDoorRequest[];
  readonly links: readonly Pick<RelationLink, 'effectiveLevel' | 'eligibleFor' | 'canRaise'>[];
  readonly unreadAcquaintances: number;
};

const rank = (level: RelationLevel): number => RELATION_LEVELS.indexOf(level);

const levelOfLink = (link: FriendsDoorSource['links'][number]): readonly FriendsDoorLevel[] =>
  link.eligibleFor === null || link.canRaise === false || rank(link.eligibleFor) <= rank(link.effectiveLevel) ? [] : [link.eligibleFor];

export function friendsDoorSignals(source: FriendsDoorSource): readonly FriendsDoorLevel[] {
  const raised: readonly FriendsDoorLevel[] = [
    ...source.requests.map((request) => request.targetLevel ?? 'FRIEND'),
    ...source.links.flatMap(levelOfLink),
    ...(source.unreadAcquaintances > 0 ? (['ACQUAINTANCE'] as const) : []),
  ];
  return FRIENDS_DOOR_LEVELS.filter((level) => raised.includes(level));
}

/** Le niveau que la pastille montre au tour `turn` (un tour toutes les `FRIENDS_DOOR_ROTATION_MS`). */
export function friendsDoorSignalAt(signals: readonly FriendsDoorLevel[], turn: number): FriendsDoorLevel | null {
  if (signals.length === 0) return null;
  const whole = Number.isFinite(turn) && turn > 0 ? Math.trunc(turn) : 0;
  return signals[whole % signals.length] ?? null;
}
