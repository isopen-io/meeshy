/**
 * #18035 — restaurer « pour moi » un tête-à-tête chiffré de bout en bout coupe le
 * talkie en clair de la paire.
 *
 * La porte du talkie juge la paire par ses tête-à-tête ACTIFS des deux côtés
 * (`END_TO_END_DIRECT_CONVERSATION`, `directPair.ts`, #18036). Supprimer pour soi
 * le fil `e2ee` rouvre donc le talkie en clair ; le restaurer pendant une voix en
 * clair refait passer la paire en bout en bout. Sans coupure, la voix continuait
 * jusqu'au rejugement d'arrière-plan. La restauration suit désormais l'activation
 * et la création (#14490) : la voix en clair de la paire s'arrête à l'instant.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { type FastifyRequest, type FastifyReply } from 'fastify';

const ALICE = '507f1f77bcf86cd799439011';
const BOB = '507f1f77bcf86cd799439022';
const CAROL = '507f1f77bcf86cd799439033';
const CONV_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';

const cutCalls: Array<ReadonlyArray<string | null | undefined>> = [];
let cutFails = false;

jest.mock('../../../services/talkie/talkieCut', () => ({
  talkieCutDepsOf: () => ({}),
  cutTalkiesOnEndToEnd: async (_deps: unknown, params: { userIds: ReadonlyArray<string | null | undefined> }) => {
    cutCalls.push(params.userIds);
    if (cutFails) throw new Error('redis down');
  },
}));
jest.mock('../../../services/conversations/communityMembershipSync', () => ({
  planSalonReturn: async () => ({ admission: { kind: 'admitted' } }),
}));
jest.mock('../../../services/conversations/salonEntryConfirmation', () => ({
  checkSalonEntry: async () => 'confirmed',
  SALON_ENTRY_UNVERIFIABLE: { status: 503, message: 'unverifiable', code: 'UNVERIFIABLE' },
}));
jest.mock('../../../services/conversations/newMemberAdmission', () => ({
  returningMemberRefusalFor: async () => null,
}));
jest.mock('../../../routes/conversations/utils/rejoin-restored-membership', () => ({
  rejoinRestoredMembership: async () => undefined,
}));
jest.mock('../../../services/message-translation/conversationLanguageChanges', () => ({
  announceConversationLanguageChange: () => undefined,
}));
jest.mock('../../../utils/socket-broadcast', () => ({ broadcastToUser: () => undefined }));

import { restoreConversationForMe } from '../../../routes/conversations/restore-for-me';

type Shape = {
  readonly type: string;
  readonly encryptionMode: string | null;
  readonly deletedAt?: Date | null;
  readonly activeMembers: ReadonlyArray<string>;
  readonly otherEndToEnd?: string | null;
};

function prismaFor(shape: Shape) {
  return {
    conversation: {
      findMany: jest.fn(async () => (shape.otherEndToEnd ? [{ id: shape.otherEndToEnd }] : [])),
    },
    participant: {
      findFirst: jest.fn(async () => ({
        id: 'part-alice',
        deletedForMe: new Date('2026-12-01T10:00:00Z'),
        bannedAt: null,
        language: 'fr',
        conversation: {
          isActive: true,
          communityId: null,
          type: shape.type,
          encryptionMode: shape.encryptionMode,
          encryptionEnabledAt: shape.encryptionMode === 'e2ee' ? new Date('2026-11-01T10:00:00Z') : null,
          deletedAt: shape.deletedAt ?? null,
        },
      })),
      update: jest.fn(async () => ({})),
      findMany: jest.fn(async ({ where }: { where: { isActive?: boolean } }) =>
        where.isActive === true ? shape.activeMembers.map((userId) => ({ userId })) : []),
    },
  };
}

async function restore(shape: Shape) {
  const prisma = prismaFor(shape);
  const app = Fastify({ logger: false });
  app.post('/restore/:conversationId', (request: FastifyRequest<{ Params: { conversationId: string } }>, reply: FastifyReply) => {
    (request as unknown as { authContext: unknown }).authContext = { type: 'registered', userId: ALICE, hasFullAccess: true };
    return restoreConversationForMe({ fastify: app, prisma: prisma as never }, request, reply);
  });
  await app.ready();
  const response = await app.inject({ method: 'POST', url: `/restore/${CONV_ID}` });
  await app.close();
  return response;
}

beforeEach(() => {
  cutCalls.length = 0;
  cutFails = false;
});

describe('#18035 — restaurer pour soi un tête-à-tête chiffré coupe la voix en clair de la paire', () => {
  it('un tête-à-tête `e2ee` restauré, la paire active des deux côtés : la coupure vise la paire', async () => {
    const response = await restore({ type: 'direct', encryptionMode: 'e2ee', activeMembers: [ALICE, BOB] });

    expect(response.statusCode).toBe(200);
    expect(cutCalls).toHaveLength(1);
    expect([...cutCalls[0]].sort()).toEqual([ALICE, BOB].sort());
  });

  it('la casse ne change rien, et un mode inconnu se lit comme chiffré (même liste positive que la porte)', async () => {
    await restore({ type: 'direct', encryptionMode: 'E2EE', activeMembers: [ALICE, BOB] });
    await restore({ type: 'direct', encryptionMode: 'signal', activeMembers: [ALICE, BOB] });
    await restore({ type: 'direct', encryptionMode: 'SERVER', activeMembers: [ALICE, BOB] });

    expect(cutCalls).toHaveLength(3);
  });

  it('la paire avait déjà un autre tête-à-tête chiffré actif : la voix en clair était déjà refusée, une voix scellée n’est pas coupée', async () => {
    await restore({ type: 'direct', encryptionMode: 'e2ee', activeMembers: [ALICE, BOB], otherEndToEnd: 'bbbbbbbbbbbbbbbbbbbbbbbb' });

    expect(cutCalls).toHaveLength(0);
  });

  it('un tête-à-tête lisible par le serveur ne coupe rien', async () => {
    await restore({ type: 'direct', encryptionMode: 'server', activeMembers: [ALICE, BOB] });
    await restore({ type: 'direct', encryptionMode: null, activeMembers: [ALICE, BOB] });
    await restore({ type: 'direct', encryptionMode: 'hybrid', activeMembers: [ALICE, BOB] });

    expect(cutCalls).toHaveLength(0);
  });

  it('un groupe chiffré ne coupe rien : le talkie ne se juge que sur le tête-à-tête', async () => {
    await restore({ type: 'group', encryptionMode: 'e2ee', activeMembers: [ALICE, BOB, CAROL] });

    expect(cutCalls).toHaveLength(0);
  });

  it('l’autre côté l’a lui aussi supprimé pour soi : la paire n’est pas chiffrée pour la porte, rien ne se coupe', async () => {
    await restore({ type: 'direct', encryptionMode: 'e2ee', activeMembers: [ALICE] });

    expect(cutCalls).toHaveLength(0);
  });

  it('un tête-à-tête obsolète (#14643) ne compte pas pour la porte : rien ne se coupe', async () => {
    await restore({ type: 'direct', encryptionMode: 'e2ee', deletedAt: new Date('2026-12-02T10:00:00Z'), activeMembers: [ALICE, BOB] });

    expect(cutCalls).toHaveLength(0);
  });

  it('une coupure qui ne s’écrit pas ne défait pas la restauration (le rejugement prend le relais)', async () => {
    cutFails = true;

    const response = await restore({ type: 'direct', encryptionMode: 'e2ee', activeMembers: [ALICE, BOB] });

    expect(response.statusCode).toBe(200);
    expect(cutCalls).toHaveLength(1);
  });
});
