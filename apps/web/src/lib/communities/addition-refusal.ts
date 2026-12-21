import type { ApiFailure } from '@/lib/api/http';

/**
 * **LES DEUX REFUS DU BUDGET D'AJOUTS D'UNE COMMUNAUTÉ** (#19812, #20704,
 * #22208) — lus au même endroit par chaque geste qui fait entrer des
 * personnes : passer une communauté en privée, y rattacher un salon.
 *
 * - `409 COMMUNITY_ADDITION_TOO_MANY_ENTRANTS` + `limit` : le geste fait
 *   entrer plus de personnes que le plafond. Aucune attente ne le lèvera, donc
 *   le texte dit le plafond servi et ne propose pas de réessayer.
 * - `429 COMMUNITY_ADDITION_BUDGET_EXCEEDED` : le budget de l'heure est
 *   épuisé ; réessayer plus tard passera.
 *
 * Un 409 sans plafond lisible n'invente aucun nombre (`null` : l'appelant le
 * traite comme avant), et un 429 sans ce code est le limiteur global, pas ce
 * budget.
 */

export const COMMUNITY_ADDITION_BUDGET_CODE = 'COMMUNITY_ADDITION_BUDGET_EXCEEDED';
export const COMMUNITY_ADDITION_TOO_MANY_CODE = 'COMMUNITY_ADDITION_TOO_MANY_ENTRANTS';

export type CommunityAdditionRefusal = { readonly status: 'tooMany'; readonly limit: number } | { readonly status: 'throttled' };

export function communityAdditionRefusalOf(failure: ApiFailure): CommunityAdditionRefusal | null {
  if (failure.status === 409 && failure.code === COMMUNITY_ADDITION_TOO_MANY_CODE && failure.limit !== undefined) {
    return { status: 'tooMany', limit: failure.limit };
  }
  if (failure.status === 429 && failure.code === COMMUNITY_ADDITION_BUDGET_CODE) return { status: 'throttled' };
  return null;
}
