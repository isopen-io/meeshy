/**
 * deviceCountry middleware — Guideline 5 (MIIT) CallKit-in-China compliance
 *
 * Reads the optional `X-Meeshy-Country` request header sent by iOS clients
 * on every request (`ClientInfoProvider.buildHeaders()`, derived from
 * `Locale.current.region`) and opportunistically persists the normalised
 * ISO 3166-1 alpha-2 code into `User.deviceCountry`. This is the only
 * continuously-refreshed "where is this device right now" signal available
 * server-side (`User.registrationCountry` is captured once at signup and
 * never updated). `CallEventsHandler` reads `User.deviceCountry` to decide
 * whether an incoming-call push must avoid the `voip` (PushKit/CallKit)
 * token type for China-region devices.
 *
 * Même écriture que `deviceLocale.ts` : `deviceHintWriter.ts`.
 */

import type { FastifyRequest, FastifyReply } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { createDeviceHintWriter, MAX_TRACKED_USERS } from './deviceHintWriter';

const hint = createDeviceHintWriter('deviceCountry');

/** ISO 3166-1 alpha-2 country codes only — anything else is malformed. */
const COUNTRY_CODE_PATTERN = /^[A-Za-z]{2}$/;

function normalizeCountryCode(header: string): string | undefined {
  const trimmed = header.trim();
  if (!COUNTRY_CODE_PATTERN.test(trimmed)) return undefined;
  return trimmed.toUpperCase();
}

/** Témoins seulement : vider la mémoire des écritures. */
export const _resetDeviceCountryCache = (): void => hint.claimedAt.clear();

/** Témoins seulement : poser une écriture faite à `timestamp`. */
export const _seedDeviceCountryCache = (userId: string, timestamp: number): void => {
  hint.claimedAt.set(userId, timestamp);
};

/** Témoins seulement : nombre de comptes suivis. */
export const _deviceCountryCacheSize = (): number => hint.claimedAt.size;

/** Témoins seulement : la borne de cette mémoire. */
export const _DEVICE_COUNTRY_MAX_TRACKED_USERS = MAX_TRACKED_USERS;

/** Le crochet `preHandler` global ; `prisma` en paramètre pour rester testable. */
export const createDeviceCountryMiddleware = (prisma: PrismaClient) => (req: FastifyRequest, reply: FastifyReply): Promise<void> =>
  deviceCountryMiddleware(req, reply, prisma);

export async function deviceCountryMiddleware(
  req: FastifyRequest,
  _reply: FastifyReply,
  prismaOverride?: PrismaClient
): Promise<void> {
  const header = req.headers['x-meeshy-country'];
  if (!header || typeof header !== 'string') return;

  const normalized = normalizeCountryCode(header);
  if (!normalized) return;

  await hint.write(req, normalized, prismaOverride);
}
