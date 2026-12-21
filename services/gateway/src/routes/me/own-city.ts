import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { RELATION_LEVELS, type RelationLevel } from '@meeshy/shared/types/relation';
import { isCityCircle, servedCity, type CityColumns } from '@meeshy/shared/utils/profile-city';

/**
 * La ville déclarée et son cercle, rendus à leur PROPRIÉTAIRE par les charges
 * qui revalident le compte connecté (`GET /me`, `GET /auth/me`,
 * `POST /auth/refresh` — #19389). Le cache d'auth ne porte pas ces colonnes :
 * elles se relisent en base, et une panne de lecture n'affirme rien (aucune
 * clé, jamais un `null` qui dirait « effacée »). Ces clés ne se déclarent que
 * dans les schémas de ces routes-là : `userSchema`, partagé avec les portes qui
 * servent un AUTRE compte, ne les porte pas.
 */
export const OWN_CITY_KEYS = ['city', 'cityCircle'] as const;

export const OWN_CITY_COLUMNS = { city: true, cityCircle: true } as const;

export type OwnCity = {
  readonly city: string | null;
  readonly cityCircle: RelationLevel | null;
};

export const ownCity = (row: CityColumns): OwnCity => ({
  city: servedCity(row, { isSelf: true, viewerLevel: 'PUBLIC' }),
  cityCircle: isCityCircle(row.cityCircle) ? row.cityCircle : null,
});

export const ownCityJsonSchemaProperties = {
  city: { type: 'string', nullable: true, description: 'Declared city, served to its owner only (#19389). null = none.' },
  cityCircle: {
    type: 'string',
    enum: [...RELATION_LEVELS, null],
    nullable: true,
    description: 'Circle from which the city is readable, served to its owner only (#19389). null = only the owner.',
  },
} as const;

export async function loadOwnCity(prisma: PrismaClient, userId: string): Promise<OwnCity | undefined> {
  try {
    const row = await prisma.user.findUnique({ where: { id: userId }, select: OWN_CITY_COLUMNS });
    return row ? ownCity(row) : undefined;
  } catch {
    return undefined;
  }
}
