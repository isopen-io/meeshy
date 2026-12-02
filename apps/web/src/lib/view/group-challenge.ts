import type { GroupChallengeOffer, GroupChallengeProgress, GroupChallengeWeek } from '@/lib/api/game-group-challenge';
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
 *  - Le défi choisi porte son avancée (#21154) : le groupe et MA part, chacun contre sa cible ; fini, le signe ne
 *    va qu'à qui a contribué. Aucune part d'autrui n'est servie, donc aucune ne peut se montrer.
 */

const GROUP_TYPES: ReadonlySet<Conversation['type']> = new Set(['group', 'public']);

export function mayAskGroupChallenge(params: {
  readonly type: Conversation['type'];
  readonly signedIn: boolean;
  readonly gameHidden: boolean;
}): boolean {
  return params.signedIn && !params.gameHidden && GROUP_TYPES.has(params.type);
}

export type GroupChallengeProgressView = {
  readonly total: number;
  readonly commonTarget: number;
  readonly mine: number;
  readonly partTarget: number;
  /** La part remplie de la barre commune, entre 0 et 1. */
  readonly ratio: number;
  readonly done: boolean;
  /** Le signe d'un contributeur, et seulement d'un défi fini. */
  readonly sign: boolean;
};

export function groupChallengeProgressView(progress: GroupChallengeProgress, partTarget: number): GroupChallengeProgressView {
  const ratio = progress.commonTarget > 0 ? Math.min(1, progress.total / progress.commonTarget) : progress.done ? 1 : 0;
  return {
    total: progress.total,
    commonTarget: progress.commonTarget,
    mine: progress.mine,
    partTarget,
    ratio,
    done: progress.done,
    sign: progress.done && progress.sign,
  };
}

export type GroupChallengeView =
  | { readonly kind: 'none' }
  | { readonly kind: 'choose'; readonly proposals: readonly GroupChallengeOffer[] }
  | { readonly kind: 'chosen'; readonly chosen: GroupChallengeOffer; readonly progress: GroupChallengeProgressView | null };

export function groupChallengeView(week: GroupChallengeWeek | undefined): GroupChallengeView {
  if (week === undefined) return { kind: 'none' };
  if (week.chosen !== null) {
    const progress = week.progress === null ? null : groupChallengeProgressView(week.progress, week.chosen.partTarget);
    return { kind: 'chosen', chosen: week.chosen, progress };
  }
  if (!week.eligible || week.proposals.length === 0) return { kind: 'none' };
  return { kind: 'choose', proposals: week.proposals };
}

/**
 * Le choix appliqué AVANT la réponse : le défi touché, avec les cibles que la semaine servie porte déjà, et une
 * avancée à zéro — un geste ne compte qu'une fois le défi retenu.
 */
export function withChosen(week: GroupChallengeWeek, templateKey: string): GroupChallengeWeek {
  const touched = week.proposals.find((offer) => offer.key === templateKey);
  if (touched === undefined) return week;
  return { ...week, chosen: touched, progress: { total: 0, mine: 0, commonTarget: touched.commonTarget, done: false, sign: false } };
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
