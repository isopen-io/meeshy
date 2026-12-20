/**
 * #24912 — la fiche poussée à un lecteur est composée par les MÊMES portes que la route.
 *
 * Aucune double de la composition ici : `routeFicheComposer` appelle les vraies portes
 * (blocage, présence et fuseau, ville par cercle, bio dans le Prisme), seule la base est
 * doublée — et le double répond la MÊME chose à chaque requête qui interroge un même fait
 * (un blocage se lit pareil par `findFirst`, `findUnique` et `findMany`). Les témoins
 * comparent la poussée à la réponse de la route pour le même lecteur : ce que la route
 * refuse, la poussée ne le sert pas.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import type { GlobalUserRoleType } from '@meeshy/shared/types/role-types';

jest.mock('../../../../utils/logger', () => ({ logError: jest.fn(), logWarn: jest.fn() }));

const mockTrigger = jest.fn(async (_params: { userId: string; source: string; targets: readonly string[] }) => undefined);
jest.mock('../../../../services/profile/BioTranslationService', () => ({
  startBioTranslation: () => ({ trigger: (params: { userId: string; source: string; targets: readonly string[] }) => mockTrigger(params) }),
}));
jest.mock('../../../../services/CacheStore', () => ({
  getCacheStore: () => ({ setnx: async () => true }),
}));

import {
  PROFILE_FICHE_FIELDS,
  ficheChangesOf,
  routeFicheComposer,
} from '../../../../services/notifications/profile-fiche-push';
import { composePublicProfile } from '../../../../routes/users/public-profile';
import { targetHasBlockedViewer } from '../../../../routes/users/profile-block-gate';
import { clearPrivacyPreferencesCache } from '../../../../services/preferences/privacy-cache';

const SUJET = '507f1f77bcf86cd799439011';
const LECTEUR = '507f1f77bcf86cd799439022';
const LOW = SUJET < LECTEUR ? SUJET : LECTEUR;
const HIGH = SUJET < LECTEUR ? LECTEUR : SUJET;

type Monde = {
  readonly niveau: string;
  readonly bloque?: boolean;
  readonly langueLecteur?: string;
};

const sujet = {
  id: SUJET,
  bio: 'Bonjour',
  bioLanguage: 'fr',
  isOnline: true,
  lastActiveAt: new Date(),
  deactivatedAt: null,
  timezone: 'Europe/Paris',
  city: 'Lyon',
  cityCircle: 'FRIEND',
  voiceModel: null,
  equippedAvatarRing: null,
  equippedBanner: null,
  equippedBannerFrame: null,
};

type UserWhere = { id?: string | { in?: string[] }; blockedUserIds?: { has?: string } };

function fastifyDouble(monde: Monde) {
  const relation = {
    id: 'r1', userLowId: LOW, userHighId: HIGH, grantedByLow: monde.niveau, grantedByHigh: monde.niveau, transitions: [],
  };
  const blocages = (id: string): string[] => (monde.bloque && id === SUJET ? [LECTEUR] : []);
  const bloque = (bloqueur: string, bloqueId: string | undefined) => bloqueId !== undefined && blocages(bloqueur).includes(bloqueId);
  const prisma = {
    userPreferences: { findMany: async () => [] },
    userPreference: { findMany: async () => [] },
    profileAddress: { findMany: async () => [] },
    communityMember: { findMany: async () => [] },
    user: {
      findFirst: async (args: { where?: UserWhere }) => {
        const id = typeof args?.where?.id === 'string' ? args.where.id : undefined;
        return id && bloque(id, args.where?.blockedUserIds?.has) ? { id } : null;
      },
      findUnique: async (args: { where: { id: string } }) => ({
        systemLanguage: args.where.id === LECTEUR ? monde.langueLecteur ?? 'fr' : 'fr',
        regionalLanguage: null,
        customDestinationLanguage: null,
        deviceLocale: null,
        blockedUserIds: blocages(args.where.id),
      }),
      findMany: async (args: { where?: UserWhere }) => {
        const ids = typeof args?.where?.id === 'object' ? args.where.id.in ?? [] : [];
        const has = args?.where?.blockedUserIds?.has;
        return ids
          .filter((id) => (has === undefined ? true : bloque(id, has)))
          .map((id) => ({ id, role: 'USER', birthDate: null, isActive: true, deletedAt: null, deactivatedAt: null }));
      },
    },
    userRelation: { findUnique: async () => relation, findMany: async () => [relation] },
    friendRequest: { findFirst: async () => null, findMany: async () => [] },
  };
  return { prisma, log: { warn: jest.fn(), error: jest.fn() } } as never;
}

const lecteur = (role: GlobalUserRoleType) => ({ id: LECTEUR, presence: { userId: LECTEUR, role } });

const requeteDe = (role: GlobalUserRoleType) =>
  ({ authContext: { type: 'user', userId: LECTEUR, isAuthenticated: true, registeredUser: { id: LECTEUR, role } } }) as never;

const poussee = async (monde: Monde, role: GlobalUserRoleType = 'USER') => {
  clearPrivacyPreferencesCache();
  const served = await routeFicheComposer(fastifyDouble(monde))(lecteur(role), { ...sujet });
  return served === null ? null : ficheChangesOf(served);
};

/** Ce que `GET /directory/people/:handle` rend à ce lecteur : la garde de blocage, puis la composition. */
const route = async (monde: Monde, role: GlobalUserRoleType = 'USER') => {
  clearPrivacyPreferencesCache();
  const fastify = fastifyDouble(monde) as { prisma: never };
  if (await targetHasBlockedViewer(fastify.prisma, requeteDe(role), SUJET)) return null;
  return ficheChangesOf(await composePublicProfile(fastify as never, requeteDe(role), { ...sujet }));
};

describe('routeFicheComposer — la fiche d’un lecteur, par les portes de la route', () => {
  it('un Proche reçoit la ville ouverte aux Amis et le fuseau', async () => {
    const fiche = await poussee({ niveau: 'CLOSE' });
    expect(fiche?.city).toBe('Lyon');
    expect(fiche?.timezone).toBe('Europe/Paris');
    expect(fiche?.bio).toBe('Bonjour');
  });

  it('un Ami reçoit la ville ouverte aux Amis, mais pas le fuseau : sa présence est binaire', async () => {
    const fiche = await poussee({ niveau: 'FRIEND' });
    expect(fiche?.city).toBe('Lyon');
    expect(fiche?.timezone).toBeNull();
  });

  it('une Connaissance ne reçoit ni la ville ni le fuseau : null, pour effacer ce que son client gardait', async () => {
    const fiche = await poussee({ niveau: 'ACQUAINTANCE' });
    expect(fiche?.city).toBeNull();
    expect(fiche?.timezone).toBeNull();
    expect(fiche?.bio).toBe('Bonjour');
  });

  it('un MODERATOR sans lien est un lecteur ordinaire : ni ville ni fuseau', async () => {
    const fiche = await poussee({ niveau: 'PUBLIC' }, 'MODERATOR');
    expect(fiche?.city).toBeNull();
    expect(fiche?.timezone).toBeNull();
  });

  it('un ADMIN reçoit le fuseau, comme de la route', async () => {
    const fiche = await poussee({ niveau: 'PUBLIC' }, 'ADMIN');
    expect(fiche?.timezone).toBe('Europe/Paris');
  });
});

describe('la poussée ne sert JAMAIS ce que la route refuse', () => {
  it('un lecteur que le sujet a bloqué pendant la poussée ne reçoit aucune fiche — la route lui rendrait 404', async () => {
    expect(await poussee({ niveau: 'FRIEND', bloque: true })).toBeNull();
    expect(await route({ niveau: 'FRIEND', bloque: true })).toBeNull();
  });

  it.each([
    ['Proche', 'CLOSE', 'USER'],
    ['Ami', 'FRIEND', 'USER'],
    ['Connaissance', 'ACQUAINTANCE', 'USER'],
    ['MODERATOR sans lien', 'PUBLIC', 'MODERATOR'],
    ['ADMIN sans lien', 'PUBLIC', 'ADMIN'],
  ] as const)('pour un lecteur %s, la fiche poussée est celle que la route lui sert', async (_nom, niveau, role) => {
    expect(await poussee({ niveau }, role)).toEqual(await route({ niveau }, role));
  });

  it('ne demande au translator que les langues de SON lecteur, comme la route', async () => {
    mockTrigger.mockClear();
    await poussee({ niveau: 'FRIEND', langueLecteur: 'en' });
    await new Promise((resolve) => setImmediate(resolve));
    expect(mockTrigger).toHaveBeenCalledTimes(1);
    expect(mockTrigger.mock.calls[0][0]).toMatchObject({ userId: SUJET, source: 'fr', targets: ['en'] });
  });

  it('la projection de la fiche ne déborde pas de ses treize champs', async () => {
    const fiche = await poussee({ niveau: 'CLOSE' });
    expect(Object.keys(fiche ?? {}).sort()).toEqual([...PROFILE_FICHE_FIELDS].sort());
  });
});
