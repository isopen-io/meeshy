/**
 * #8682 — un envoi hors ligne se rejoue avec la même clé
 * (`X-Client-Mutation-Id`). `POST /conversations` ne crée alors qu'UNE
 * conversation : le rejeu resert la première, sans la réannoncer ni repayer le
 * budget d'une communauté, et la clé d'un compte n'ouvre jamais la réponse d'un
 * autre.
 *
 * Le VRAI `withMutationLog` et le VRAI `MutationLogService`, sur un journal en
 * mémoire qui tient son index unique, à travers une vraie app Fastify.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

jest.mock('../../../../services/messaging/messageRequests', () => ({
  ...jest.requireActual<object>('../../../../services/messaging/messageRequests'),
  decideOpenings: jest.fn(async () => new Map()),
}));
jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: () => undefined, info: () => undefined, warn: () => undefined, debug: () => undefined }) },
}));
jest.mock('../../../../services/EncryptionService', () => ({
  getEncryptionService: jest.fn(async () => ({ activationKeyId: async () => 'server-key' })),
}));
jest.mock('../../../../services/achievements/CerclesAchievements', () => ({
  CerclesAchievements: jest.fn<any>().mockImplementation(() => ({ recordEvent: jest.fn<any>().mockResolvedValue(undefined) })),
}));
const mockGroupCreation = jest.fn<any>().mockResolvedValue(undefined);
jest.mock('../../../../services/engagement/EngagementService', () => ({
  EngagementService: jest.fn<any>().mockImplementation(() => ({ recordGroupCreation: (...args: any[]) => mockGroupCreation(...args) })),
}));
const mockBlocked = jest.fn<any>();
jest.mock('../../../../utils/blocking', () => ({
  ...jest.requireActual<object>('../../../../utils/blocking'),
  isBlockedBetween: (...args: any[]) => mockBlocked(...args),
}));
const mockSpend = jest.fn<any>();
const mockGiveBack = jest.fn<any>().mockResolvedValue(undefined);
jest.mock('../../../../services/conversations/communitySalonAdmissionBudget', () => ({
  ...jest.requireActual<object>('../../../../services/conversations/communitySalonAdmissionBudget'),
  spendCommunitySalonAdmissionUndoable: (...args: any[]) => mockSpend(...args),
}));
const mockAdmit = jest.fn<any>();
jest.mock('../../../../services/conversations/communityMembershipSync', () => ({
  ...jest.requireActual<object>('../../../../services/conversations/communityMembershipSync'),
  planCommunityAdmission: jest.fn(async () => ({ kind: 'admitted', creations: [], reactivations: [] })),
  applyCommunityAdmission: (...args: any[]) => mockAdmit(...args),
}));

import { registerCreateConversationRoute } from '../../../../routes/conversations/core-lifecycle';
import { CREATED_MEMBER_SELECT, createdConversationTitle } from '../../../../routes/conversations/creation-replay';
import { registerClientMutationIdHook } from '../../../../middleware/clientMutationId';
import { inMemoryMutationLog } from '../../../helpers/inMemoryMutationLog';
import { sharedParticipations } from '../../../helpers/direct-pair-world';

const ADA = '507f1f77bcf86cd799439021';
const BOB = '507f1f77bcf86cd799439022';
const EVE = '507f1f77bcf86cd799439023';
const COMMUNITY = '507f1f77bcf86cd799439031';
const CMID = 'cmid_550e8400-e29b-41d4-a716-446655448682';

type Row = Record<string, any>;

function inMemoryConversations() {
  const rows: Row[] = [];
  const visible = (where: Row) => (row: Row) =>
    row.id === where.id
    && (where.isActive === undefined || row.isActive === where.isActive)
    && row.deletedAt === null
    && (where.participants?.some === undefined
      || row.participants.some((p: Row) => p.userId === where.participants.some.userId && p.isActive));
  return {
    rows,
    findFirst: jest.fn(async ({ where, include }: Row) => {
      const row = where.id ? rows.find(visible(where)) : undefined;
      if (!row) return null;
      const participants = include?.participants?.where ? row.participants.filter((p: Row) => p.isActive) : row.participants;
      return { ...row, participants: participants.map((p: Row) => ({ ...p })) };
    }),
    create: jest.fn(async ({ data }: Row) => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      const row = {
        ...data,
        id: data.id ?? `507f1f77bcf86cd7994390${rows.length + 50}`,
        isActive: true,
        deletedAt: null,
        createdAt: new Date('2026-12-30T10:00:00.000Z'),
        updatedAt: new Date('2026-12-30T10:00:00.000Z'),
        participants: data.participants.create.map((p: Row, index: number) => ({
          id: `507f1f77bcf86cd79943${rows.length}0${index}`.padEnd(24, '0'),
          isActive: true,
          isOnline: false,
          lastActiveAt: new Date('2026-12-30T10:00:00.000Z'),
          ...p,
          user: { id: p.userId, username: p.displayName.toLowerCase(), displayName: p.displayName, avatar: null, banner: null },
        })),
      };
      rows.push(row);
      return { ...row };
    }),
    findMany: jest.fn(async () => rows.filter((row) => row.type === 'direct').map(({ id }) => ({ id }))),
    updateMany: jest.fn(async () => ({ count: 0 })),
  };
}

async function build() {
  const app = Fastify({ logger: false });
  const conversation = inMemoryConversations();
  const prisma = {
    conversation,
    community: { findFirst: jest.fn<any>().mockResolvedValue({ createdBy: ADA, isPrivate: false, members: [] }) },
    communityMember: { findMany: jest.fn<any>().mockResolvedValue([ADA, BOB].map((userId) => ({ userId, isActive: true, leftAt: null }))) },
    participant: { findFirst: jest.fn<any>().mockResolvedValue(null), findMany: jest.fn<any>().mockResolvedValue([]), groupBy: jest.fn<any>().mockResolvedValue([]) },
    user: {
      findFirst: jest.fn<any>().mockResolvedValue(null),
      findMany: jest.fn<any>().mockResolvedValue([
        { id: ADA, displayName: 'Ada', username: 'ada', avatar: null },
        { id: BOB, displayName: 'Bob', username: 'bob', avatar: null },
        { id: EVE, displayName: 'Eve', username: 'eve', avatar: null },
      ]),
    },
  };
  const joined = jest.fn<any>().mockResolvedValue(undefined);
  app.decorate('socketIOHandler', {
    getManager: () => ({ getIO: () => ({ to: () => ({ emit: () => undefined }) }), joinUserToConversationRoom: joined }),
  } as never);
  registerClientMutationIdHook(app);
  app.decorate('mutationLogService', inMemoryMutationLog().service as never);
  registerCreateConversationRoute(app, prisma as never, async (req: FastifyRequest) => {
    const userId = req.headers['x-test-account'] ?? ADA;
    (req as any).authContext = { type: 'user', isAuthenticated: true, isAnonymous: false, userId, registeredUser: { id: userId, role: 'USER' } };
  });
  await app.ready();
  return { app, conversation, joined, prisma };
}

const GROUP = { type: 'group', title: 'Équipe', participantIds: [BOB] };
const keyed = { 'x-client-mutation-id': CMID };

const open = (app: FastifyInstance, headers: Record<string, string>, payload: Record<string, unknown> = GROUP) =>
  app.inject({ method: 'POST', url: '/conversations', headers, payload });

beforeEach(() => {
  mockBlocked.mockReset().mockResolvedValue(false);
  mockGroupCreation.mockClear();
  mockGiveBack.mockClear();
  mockSpend.mockReset().mockResolvedValue({ verdict: { allowed: true }, rendre: mockGiveBack });
  mockAdmit.mockReset().mockResolvedValue(undefined);
});

describe('POST /conversations — une clé, une conversation (#8682)', () => {
  it('le rejeu resert le même groupe : une création, une seule annonce, un seul crédit', async () => {
    const { app, conversation, joined } = await build();

    const first = await open(app, keyed);
    const announcedOnce = joined.mock.calls.length;
    const replay = await open(app, keyed);
    await app.close();

    expect([first.statusCode, replay.statusCode]).toEqual([201, 201]);
    expect(replay.json().data.id).toBe(first.json().data.id);
    expect(replay.json().data.title).toBe('Équipe');
    expect(replay.json().data.participants.map((p: Row) => p.userId)).toEqual([ADA, BOB]);
    expect(conversation.create).toHaveBeenCalledTimes(1);
    expect(joined).toHaveBeenCalledTimes(announcedOnce);
    expect(mockGroupCreation).toHaveBeenCalledTimes(1);
  });

  it('sans titre, le rejeu rend le même titre composé que la première réponse', async () => {
    const { app } = await build();
    const untitled = { type: 'group', participantIds: [BOB] };

    const first = await open(app, keyed, untitled);
    const replay = await open(app, keyed, untitled);
    await app.close();

    expect(first.json().data.title).toBeTruthy();
    expect(replay.json().data.title).toBe(first.json().data.title);
  });

  // #8970 — le `select` et l'appel portent les deux noms, sinon le titre ne peut dire que « @bob ».
  it('un membre sans nom affiché donne son prénom et son nom au titre, à la création comme au rejeu', () => {
    const member = { userId: BOB, user: { username: 'bob', displayName: null, firstName: 'Bob', lastName: 'Martin' } };
    expect(createdConversationTitle({ type: 'group', title: null, participants: [member] }, ADA)).toContain('Bob Martin');
    expect(CREATED_MEMBER_SELECT).toMatchObject({ displayName: true, username: true, firstName: true, lastName: true });
  });

  it('un tête-à-tête se rejoue aussi, sans second tête-à-tête', async () => {
    const { app, conversation } = await build();
    const direct = { type: 'direct', participantIds: [BOB] };

    const first = await open(app, keyed, direct);
    const replay = await open(app, keyed, direct);
    await app.close();

    expect(first.statusCode).toBe(201);
    expect(replay.json().data.id).toBe(first.json().data.id);
    expect(replay.json().data.title ?? null).toBeNull();
    expect(conversation.create).toHaveBeenCalledTimes(1);
  });

  it('un tête-à-tête ROUVERT consomme la clé comme une création : le rejeu le resert, sans rien créer', async () => {
    const { app, conversation, prisma } = await build();
    const direct = { type: 'direct', participantIds: [BOB] };
    const opened = await open(app, {}, direct);
    const existing = conversation.rows[0]!;
    prisma.participant.findMany.mockImplementation(sharedParticipations(existing.id));
    conversation.findFirst.mockImplementation(async ({ where }: Row) =>
      where.type === 'direct' || where.id === existing.id ? { ...existing } : null);

    const first = await open(app, keyed, direct);
    const replay = await open(app, keyed, direct);
    await app.close();

    expect(first.statusCode).toBe(200);
    expect(first.json().data.id).toBe(opened.json().data.id);
    expect(replay.json().data.id).toBe(opened.json().data.id);
    expect(conversation.create).toHaveBeenCalledTimes(1);
  });

  it('deux envois SIMULTANÉS de la même clé : une conversation, l’autre attend son tour (409)', async () => {
    const { app, conversation } = await build();

    const answers = await Promise.all([open(app, keyed), open(app, keyed)]);
    await app.close();

    expect(answers.map((answer) => answer.statusCode).sort()).toEqual([201, 409]);
    expect(answers.find((answer) => answer.statusCode === 409)?.json().code).toBe('MUTATION_IN_FLIGHT');
    expect(conversation.create).toHaveBeenCalledTimes(1);
  });

  it('la même clé d’un AUTRE compte ouvre la sienne, et ne reçoit jamais celle du premier', async () => {
    const { app, conversation } = await build();

    const ada = await open(app, keyed);
    const eve = await open(app, { ...keyed, 'x-test-account': EVE });
    await app.close();

    expect(eve.statusCode).toBe(201);
    expect(eve.json().data.id).not.toBe(ada.json().data.id);
    expect(eve.json().data.participants.map((p: Row) => p.userId)).toEqual([EVE, BOB]);
    expect(conversation.create).toHaveBeenCalledTimes(2);
  });

  it('sans la clé, rien ne change : deux envois, deux groupes', async () => {
    const { app, conversation } = await build();

    const answers = [await open(app, {}), await open(app, {})];
    await app.close();

    expect(answers.map((answer) => answer.statusCode)).toEqual([201, 201]);
    expect(conversation.create).toHaveBeenCalledTimes(2);
  });

  it('un refus ne consomme pas la clé : le blocage levé, le même envoi aboutit', async () => {
    const { app, conversation } = await build();
    const direct = { type: 'direct', participantIds: [BOB] };
    mockBlocked.mockResolvedValueOnce(true);

    const refused = await open(app, keyed, direct);
    const accepted = await open(app, keyed, direct);
    await app.close();

    expect(refused.statusCode).toBe(403);
    expect(accepted.statusCode).toBe(201);
    expect(conversation.create).toHaveBeenCalledTimes(1);
  });

  it('le budget de la communauté se paie une fois, et un rejeu ne le repaie pas', async () => {
    const { app } = await build();
    const salon = { ...GROUP, communityId: COMMUNITY };

    await open(app, keyed, salon);
    const replay = await open(app, keyed, salon);
    await app.close();

    expect(replay.statusCode).toBe(201);
    expect(mockSpend).toHaveBeenCalledTimes(1);
    expect(mockAdmit).toHaveBeenCalledTimes(1);
    expect(mockGiveBack).not.toHaveBeenCalled();
  });

  it('une panne APRÈS l’écriture ne rejoue pas la création : la reprise resert la conversation écrite', async () => {
    const { app, conversation } = await build();
    const salon = { ...GROUP, communityId: COMMUNITY };
    mockAdmit.mockRejectedValueOnce(new Error('panne Mongo'));

    const failed = await open(app, keyed, salon);
    const replay = await open(app, keyed, salon);
    await app.close();

    expect(failed.statusCode).toBe(500);
    expect(mockGiveBack).toHaveBeenCalledTimes(1);
    expect(replay.statusCode).toBe(201);
    expect(replay.json().data.id).toBe(conversation.rows[0]!.id);
    expect(conversation.create).toHaveBeenCalledTimes(1);
  });

  it('une conversation supprimée, ou quittée par son créateur, ne se resert pas : 410', async () => {
    const { app, conversation } = await build();
    await open(app, keyed);
    conversation.rows[0]!.participants[0].isActive = false;

    const left = await open(app, keyed);
    conversation.rows[0]!.participants[0].isActive = true;
    conversation.rows[0]!.deletedAt = new Date();
    conversation.rows[0]!.isActive = false;
    const deleted = await open(app, keyed);
    await app.close();

    expect([left.statusCode, deleted.statusCode]).toEqual([410, 410]);
    expect(left.json().code).toBe('MUTATION_RESULT_GONE');
    expect(conversation.create).toHaveBeenCalledTimes(1);
  });

  it('le rejeu ne sert ni la présence d’un membre, ni un membre parti', async () => {
    const { app, conversation } = await build();
    await open(app, keyed, { ...GROUP, participantIds: [BOB, EVE] });
    const [, bob, eve] = conversation.rows[0]!.participants;
    bob.isOnline = true;
    bob.lastActiveAt = new Date('2026-12-30T11:00:00.000Z');
    eve.isActive = false;

    const replay = await open(app, keyed, { ...GROUP, participantIds: [BOB, EVE] });
    await app.close();

    const served = replay.json().data.participants;
    expect(served.map((p: Row) => p.userId)).toEqual([ADA, BOB]);
    expect(served[1].isOnline ?? false).toBe(false);
    expect(served[1].lastActiveAt ?? null).toBeNull();
  });
});
