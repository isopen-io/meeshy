/**
 * LE DÉLÉGUÉ `user` QU'UN DOUBLE PRISMA DOIT PORTER POUR QUE LA PORTE DE
 * CONSOMMATION RÉPONDE « AUCUN BLOCAGE » (#20717).
 *
 * `canUserConsumePost` lit la séparation par blocage depuis #20717 — trois
 * méthodes, selon le chemin :
 *
 * | chemin | méthode lue | par |
 * |---|---|---|
 * | verdict UNITAIRE | `user.findFirst` | `isBlockedBetween` (les deux sens en une requête) |
 * | chemin de LOT | `user.findMany` + `user.findUnique` | `getBlockedUserIdsAmong` |
 *
 * **Un double qui n'en sert qu'une partie casse l'autre chemin EN SILENCE**, et
 * la garde étant FERMÉE sur l'échec, le symptôme n'est pas une erreur de double
 * mais un refus d'accès : une route qui rend 404, un lot d'impressions
 * `recorded: 0`. C'est la leçon « un double PARTIEL perd en silence ce que le
 * module GAGNE » (cycle 93), et le lot #20717 l'a payée sur 33 suites — chacune
 * manquant une méthode DIFFÉRENTE.
 *
 * D'où un site unique : les trois méthodes ensemble, ou rien. Les ajouter une
 * par une est exactement ce qui a produit l'écart.
 */

/** « Personne n'est bloqué », le cas nominal de tout témoin qui ne parle pas de blocage. */
export const noBlockUserDelegate = () => ({
  /** `isBlockedBetween` : aucune ligne ⇒ aucun blocage dans l'un ou l'autre sens. */
  findFirst: async () => null,
  /** `getBlockedUserIdsAmong`, sens « qui, parmi ces candidats, m'a bloqué ? ». */
  findMany: async () => [] as unknown[],
  /** `getBlockedUserIdsAmong`, sens « qui ai-je bloqué ? ». */
  findUnique: async () => ({ blockedUserIds: [] as string[] }),
});

/**
 * LE DÉLÉGUÉ DE RÉACTION QU'UN DOUBLE DOIT PORTER DEPUIS #21495 ET #21501.
 *
 * La porte du RETRAIT d'une réaction pose une SECONDE question quand la
 * séparation est établie : « ce lecteur a-t-il réellement quelque chose à
 * défaire ? » (`reactionUndoGate.ts`). Elle est FERMÉE sur l'échec comme sa
 * voisine, donc un double sans délégué de réaction ne rend pas une erreur : il
 * rend un REFUS — `404 POST_NOT_FOUND` ou `COMMENT_NOT_FOUND` sur un témoin qui
 * ne parle pas de blocage.
 *
 * Le piège est le même que celui que `noBlockUserDelegate` documente, un cran
 * plus loin : **la séparation se lit d'abord**, donc un double dont le délégué
 * `user` est complet n'atteint JAMAIS cette lecture, et l'omission reste
 * invisible jusqu'au jour où un témoin pose un blocage. D'où ces deux-ci, à
 * portée de main dès qu'un témoin parle de retrait ET de blocage.
 */

/** « Ce lecteur a une réaction à défaire » — le cas d'un retrait qui retire vraiment. */
export const ownReactionDelegate = () => ({ findFirst: async () => ({ id: 'reaction-du-lecteur' }) });

/** « Ce lecteur n'a rien posé » — le cas que la porte refuse quand la séparation tient. */
export const noOwnReactionDelegate = () => ({ findFirst: async () => null });
