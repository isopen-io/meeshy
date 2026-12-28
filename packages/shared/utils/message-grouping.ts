/**
 * LA RUPTURE DU REGROUPEMENT — le site UNIQUE de la loi (#25144, décision
 * porteur 2026-12-20 : « un silence de 3 minutes rompt le regroupement »).
 *
 * Deux messages voisins forment UNE suite quand TOUT ceci tient :
 *   1. aucun des deux n'est un avis SYSTÈME — un avis n'est pas une prise de
 *      parole : il porte l'arrivant pour auteur (`join-notice.ts`), et décider
 *      sur le seul `senderId` repliait la première vraie bulle d'un nouveau
 *      venu dans la suite de sa propre annonce ;
 *   2. même auteur IDENTIFIÉ — deux expéditeurs sans identifiant ne sont pas
 *      la même personne ;
 *   3. même JOUR du calendrier du lecteur — une suite ne traverse jamais minuit ;
 *   4. moins de `GROUP_SILENCE_WINDOW_MS` depuis le message PRÉCÉDENT — la
 *      fenêtre se mesure de voisin à voisin, jamais depuis la tête : une suite
 *      de messages espacés de deux minutes reste UNE suite, quelle que soit sa
 *      durée totale. À 180 000 ms pile, le silence rompt (borne exclue).
 *
 * Un écart NÉGATIF (l'horloge du téléphone devance celle du serveur : un envoi
 * en attente, daté localement, suit un message daté par le serveur) ne rompt
 * pas : c'est un décalage d'horloge, pas un silence — à toute amplitude, même
 * au-delà de la fenêtre (-200 s ne rompt pas davantage que -5 s).
 *
 * L'écart se compare en millisecondes ENTIÈRES (`atMs` en est une). Un miroir dont
 * l'horloge porte des fractions de milliseconde — le `Date` d'iOS — l'arrondit
 * d'abord : sans quoi 179 999,6 ms tiendrait là où 180 000 ms rompt.
 *
 * Le calendrier (« même jour ») est celui du LECTEUR : chaque plateforme le
 * pose avec le sien (`Calendar` iOS, `ZoneId` Android, fuseau du navigateur).
 * Ici, il se dit par un décalage UTC en minutes, `dayOffsetMinutes` — entier ou non
 * (+330 pour l'Inde, +345 pour le Népal), tant que le calendrier n'a pas d'heure d'été.
 *
 * Miroirs — toute évolution touche les TROIS plateformes :
 *   - iOS : `MessageDayGrouping.isGroupHead` / `isGroupTail`
 *     (`apps/ios/Meeshy/Features/Main/Views/Bubble/MessageDayGrouping.swift`) ;
 *   - Android : `MessageGroupingLaw` (`:core:model`, `reading/grouping/`),
 *     lue par `MessageGrouping.positions` ;
 *   - web : `continues` (`apps/web/src/lib/grouping.ts`) et la Rivière
 *     (`river-lanes.ts`), qui l'appellent.
 * Vecteurs communs : `fixtures/reading-modes/message-grouping.vectors.json`.
 */

/** Le silence qui rompt une suite : trois minutes. */
export const GROUP_SILENCE_WINDOW_MS = 3 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Ce que la loi lit d'un message : qui parle, si c'est un avis, et quand. */
export type GroupingTurn = {
  /** `''` : expéditeur inconnu — jamais la même personne qu'un autre. */
  readonly senderId: string;
  readonly isSystem?: boolean;
  /** Millisecondes depuis l'époque Unix. */
  readonly atMs: number;
};

/** Le numéro du jour du calendrier du lecteur, décalé de `dayOffsetMinutes` par rapport à UTC. */
export const dayIndexAt = (atMs: number, dayOffsetMinutes: number): number =>
  Math.floor((atMs + dayOffsetMinutes * 60 * 1000) / DAY_MS);

/**
 * Le JOUR étant déjà tranché par le calendrier de la plateforme (iOS `Calendar`,
 * Android `ZoneId`, web `Intl`) : deux messages voisins appartiennent-ils à la
 * même suite ? (`earlier` précède `later`.) Les trois autres conditions de la
 * loi — avis système, auteur identifié, silence — vivent ICI et nulle part ailleurs.
 */
export const continuesWithinDay = (earlier: GroupingTurn, later: GroupingTurn): boolean => {
  if (earlier.isSystem === true || later.isSystem === true) return false;
  if (earlier.senderId === '' || earlier.senderId !== later.senderId) return false;
  return later.atMs - earlier.atMs < GROUP_SILENCE_WINDOW_MS;
};

/** La loi ENTIÈRE, le jour se lisant par un décalage UTC (la Rivière, les vecteurs). */
export const continuesGroup = (earlier: GroupingTurn, later: GroupingTurn, dayOffsetMinutes = 0): boolean =>
  dayIndexAt(earlier.atMs, dayOffsetMinutes) === dayIndexAt(later.atMs, dayOffsetMinutes) && continuesWithinDay(earlier, later);

/** Pour chaque message d'un fil (du plus ancien au plus récent) : ouvre-t-il une suite, la ferme-t-il ? */
export const groupBoundaries = (
  turns: readonly GroupingTurn[],
  dayOffsetMinutes = 0,
): { readonly heads: readonly boolean[]; readonly tails: readonly boolean[] } => {
  const continuesAt = (index: number): boolean => {
    const [earlier, later] = [turns[index], turns[index + 1]];
    return earlier !== undefined && later !== undefined && continuesGroup(earlier, later, dayOffsetMinutes);
  };
  return {
    heads: turns.map((_, index) => index === 0 || !continuesAt(index - 1)),
    tails: turns.map((_, index) => !continuesAt(index)),
  };
};
