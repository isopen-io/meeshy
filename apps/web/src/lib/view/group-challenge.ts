import type { GroupChallengeOffer, GroupChallengeWeek } from '@/lib/api/game-group-challenge';
import type { Conversation } from '@/lib/api/types';
import type { GroupChallengeCatalogKey } from '@/lib/i18n-group-challenge-catalog';

/**
 * CE QUE LA SECTION « DÉFI DU GROUPE » MONTRE (#21069, chantier #17380) — la loi d'affichage, pure.
 *
 *  - On ne DEMANDE la semaine qu'à un membre inscrit, jeu visible, dans une conversation que la passerelle tient
 *    pour un groupe (`GROUP_CONVERSATION_TYPES` de `GroupChallengeService` : `group`, `public`). Le seuil de trois
 *    membres reste au serveur (`eligible`) : le client ne le recompte pas.
 *  - Le groupe n'a pas choisi ⇒ ses défis proposés ; il a choisi ⇒ ce défi, à la place des propositions — même
 *    si le groupe est passé sous trois membres depuis : un choix fait tient toute la semaine.
 */

const GROUP_TYPES: ReadonlySet<Conversation['type']> = new Set(['group', 'public']);

export function mayAskGroupChallenge(params: {
  readonly type: Conversation['type'];
  readonly signedIn: boolean;
  readonly gameHidden: boolean;
}): boolean {
  return params.signedIn && !params.gameHidden && GROUP_TYPES.has(params.type);
}

export type GroupChallengeView =
  | { readonly kind: 'none' }
  | { readonly kind: 'choose'; readonly proposals: readonly GroupChallengeOffer[] }
  | { readonly kind: 'chosen'; readonly chosen: GroupChallengeOffer };

export function groupChallengeView(week: GroupChallengeWeek | undefined): GroupChallengeView {
  if (week === undefined) return { kind: 'none' };
  if (week.chosen !== null) return { kind: 'chosen', chosen: week.chosen };
  if (!week.eligible || week.proposals.length === 0) return { kind: 'none' };
  return { kind: 'choose', proposals: week.proposals };
}

/** Le choix appliqué AVANT la réponse : le défi touché, avec les cibles que la semaine servie porte déjà. */
export function withChosen(week: GroupChallengeWeek, templateKey: string): GroupChallengeWeek {
  return { ...week, chosen: week.proposals.find((offer) => offer.key === templateKey) ?? week.chosen };
}

/**
 * Les raisons de `GROUP_CHALLENGE_REFUSALS` et les clés de `GROUP_CHALLENGE_TEMPLATES` (`@meeshy/shared`), recopiées
 * pour ne pas faire entrer zod et la loi des missions dans le morceau de la feuille : le témoin les confronte aux
 * deux sources, et rougit au premier écart.
 */
export const KNOWN_REFUSALS: readonly string[] = ['not-member', 'not-a-group', 'already-chosen', 'not-offered'];
export const NAMED_TEMPLATES: readonly string[] = ['group-messages', 'group-voice', 'group-reactions', 'group-prism'];

const REFUSALS: ReadonlySet<string> = new Set(KNOWN_REFUSALS);
const NAMED: ReadonlySet<string> = new Set(NAMED_TEMPLATES);

export const refusalKeyOf = (reason: string | undefined): GroupChallengeCatalogKey =>
  reason !== undefined && REFUSALS.has(reason)
    ? (`groupChallenge.refusal.${reason}` as GroupChallengeCatalogKey)
    : 'groupChallenge.refusal.generic';

/** Un défi qu'un serveur plus récent servirait, et que ce client ne connaît pas, garde un nom générique. */
export const templateNameKeyOf = (key: string): GroupChallengeCatalogKey =>
  NAMED.has(key) ? (`groupChallenge.template.${key}` as GroupChallengeCatalogKey) : 'groupChallenge.template.unknown';
