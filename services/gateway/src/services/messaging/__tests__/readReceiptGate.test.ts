/**
 * #14451 — la loi `dm.readReceipts` pour les accusés d'un tête-à-tête.
 *
 * Un seul prédicat, clé (conversation, lecteur) : en 1:1, un `received`/`read`
 * ne diffuse que si le niveau effectif atteint `ACQUAINTANCE` et que le
 * lecteur n'est pas dans une demande de message en attente. Le groupe ne
 * paie rien (court-circuit sur le type), et toute lecture en échec ferme
 * (jamais de levée).
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { RelationLevel } from '@meeshy/shared/types/relation';
import { ADULT_BIRTH, messagingWorld } from '../../../__tests__/helpers/messaging-circle-world';
import { readReceiptDiffusionAllowed } from '../readReceiptGate';

const CONV = '6100000000000000000010a1';
const READER = '6100000000000000000020a1';
const OTHER = '6100000000000000000030a1';
const READER_P = '6100000000000000000040a1';
const OTHER_P = '6100000000000000000050a1';
const PENDING_AT = new Date('2026-12-01T09:00:00Z');

type WorldOptions = {
  readonly level?: RelationLevel | null;
  readonly pending?: boolean;
  readonly type?: string;
};

function worldFor({ level = null, pending = false, type = 'direct' }: WorldOptions = {}) {
  const world = messagingWorld({
    links: level ? [[READER, OTHER, level]] : [],
    users: [
      { id: READER, birthDate: ADULT_BIRTH },
      { id: OTHER, birthDate: ADULT_BIRTH },
    ],
    communityMembers: [],
    participants: [
      { id: READER_P, conversationId: CONV, userId: READER, isActive: true, bannedAt: null, messageRequestAt: pending ? PENDING_AT : null },
      { id: OTHER_P, conversationId: CONV, userId: OTHER, isActive: true, bannedAt: null, messageRequestAt: null },
    ],
    conversations: [{ id: CONV, type }],
  });
  return world;
}

const db = (world: ReturnType<typeof worldFor>) => world.prisma as unknown as PrismaClient;

const ask = (world: ReturnType<typeof worldFor>, extra: Record<string, unknown> = {}) =>
  readReceiptDiffusionAllowed(db(world), { conversationId: CONV, readerUserId: READER, ...extra });

describe('readReceiptDiffusionAllowed — la loi dm.readReceipts (#14451)', () => {
  it('PUBLIC (aucun lien) : refusé', async () => {
    await expect(ask(worldFor({ level: null }))).resolves.toBe(false);
  });

  it('COMMUNITY : refusé, sous le plancher ACQUAINTANCE', async () => {
    await expect(ask(worldFor({ level: 'COMMUNITY' }))).resolves.toBe(false);
  });

  it('ACQUAINTANCE : accordé', async () => {
    await expect(ask(worldFor({ level: 'ACQUAINTANCE' }))).resolves.toBe(true);
  });

  it('BLOOD sans demande en attente : accordé', async () => {
    await expect(ask(worldFor({ level: 'BLOOD' }))).resolves.toBe(true);
  });

  it('demande en attente à ACQUAINTANCE : refusé', async () => {
    await expect(ask(worldFor({ level: 'ACQUAINTANCE', pending: true }))).resolves.toBe(false);
  });

  it('demande en attente même à BLOOD : refusé — le Sang n’exempte que le niveau', async () => {
    await expect(ask(worldFor({ level: 'BLOOD', pending: true }))).resolves.toBe(false);
  });

  it('groupe : accordé sans lire la loi — les tables de relations tombent sans effet', async () => {
    const world = worldFor({ level: null, type: 'group' });
    const broken = {
      ...db(world),
      userRelation: { ...world.prisma.userRelation, findMany: async () => { throw new Error('relations down'); } },
      user: { ...world.prisma.user, findMany: async () => { throw new Error('users down'); } },
    };
    await expect(
      readReceiptDiffusionAllowed(broken as unknown as PrismaClient, { conversationId: CONV, readerUserId: READER }),
    ).resolves.toBe(true);
  });

  it('groupe déclaré par l’appelant : accordé sans lire la loi', async () => {
    const world = worldFor({ level: null });
    const broken = {
      ...db(world),
      userRelation: { ...world.prisma.userRelation, findMany: async () => { throw new Error('relations down'); } },
    };
    await expect(
      readReceiptDiffusionAllowed(broken as unknown as PrismaClient, {
        conversationId: CONV,
        readerUserId: READER,
        conversationType: 'group',
      }),
    ).resolves.toBe(true);
  });

  it('lecture en échec : refusé, sans lever', async () => {
    const world = worldFor({ level: 'ACQUAINTANCE' });
    const broken = {
      ...db(world),
      participant: {
        ...world.prisma.participant,
        findMany: async () => { throw new Error('participants down'); },
        findUnique: async () => { throw new Error('participants down'); },
      },
      conversation: {
        ...world.prisma.conversation,
        findUnique: async () => { throw new Error('conversations down'); },
      },
    };
    await expect(
      readReceiptDiffusionAllowed(broken as unknown as PrismaClient, { conversationId: CONV, readerUserId: READER }),
    ).resolves.toBe(false);
  });
});
