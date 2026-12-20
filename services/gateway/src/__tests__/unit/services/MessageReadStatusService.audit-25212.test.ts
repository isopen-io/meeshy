/**
 * Audit adversarial du lot #25212 (#25121, #25217).
 *
 * 1. Une LECTURE tue ne repart pas par l'heure de REMISE. « On ne lit pas ce
 *    qu'on n'a pas reçu » fait de la lecture le dernier repli de la réception :
 *    pour un lecteur à qui la lecture du sujet est tue, ce repli servait
 *    l'instant exact de la lecture sous le nom « remis à ».
 * 2. « À tous » veut dire toute l'audience. Un lecteur qui retient sa remise ne
 *    compte que ses Sangs : le dénominateur reste l'audience entière, sinon
 *    « lu par mes Sangs » se lit « lu par tous » chez les clients.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { MessageReadStatusService } from '../../../services/MessageReadStatusService';
import { clearPrivacyPreferencesCache } from '../../../services/preferences/privacy-cache';
import { bloodBondWorld, sangRelation } from '../../helpers/blood-bond-world';

jest.mock('../../../services/notifications/NotificationService', () => ({
  NotificationService: jest.fn().mockImplementation(() => ({
    markConversationNotificationsAsRead: jest.fn<any>().mockResolvedValue(0),
  })),
}));

type Party = { readonly p: string; readonly u: string };

const CONVERSATION = '507f1f77bcf86cd799439901';
const MESSAGE = '507f1f77bcf86cd799439902';
const AUTHOR: Party = { p: '507f1f77bcf86cd799439911', u: '507f1f77bcf86cd799439912' };
const BOB: Party = { p: '507f1f77bcf86cd799439913', u: '507f1f77bcf86cd799439914' };
const CREATED_AT = new Date('2026-12-01T10:00:00Z');
const DELIVERED_AT = new Date('2026-12-01T10:01:05.000Z');
const READ_AT = new Date('2026-12-01T10:02:37.123Z');

const row = (x: Party, name: string) => ({ id: x.p, userId: x.u, displayName: name, avatar: null, user: null });
const message = { id: MESSAGE, createdAt: CREATED_AT, senderId: AUTHOR.p, conversationId: CONVERSATION };
const frozenRead = (x: Party, over: Record<string, unknown> = {}) => ({
  messageId: MESSAGE,
  participantId: x.p,
  deliveredAt: null,
  receivedAt: null,
  readAt: READ_AT,
  readDevice: 'ios',
  viewedLanguages: [],
  ...over,
});

function world(seed: {
  readonly parties: ReadonlyArray<Party>;
  readonly privacy?: Record<string, Record<string, boolean>>;
  readonly relations?: ReadonlyArray<ReturnType<typeof sangRelation>>;
  readonly cursors?: ReadonlyArray<Record<string, unknown>>;
  readonly frozen?: ReadonlyArray<Record<string, unknown>>;
}) {
  const base = bloodBondWorld({
    users: seed.parties.map((x) => ({ id: x.u })),
    privacy: seed.privacy ?? {},
    relations: [...(seed.relations ?? [])],
  });
  return new MessageReadStatusService({
    ...base.prisma,
    message: {
      findMany: jest.fn<any>().mockResolvedValue([message]),
      findFirst: jest.fn<any>().mockResolvedValue(message),
      findUnique: jest.fn<any>().mockResolvedValue(message),
    },
    participant: { findMany: jest.fn<any>().mockResolvedValue(seed.parties.map((x, i) => row(x, `P${i}`))) },
    conversationReadCursor: { findMany: jest.fn<any>().mockResolvedValue([...(seed.cursors ?? [])]) },
    messageStatusEntry: { findMany: jest.fn<any>().mockResolvedValue([...(seed.frozen ?? [])]) },
    attachmentStatusEntry: { findMany: jest.fn<any>().mockResolvedValue([]) },
  } as never);
}

const readHidden = { [BOB.u]: { showDeliveryReceipts: true, showReadReceipts: false } };
const shapes = [
  ['un gel de lecture sans gel de remise', { frozen: [frozenRead(BOB)] }],
  ['un curseur de lecture sans curseur de remise', { cursors: [{ participantId: BOB.p, lastReadAt: READ_AT, lastDeliveredAt: null }] }],
] as const;

beforeEach(() => {
  clearPrivacyPreferencesCache();
  delete process.env.EXACT_READ_TRACKING_SINCE;
});

describe('une lecture tue ne repart pas par l’heure de remise (#25121)', () => {
  it.each(shapes)('la fiche « qui a vu » ne sert ni la lecture ni son instant — %s', async (_label, evidence) => {
    const service = world({ parties: [AUTHOR, BOB], privacy: readHidden, ...evidence });

    const sheet = await service.getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: AUTHOR.u });

    expect(sheet.readBy).toEqual([]);
    expect(sheet.receivedBy).toEqual([]);
    expect(JSON.stringify(sheet)).not.toContain(READ_AT.toISOString());
  });

  it.each(shapes)('le résumé ne compte ni lecture ni remise, et n’affirme rien « à tous » — %s', async (_label, evidence) => {
    const service = world({ parties: [AUTHOR, BOB], privacy: readHidden, ...evidence });

    const summary = (await service.getConversationReadStatuses(CONVERSATION, [MESSAGE], null, { viewerUserId: AUTHOR.u })).get(MESSAGE);

    expect(summary).toEqual({ totalMembers: 1, receivedCount: 0, readCount: 0, deliveredToAllAt: null, readByAllAt: null });
  });

  it('le détail par participant ne sert pas l’instant de la lecture sous « reçu à »', async () => {
    const service = world({ parties: [AUTHOR, BOB], privacy: readHidden, frozen: [frozenRead(BOB)] });

    const page = await service.getMessageStatusDetails(MESSAGE, { viewerUserId: AUTHOR.u });

    expect(JSON.stringify(page)).not.toContain(READ_AT.toISOString());
    expect(page.statuses.map((s: { readAt: unknown; receivedAt: unknown }) => [s.readAt, s.receivedAt])).toEqual([[null, null]]);
  });

  it('une vraie remise reste servie à son heure quand la lecture est tue', async () => {
    const service = world({
      parties: [AUTHOR, BOB],
      privacy: readHidden,
      frozen: [frozenRead(BOB, { deliveredAt: DELIVERED_AT, receivedAt: DELIVERED_AT })],
    });

    const sheet = await service.getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: AUTHOR.u });

    expect(sheet.readBy).toEqual([]);
    expect(sheet.receivedBy.map((r) => r.receivedAt.toISOString())).toEqual([DELIVERED_AT.toISOString()]);
  });

  it.each([
    ['le pair partage sa lecture', () => world({ parties: [AUTHOR, BOB], frozen: [frozenRead(BOB)] })],
    [
      'le pair la tait, mais le lecteur est son Sang',
      () => world({ parties: [AUTHOR, BOB], privacy: readHidden, relations: [sangRelation(AUTHOR.u, BOB.u)], frozen: [frozenRead(BOB)] }),
    ],
  ] as const)('le repli « lu ⇒ reçu » tient pour qui a le droit de voir la lecture : %s', async (_label, build) => {
    const sheet = await build().getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: AUTHOR.u });

    expect(sheet.readBy.map((r) => r.participantId)).toEqual([BOB.p]);
    expect(sheet.receivedBy.map((r) => r.receivedAt.toISOString())).toEqual([READ_AT.toISOString()]);
  });
});

describe('« à tous » veut dire toute l’audience (#25217)', () => {
  const SANG: Party = { p: '507f1f77bcf86cd7994399b1', u: '507f1f77bcf86cd7994399b2' };
  const others: ReadonlyArray<Party> = [0, 1, 2].map((i) => ({
    p: `507f1f77bcf86cd7994399c${i}`,
    u: `507f1f77bcf86cd7994399d${i}`,
  }));
  const ghost = { [AUTHOR.u]: { showDeliveryReceipts: false, showReadReceipts: false } };
  const fullRead = (x: Party) => frozenRead(x, { deliveredAt: READ_AT, receivedAt: READ_AT });

  it('un auteur fantôme dont un seul Sang a lu, parmi quatre destinataires, ne lit pas « lu par tous »', async () => {
    const service = world({
      parties: [AUTHOR, SANG, ...others],
      privacy: ghost,
      relations: [sangRelation(AUTHOR.u, SANG.u)],
      frozen: [fullRead(SANG)],
    });

    const summary = (await service.getConversationReadStatuses(CONVERSATION, [MESSAGE], null, { viewerUserId: AUTHOR.u })).get(MESSAGE);

    expect(summary).toEqual({ totalMembers: 4, receivedCount: 1, readCount: 1, deliveredToAllAt: null, readByAllAt: null });
  });

  it('un auteur fantôme dont tous les destinataires sont ses Sangs lit « lu par tous » quand tous ont lu', async () => {
    const service = world({
      parties: [AUTHOR, SANG, others[0]],
      privacy: ghost,
      relations: [sangRelation(AUTHOR.u, SANG.u), sangRelation(AUTHOR.u, others[0].u)],
      frozen: [fullRead(SANG), fullRead(others[0])],
    });

    const summary = (await service.getConversationReadStatuses(CONVERSATION, [MESSAGE], null, { viewerUserId: AUTHOR.u })).get(MESSAGE);

    expect(summary).toEqual({ totalMembers: 2, receivedCount: 2, readCount: 2, deliveredToAllAt: READ_AT, readByAllAt: READ_AT });
  });

  it('un lecteur qui partage garde le dénominateur de ceux qui partagent avec lui', async () => {
    const service = world({
      parties: [AUTHOR, SANG, others[0]],
      privacy: { [others[0].u]: { showDeliveryReceipts: false, showReadReceipts: false } },
      frozen: [fullRead(SANG), fullRead(others[0])],
    });

    const summary = (await service.getConversationReadStatuses(CONVERSATION, [MESSAGE], null, { viewerUserId: AUTHOR.u })).get(MESSAGE);

    expect(summary).toEqual({ totalMembers: 1, receivedCount: 1, readCount: 1, deliveredToAllAt: READ_AT, readByAllAt: READ_AT });
  });

  it('la fiche d’un auteur fantôme garde le dénominateur de toute l’audience, comme le résumé', async () => {
    const service = world({
      parties: [AUTHOR, SANG, ...others],
      privacy: ghost,
      relations: [sangRelation(AUTHOR.u, SANG.u)],
      frozen: [fullRead(SANG)],
    });

    const sheet = await service.getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: AUTHOR.u });

    expect({ totalMembers: sheet.totalMembers, receivedCount: sheet.receivedCount, readCount: sheet.readCount }).toEqual({
      totalMembers: 4,
      receivedCount: 1,
      readCount: 1,
    });
    expect(sheet.readBy.map((r) => r.participantId)).toEqual([SANG.p]);
  });

  it('c’est la REMISE retenue qui élargit le dénominateur, pas la lecture retenue', async () => {
    const service = world({
      parties: [AUTHOR, SANG, others[0]],
      privacy: {
        [AUTHOR.u]: { showDeliveryReceipts: true, showReadReceipts: false },
        [others[0].u]: { showDeliveryReceipts: false, showReadReceipts: false },
      },
      frozen: [fullRead(SANG), fullRead(others[0])],
    });

    const summary = (await service.getConversationReadStatuses(CONVERSATION, [MESSAGE], null, { viewerUserId: AUTHOR.u })).get(MESSAGE);

    expect(summary).toEqual({ totalMembers: 1, receivedCount: 1, readCount: 0, deliveredToAllAt: READ_AT, readByAllAt: null });
  });
});
