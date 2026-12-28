/**
 * deviceLocale middleware — Plan B « Device Locale 4e priorité »
 *
 * Reads the optional `X-Device-Locale` request header sent by iOS / web
 * clients (e.g. `fr-FR`, `it`, `zh_Hant_HK`) and opportunistically persists
 * the normalised ISO 639-1 code into `User.deviceLocale` so the
 * translator can emit a 4th-priority translation per the Prisme
 * Linguistique extension (cf.
 * `docs/superpowers/specs/2026-05-26-device-locale-fourth-priority-design.md`).
 *
 * Lifecycle: registered as a global `preHandler` hook (NOT `onRequest`)
 * because authenticated routes attach `request.user` via `preValidation`
 * which fires after `onRequest`. By the time `preHandler` runs the auth
 * middleware has populated `request.user` on protected routes; on public
 * routes `request.user` stays undefined and we no-op.
 *
 * Contract:
 *   - Header absent / malformed         → no-op
 *   - User unauthenticated              → no-op
 *   - Normalised code matches stored    → no-op
 *   - Same user written within 5 min    → no-op (debounce, `deviceHintWriter.ts`)
 *   - Otherwise                         → one conditional write (best-effort)
 *
 * The hook NEVER throws upstream: a DB outage MUST NOT
 * fail an otherwise valid request — preference propagation is best-effort.
 */

import type { FastifyRequest, FastifyReply } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { normalizeLanguageCode } from '@meeshy/shared/utils/language-normalize';
import { createDeviceHintWriter, MAX_TRACKED_USERS } from './deviceHintWriter';

const hint = createDeviceHintWriter('deviceLocale');

/** Témoins seulement : vider la mémoire des écritures. */
export const _resetDeviceLocaleCache = (): void => hint.claimedAt.clear();

/** Témoins seulement : poser une écriture faite à `timestamp`. */
export const _seedDeviceLocaleCache = (userId: string, timestamp: number): void => {
  hint.claimedAt.set(userId, timestamp);
};

/** Témoins seulement : nombre de comptes suivis. */
export const _deviceLocaleCacheSize = (): number => hint.claimedAt.size;

/** Témoins seulement : la borne de cette mémoire. */
export const _DEVICE_LOCALE_MAX_TRACKED_USERS = MAX_TRACKED_USERS;

/** Le crochet `preHandler` global ; `prisma` en paramètre pour rester testable. */
export const createDeviceLocaleMiddleware = (prisma: PrismaClient) => (req: FastifyRequest, reply: FastifyReply): Promise<void> =>
  deviceLocaleMiddleware(req, reply, prisma);

export async function deviceLocaleMiddleware(
  req: FastifyRequest,
  _reply: FastifyReply,
  prismaOverride?: PrismaClient
): Promise<void> {
  const header = req.headers['x-device-locale'];
  if (!header || typeof header !== 'string') return;

  const normalized = normalizeLanguageCode(header);
  if (!normalized) return;

  await hint.write(req, normalized, prismaOverride);
}
