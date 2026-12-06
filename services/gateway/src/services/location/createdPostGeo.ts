import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { isAdult } from '@meeshy/shared/utils/age';
import { PRIVACY_PREFERENCES_DEFAULTS } from '../../config/user-preferences-defaults.js';
import { loadPrivacyPreferencesCached } from '../preferences/privacy-cache.js';
import { placedPostPrecision, quantizeCoordinate, type DiscoverabilityPrecision } from './geoDiscoverability';
import { parseOriginPosition, resolvePostGeo, type PostGeoColumns } from './postOriginPosition';
import type { SharedPlace } from './sharedPlace';
import { enhancedLogger } from '../../utils/logger-enhanced';

const logger = enhancedLogger.child({ module: 'createdPostGeo' });

/**
 * Les colonnes géographiques d'une publication NEUVE — le LIEU nommé et la
 * VILLE d'origine (voir `postOriginPosition.ts` pour la distinction).
 *
 * Le client n'envoie JAMAIS `geoPoint`/`geoPrecision` bruts : ils se calculent
 * ici. Le lieu est placé au quartier à défaut de précision (#21576) ; EXACT
 * exige un opt-in explicite ET un auteur majeur VÉRIFIÉ (#3637), et la lecture
 * de l'âge ne coûte une requête que sur ce chemin rare.
 *
 * La préférence `attachCityToPublications` n'est lue que si une origine est
 * envoyée. Illisible, elle vaut COUPÉE : une position en moins se rattrape, une
 * position écrite contre le choix de l'auteur, non.
 */
export async function resolveCreatedPostGeo(
  prisma: PrismaClient,
  data: {
    readonly sharedPlace: SharedPlace | null;
    readonly discoverabilityPrecision?: unknown;
    readonly discoverabilityPrecisionConfirmed?: unknown;
    readonly originPosition?: unknown;
  },
  userId: string
): Promise<PostGeoColumns> {
  const origin = parseOriginPosition(data.originPosition);
  const [placed, attachesOrigin] = await Promise.all([
    placedGeo(prisma, data, userId),
    origin ? authorAttachesCity(prisma, userId) : Promise.resolve(false),
  ]);
  return resolvePostGeo({ placed, origin, attachesOrigin });
}

async function placedGeo(
  prisma: PrismaClient,
  data: { readonly sharedPlace: SharedPlace | null; readonly discoverabilityPrecision?: unknown; readonly discoverabilityPrecisionConfirmed?: unknown },
  userId: string
): Promise<{ geoPoint: PostGeoColumns['geoPoint']; geoPrecision: DiscoverabilityPrecision | null }> {
  const place = data.sharedPlace;
  if (!place) return { geoPoint: null, geoPrecision: null };
  const authorIsAdult = data.discoverabilityPrecision === 'EXACT'
    ? isAdult((await prisma.user.findUnique({ where: { id: userId }, select: { birthDate: true } }))?.birthDate ?? null)
    : false;
  const precision = placedPostPrecision(data.discoverabilityPrecision, {
    confirmed: data.discoverabilityPrecisionConfirmed === true,
    isAdult: authorIsAdult,
  });
  const geoPoint = quantizeCoordinate(place.latitude, place.longitude, precision);
  return { geoPoint, geoPrecision: geoPoint ? precision : null };
}

async function authorAttachesCity(prisma: PrismaClient, userId: string): Promise<boolean> {
  try {
    const stored = (await loadPrivacyPreferencesCached(prisma, [userId])).get(userId) ?? {};
    return stored.attachCityToPublications ?? PRIVACY_PREFERENCES_DEFAULTS.attachCityToPublications;
  } catch (error) {
    logger.warn('privacy preferences unreadable — publication origin withheld', { userId, error });
    return false;
  }
}

/**
 * Ce que `post.create` reçoit : seulement les colonnes POSÉES. Une publication
 * sans lieu ni origine n'écrit aucune clé géographique, comme avant.
 */
export function geoColumnsWritten(geo: PostGeoColumns): Record<string, unknown> {
  return {
    ...(geo.geoPoint
      ? { geoPoint: geo.geoPoint as unknown as Prisma.InputJsonValue, geoPrecision: geo.geoPrecision, geoSource: geo.geoSource }
      : {}),
    ...(geo.originGeoPoint
      ? { originGeoPoint: geo.originGeoPoint as unknown as Prisma.InputJsonValue, originCity: geo.originCity, originCountryCode: geo.originCountryCode }
      : {}),
  };
}
