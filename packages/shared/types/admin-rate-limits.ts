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
 * @module @meeshy/shared/types/admin-rate-limits
 */
import { z } from 'zod';

export const RATE_LIMIT_RESET_ALL_CONFIRMATION = 'all' as const;

export const userRateLimitResetBodySchema = z
  .object({
    ip: z.string().trim().min(2).max(64).regex(/^[0-9A-Fa-f:.]+$/).optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

export const allRateLimitResetBodySchema = z
  .object({
    confirm: z.literal(RATE_LIMIT_RESET_ALL_CONFIRMATION),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

export type UserRateLimitResetBody = z.infer<typeof userRateLimitResetBodySchema>;
export type AllRateLimitResetBody = z.infer<typeof allRateLimitResetBodySchema>;

export type RateLimitResetReport = {
  readonly scope: 'user' | 'all';
  readonly deleted: number;
  readonly families: Readonly<Record<string, number>>;
  readonly truncated: boolean;
};
