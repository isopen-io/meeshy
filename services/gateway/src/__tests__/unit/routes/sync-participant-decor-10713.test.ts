/**
 * #10713 — la collection `participants` de `/sync` (le roster qui HYDRATE le
 * cache hors-ligne des clients) sert le contour équipé de chacun, comme la
 * liste paginée et la fiche de conversation : `profileDecor.avatarRing`,
 * additif, jamais la colonne brute.
 *
 * Deux lectures, parce qu'un double Prisma rend ce qu'on lui dit quel que soit
 * le `select` : un témoin de VALEUR sur la réponse, un témoin de PROJECTION
 * sur la requête qui l'a produite (le `select` doit charger
 * `equippedAvatarRing`, sans quoi la valeur ne peut pas être composée).
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../services/PresenceVisibilityService', () => ({
  getPresenceVisibilityService: () => ({ resolveForTargets: async () => new Map() }),
}));

import { syncParticipants } from '../../../routes/sync/participants';

const LECTEUR_ID = '507f1f77bcf86cd799439011';
const PAIR_ID = '507f1f77bcf86cd799439022';
const CONV_ID = '507f1f77bcf86cd799439aaa';
const SINCE = new Date('2026-07-01T00:00:00.000Z');

function fabriquerPrisma(contour: string | null) {
  const findMany = jest.fn<any>().mockImplementation(async (args: any) => {
    // Départs : la clause OR sur leftAt/bannedAt.
    if (args?.select?.leftAt) return [];
    // Appartenance du lecteur (RLS) : filtrée par son User.id.
    if (args?.where?.userId === LECTEUR_ID) {
      return [{
        id: 'p-me', conversationId: CONV_ID, role: 'member',
        joinedAt: new Date('2026-06-01T00:00:00.000Z'), shareLinkId: null,
        historyVisibleFrom: null, permissions: null,
        anonymousSession: null, user: { role: 'USER' },
      }];
    }
    // Roster actuel : la ligne du pair, contour équipé ou non.
    return [{
      id: 'p-peer', conversationId: CONV_ID, userId: PAIR_ID, type: 'user',
      displayName: 'Bob', avatar: null, role: 'member', language: 'fr',
      isActive: true, isOnline: false, lastActiveAt: null,
      joinedAt: new Date('2026-07-02T00:00:00.000Z'), permissions: null,
      anonymousSession: null,
      user: {
        id: PAIR_ID, username: 'bob', firstName: 'Bob', lastName: null,
        displayName: 'Bob', avatar: null, role: 'USER',
        systemLanguage: 'fr', regionalLanguage: 'fr', customDestinationLanguage: 'fr',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        equippedAvatarRing: contour,
      },
    }];
  });
  return {
    participant: { findMany },
    conversationShareLink: { findMany: jest.fn<any>().mockResolvedValue([]) },
  } as any;
}

const syncer = (prisma: any) =>
  syncParticipants({
    prisma,
    identity: { kind: 'user', userId: LECTEUR_ID },
    authContext: { type: 'user', userId: LECTEUR_ID, registeredUser: { role: 'USER' } } as any,
    sinceDate: SINCE,
    cap: 50,
  });

describe('#10713 — /sync sert le contour des participants du roster', () => {
  it('sert `profileDecor.avatarRing` résolu au registre, jamais la colonne brute', async () => {
    const result = await syncer(fabriquerPrisma('contours-essentiels/perle'));

    expect(result.added).toHaveLength(1);
    expect(result.added[0]?.profileDecor).toEqual({
      avatarRing: { pack: 'contours-essentiels', item: 'perle', origin: 'builtin', contract: null },
    });
    expect(JSON.stringify(result.added)).not.toContain('equippedAvatarRing');
  });

  it('demande `equippedAvatarRing` au chargement du roster', async () => {
    const prisma = fabriquerPrisma('contours-essentiels/perle');
    await syncer(prisma);

    const rosterCall = prisma.participant.findMany.mock.calls.find(
      (call: any[]) => call[0]?.where?.conversationId?.in?.includes(CONV_ID) && call[0]?.where?.joinedAt,
    );
    expect(rosterCall).toBeDefined();
    expect(JSON.stringify(rosterCall![0].select)).toContain('"equippedAvatarRing":true');
  });

  it('sans contour équipé, aucune clé — l’avatar d’avant, sans erreur', async () => {
    const result = await syncer(fabriquerPrisma(null));

    expect(result.added).toHaveLength(1);
    expect(result.added[0]).not.toHaveProperty('profileDecor');
  });
});
