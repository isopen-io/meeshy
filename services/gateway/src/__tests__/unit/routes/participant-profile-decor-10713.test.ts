/**
 * #10713 — la fiche d'un participant (`GET /conversations/:id/participants/:participantId/profile`)
 * sert le contour équipé de la personne, comme la liste paginée et la fiche
 * de conversation : `profileDecor.avatarRing`. La lecture ne charge pas
 * `equippedAvatarRing` sur l'utilisateur joint, et la réponse ne compose
 * aucun `profileDecor` — l'avatar de la fiche perd le contour jusqu'au
 * prochain rechargement. Charge ADDITIVE : sans contour, sans compte, ou
 * contour sorti du registre ⇒ aucune clé. La colonne brute ne part jamais.
 *
 * Témoin par la route et le vrai contrat de fil (fast-json-stringify) :
 * composer sans déclarer au schéma ne servirait rien.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';

const VIEWER_ID = '507f1f77bcf86cd799439001';
const CONV_ID = '507f1f77bcf86cd799439022';
const PARTICIPANT_ID = '507f1f77bcf86cd799439044';
const USER_ID = '507f1f77bcf86cd799439055';

jest.mock('../../../routes/conversations/utils/conversation-read-gate', () => ({
  ouvrirConversationLisible: async () => CONV_ID,
}));

jest.mock('../../../services/PresenceVisibilityService', () => ({
  getPresenceVisibilityService: () => ({
    resolveForTarget: async () => ({ showOnline: false, showLastSeenTimestamp: false }),
  }),
}));

import { registerParticipantReadRoutes } from '../../../routes/conversations/participants-reads';

const participantRow = (equippedAvatarRing: string | null | undefined, withAccount = true) => ({
  id: PARTICIPANT_ID,
  conversationId: CONV_ID,
  type: withAccount ? 'user' : 'anonymous',
  userId: withAccount ? USER_ID : null,
  displayName: 'Alice',
  avatar: null,
  language: 'fr',
  role: 'member',
  isActive: true,
  isOnline: true,
  lastActiveAt: new Date('2026-08-18T10:00:00Z'),
  joinedAt: new Date('2026-08-18T09:00:00Z'),
  // Un visiteur sans compte porte ses capacités figées au join : `null`
  // ferait échouer `resolveEntryRights` avant même la réponse.
  permissions: withAccount
    ? null
    : { canSendMessages: true, canSendFiles: false, canSendImages: true, canSendVideos: false, canSendAudios: false, canSendLocations: false, canSendLinks: false },
  shareLinkId: null,
  historyVisibleFrom: null,
  anonymousSession: null,
  user: withAccount
    ? {
        id: USER_ID,
        username: 'alice',
        displayName: 'Alice',
        firstName: 'Alice',
        lastName: null,
        avatar: null,
        deactivatedAt: null,
        ...(equippedAvatarRing === undefined ? {} : { equippedAvatarRing }),
      }
    : null,
});

function makePrisma(equippedAvatarRing: string | null | undefined, withAccount = true) {
  const target = participantRow(equippedAvatarRing, withAccount);
  return {
    participant: {
      findFirst: jest.fn<any>(async ({ where }: any) => {
        if (where?.id === PARTICIPANT_ID) return target;
        if (where?.userId === VIEWER_ID) return { role: 'member' };
        return null;
      }),
    },
  } as any;
}

async function served(equippedAvatarRing: string | null | undefined, withAccount = true) {
  const prisma = makePrisma(equippedAvatarRing, withAccount);
  const app: FastifyInstance = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  const optionalAuth = async (req: any) => {
    req.authContext = {
      type: 'user', isAuthenticated: true, isAnonymous: false,
      userId: VIEWER_ID, registeredUser: { id: VIEWER_ID, role: 'USER' },
    };
  };
  registerParticipantReadRoutes(app, prisma, optionalAuth);
  await app.ready();
  const response = await app.inject({
    method: 'GET',
    url: `/conversations/${CONV_ID}/participants/${PARTICIPANT_ID}/profile`,
  });
  await app.close();
  expect(response.statusCode).toBe(200);
  return { data: response.json().data as Record<string, unknown>, prisma };
}

describe('#10713 — la fiche d’un participant sert son contour', () => {
  it('sert `profileDecor.avatarRing` résolu au registre, jamais la colonne brute', async () => {
    const { data } = await served('contours-essentiels/perle');

    expect(data.profileDecor).toEqual({
      avatarRing: { pack: 'contours-essentiels', item: 'perle', origin: 'builtin', contract: null },
    });
    expect(JSON.stringify(data)).not.toContain('equippedAvatarRing');
  });

  it('demande `equippedAvatarRing` au chargement de l’utilisateur joint', async () => {
    const { prisma } = await served('contours-essentiels/perle');

    const profileCall = prisma.participant.findFirst.mock.calls.find(
      (call: any[]) => call[0]?.where?.id === PARTICIPANT_ID,
    );
    expect(profileCall).toBeDefined();
    expect(JSON.stringify(profileCall![0].include.user.select)).toContain('"equippedAvatarRing":true');
  });

  it('sans contour équipé, aucune clé — l’avatar d’avant, sans erreur', async () => {
    const { data } = await served(null);

    expect(data).not.toHaveProperty('profileDecor');
  });

  it('un participant sans compte ne porte aucun décor', async () => {
    const { data } = await served(undefined, false);

    expect(data).not.toHaveProperty('profileDecor');
  });
});
