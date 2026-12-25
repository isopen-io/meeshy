/**
 * #10713 — le participant SERVI par un changement de rang porte son contour
 * équipé, comme la liste paginée et la fiche de conversation.
 *
 * `participantServiPourRejeu` relit la ligne avec `participantListUserSelect`,
 * qui charge `equippedAvatarRing` « jamais servi tel quel : composé en
 * `profileDecor` » — or la sérialisation rendue ici n'y compose rien : le
 * participant arrive sans `profileDecor`, et son avatar perd le contour
 * jusqu'au prochain rechargement complet. La réponse REST et la diffusion
 * `participant:role-updated` partent de la MÊME projection : le témoin les
 * lit toutes les deux, plus le rejeu (même rang), qui partage le même point.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';

const mockResolveConversationId = jest.fn<any>();

jest.mock('../../../../utils/conversation-id-cache', () => ({
  resolveConversationId: (...args: any[]) => mockResolveConversationId(...args),
}));

jest.mock('../../../../services/PresenceVisibilityService', () => ({
  getPresenceVisibilityService: () => ({
    resolveForTarget: async () => ({ isOnline: true, lastActiveAt: new Date('2026-01-01T00:00:00.000Z') }),
  }),
}));

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn<any>().mockReturnValue({
      error: jest.fn<any>(), info: jest.fn<any>(), warn: jest.fn<any>(), debug: jest.fn<any>(),
    }),
  },
}));

import { changerRangDeParticipant } from '../../../../routes/conversations/participant-role-core';

const CONV_ID = '507f1f77bcf86cd799439033';
const ACTEUR_ID = '507f1f77bcf86cd799439011';
const CIBLE_PART_ID = '507f1f77bcf86cd799439022';
const CIBLE_USER_ID = '507f1f77bcf86cd799439044';

function fabriquerSocket() {
  const emissions: Array<{ readonly room: string; readonly excepts: readonly string[]; readonly event: string; readonly payload: any }> = [];
  const diffusion = (room: string, excepts: readonly string[]): any => ({
    to: (autre: string) => diffusion(autre, excepts),
    except: (exclue: string) => diffusion(room, [...excepts, exclue]),
    emit: (event: string, payload: unknown) => { emissions.push({ room, excepts, event, payload }); },
  });
  const io = { to: (room: string) => diffusion(room, []) };
  const manager = {
    getIO: () => io,
    invalidateParticipantCache: () => {},
    joinUserToConversationRoom: async () => {},
  };
  return { emissions, passerelle: { getManager: () => manager } };
}

function fabriquerPrisma(options: { readonly rangCible?: string; readonly contour?: string | null } = {}) {
  const { rangCible = 'member', contour = 'contours-essentiels/perle' } = options;
  const findFirst = jest.fn<any>();
  findFirst.mockResolvedValueOnce({ id: 'part-acteur', role: 'admin', user: { role: 'USER' } });
  findFirst.mockResolvedValueOnce({
    id: CIBLE_PART_ID, userId: CIBLE_USER_ID, role: rangCible, isActive: true,
    leftAt: null, bannedAt: null, displayName: 'Bob', shareLinkId: null,
  });
  return {
    user: { findMany: jest.fn<any>().mockResolvedValue([{ id: CIBLE_USER_ID, role: 'USER' }]) },
    participant: {
      findMany: jest.fn<any>().mockResolvedValue([{
        conversationId: CONV_ID, userId: CIBLE_USER_ID, role: 'moderator', type: 'user',
        leftAt: null, bannedAt: null, conversation: { type: 'group', identifier: null },
      }]),
      groupBy: jest.fn<any>().mockResolvedValue([]),
      findFirst,
      update: jest.fn<any>().mockResolvedValue({}),
      findUnique: jest.fn<any>().mockResolvedValue({
        id: CIBLE_PART_ID,
        userId: CIBLE_USER_ID,
        role: 'moderator',
        displayName: 'Bob',
        joinedAt: new Date('2026-01-01T00:00:00.000Z'),
        user: { id: CIBLE_USER_ID, username: 'bob', role: 'USER', deactivatedAt: null, equippedAvatarRing: contour },
      }),
    },
  };
}

beforeEach(() => {
  mockResolveConversationId.mockReset().mockResolvedValue(CONV_ID);
});

const changerLeRang = (prisma: any, socket: any, role: string) =>
  changerRangDeParticipant({
    prisma,
    conversationIdentifier: CONV_ID,
    targetKey: CIBLE_USER_ID,
    role,
    currentUserId: ACTEUR_ID,
    viewer: null,
    socketIO: socket.passerelle as any,
    notifications: null,
  });

describe('#10713 — le participant d’un changement de rang porte son contour', () => {
  it('un vrai changement sert `profileDecor.avatarRing` résolu, jamais la colonne brute', async () => {
    const prisma = fabriquerPrisma();
    const verdict = await changerLeRang(prisma, fabriquerSocket(), 'moderator');

    expect(verdict.genre).toBe('ok');
    if (verdict.genre !== 'ok') return;
    expect(verdict.donnees.participant?.profileDecor).toEqual({
      avatarRing: { pack: 'contours-essentiels', item: 'perle', origin: 'builtin', contract: null },
    });
    expect(JSON.stringify(verdict.donnees.participant)).not.toContain('equippedAvatarRing');
  });

  it('la diffusion `participant:role-updated` porte le même contour', async () => {
    const prisma = fabriquerPrisma();
    const socket = fabriquerSocket();
    await changerLeRang(prisma, socket, 'moderator');

    const salle = socket.emissions.find((e) => e.room === `conversation:${CONV_ID}` && e.event === 'participant:role-updated');
    expect(salle).toBeDefined();
    expect(salle!.payload.participant.profileDecor).toEqual({
      avatarRing: { pack: 'contours-essentiels', item: 'perle', origin: 'builtin', contract: null },
    });
    expect(JSON.stringify(salle!.payload.participant)).not.toContain('equippedAvatarRing');
  });

  it('un rejeu (même rang) sert le contour aussi : la projection est la même', async () => {
    const prisma = fabriquerPrisma({ rangCible: 'moderator' });
    const verdict = await changerLeRang(prisma, fabriquerSocket(), 'moderator');

    expect(verdict.genre).toBe('ok');
    if (verdict.genre !== 'ok') return;
    expect(prisma.participant.update).not.toHaveBeenCalled();
    expect(verdict.donnees.participant?.profileDecor).toEqual({
      avatarRing: { pack: 'contours-essentiels', item: 'perle', origin: 'builtin', contract: null },
    });
  });

  it('sans contour équipé, aucune clé — l’avatar d’avant, sans erreur', async () => {
    const prisma = fabriquerPrisma({ contour: null });
    const verdict = await changerLeRang(prisma, fabriquerSocket(), 'moderator');

    expect(verdict.genre).toBe('ok');
    if (verdict.genre !== 'ok') return;
    expect(verdict.donnees.participant).not.toHaveProperty('profileDecor');
  });
});
