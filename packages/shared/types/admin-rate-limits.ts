/**
 * LA REMISE À ZÉRO DES LIMITES DE DÉBIT, par l'administration (#24173).
 *
 * Deux gestes, rang d'administration (BIGBOSS, ADMIN), journalisés :
 * - `POST /api/v1/admin/rate-limits/users/:userId/reset` — les limites d'UN compte (son id,
 *   son e-mail, son téléphone, son nom d'utilisateur ; une adresse IP seulement si elle est
 *   donnée) ;
 * - `POST /api/v1/admin/rate-limits/reset` — toutes les limites de l'application, après une
 *   confirmation qui nomme le geste (`confirm: 'all'`).
 *
 * Le compte rendu dit combien de clés sont tombées, par famille (`auth`, `bring`, `socket`,
 * `http` pour `@fastify/rate-limit`…), et si le parcours a été interrompu par son plafond.
 *
 * Sans zod : le web lit la confirmation et le compte rendu de ce module (#18924) ; les
 * schémas des corps vivent à la frontière, dans la route de la passerelle.
 *
 * @module @meeshy/shared/types/admin-rate-limits
 */
export const RATE_LIMIT_RESET_ALL_CONFIRMATION = 'all' as const;

export type RateLimitResetReport = {
  readonly scope: 'user' | 'all';
  readonly deleted: number;
  readonly families: Readonly<Record<string, number>>;
  readonly truncated: boolean;
};
