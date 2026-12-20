/**
 * Mode fantôme, lot 2 (#25121) — les RÉSUMÉS d'accusés (`getConversationReadStatuses`,
 * `getLatestMessageSummary`) qui alimentent la liste des messages, `…/statuses`,
 * `…/receipts?detail=summary`, le détail d'un message, le rattrapage au join et
 * `read-status:updated`.
 *
 * - Dans un tête-à-tête, un compteur EST l'accusé nominatif : un lecteur qui
 *   tait une trace n'en reçoit aucun compteur.
 * - Remise et lecture se comptent à part : un sujet qui ne tait que sa lecture
 *   reste compté comme remis.
 * - Une préférence illisible RETIENT (fermé sur l'échec).
 * - Une seule lecture des préférences sur le chemin d'un groupe.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterAll } from '@jest/globals';
import { MessageReadStatusService } from '../../../services/MessageReadStatusService';
import { clearPrivacyPreferencesCache } from '../../../services/preferences/privacy-cache';

jest.mock('../../../services/notifications/NotificationService', () => ({
  NotificationService: jest.fn().mockImplementation(() => ({
    markConversationNotificationsAsRead: jest.fn<any>().mockResolvedValue(0),
  })),
}));

const CONVERSATION = '507f1f77bcf86cd799439401';
const MESSAGE = '507f1f77bcf86cd799439402';
const AUTHOR_P = '507f1f77bcf86cd799439411';
const AUTHOR_U = '507f1f77bcf86cd799439412';
const ALICE_P = '507f1f77bcf86cd799439413';
const ALICE_U = '507f1f77bcf86cd799439414';
const BOB_P = '507f1f77bcf86cd799439415';
const BOB_U = '507f1f77bcf86cd799439416';
const GUEST_P = '507f1f77bcf86cd799439417';

type Privacy = Record<string, boolean>;
type Party = { id: string; userId: string | null };

const DIRECT: ReadonlyArray<Party> = [
  { id: AUTHOR_P, userId: AUTHOR_U },
  { id: ALICE_P, userId: ALICE_U },
];
const GROUP: ReadonlyArray<Party> = [...DIRECT, { id: BOB_P, userId: BOB_U }, { id: GUEST_P, userId: null }];

function makePrisma(parties: ReadonlyArray<Party>, privacyByUser: Record<string, Privacy>, options: { preferencesFail?: boolean } = {}) {
  const createdAt = new Date('2026-12-01T10:00:00Z');
  const deliveredAt = new Date('2026-12-01T10:01:00Z');
  const readAt = new Date('2026-12-01T10:02:00Z');
  const message = { id: MESSAGE, createdAt, senderId: AUTHOR_P };
  const recipients = parties.filter((p) => p.id !== AUTHOR_P);
  return {
    message: {
      findMany: jest.fn<any>().mockResolvedValue([message]),
      findFirst: jest.fn<any>().mockResolvedValue(message),
    },
    participant: { findMany: jest.fn<any>().mockResolvedValue(parties.map((p) => ({ ...p }))) },
    conversationReadCursor: { findMany: jest.fn<any>().mockResolvedValue([]) },
    messageStatusEntry: {
      findMany: jest.fn<any>().mockResolvedValue(
        recipients.map((p) => ({ messageId: MESSAGE, participantId: p.id, deliveredAt, receivedAt: deliveredAt, readAt })),
      ),
    },
    userPreferences: {
      findMany: jest.fn(async ({ where }: { where: { userId: { in: string[] } } }) => {
        if (options.preferencesFail) throw new Error('mongo down');
        return where.userId.in.filter((id) => privacyByUser[id]).map((id) => ({ userId: id, privacy: privacyByUser[id] }));
      }),
    },
    userPreference: { findMany: jest.fn<any>().mockResolvedValue([]) },
  };
}

const READ_AT = new Date('2026-12-01T10:02:00Z');
const DELIVERED_AT = new Date('2026-12-01T10:01:00Z');

describe('les résumés d’accusés sous le mode fantôme (#25121)', () => {
  const CUTOVER_ENV = 'EXACT_READ_TRACKING_SINCE';
  const cutoverOfThisRunner = process.env[CUTOVER_ENV];
  beforeEach(() => {
    clearPrivacyPreferencesCache();
    delete process.env[CUTOVER_ENV];
  });
  afterAll(() => {
    if (cutoverOfThisRunner !== undefined) process.env[CUTOVER_ENV] = cutoverOfThisRunner;
  });

  const summaryFor = async (
    parties: ReadonlyArray<Party>,
    privacy: Record<string, Privacy>,
    viewerUserId: string | null,
    options: { preferencesFail?: boolean } = {},
  ) => {
    const svc = new MessageReadStatusService(makePrisma(parties, privacy, options) as never);
    return (await svc.getConversationReadStatuses(CONVERSATION, [MESSAGE], null, { viewerUserId })).get(MESSAGE);
  };

  describe('tête-à-tête', () => {
    it('non-régression : rien de retenu, le résumé est entier', async () => {
      expect(await summaryFor(DIRECT, {}, AUTHOR_U)).toEqual({
        totalMembers: 1,
        receivedCount: 1,
        readCount: 1,
        deliveredToAllAt: DELIVERED_AT,
        readByAllAt: READ_AT,
      });
    });

    it('un auteur qui tait sa lecture ne lit pas, par le compteur, la lecture de son pair', async () => {
      const row = await summaryFor(DIRECT, { [AUTHOR_U]: { showReadReceipts: false } }, AUTHOR_U);
      expect(row).toEqual({ totalMembers: 1, receivedCount: 0, readCount: 0, deliveredToAllAt: null, readByAllAt: null });
    });

    it('un auteur qui partage sa remise mais tait sa lecture lit la remise de son pair, pas sa lecture', async () => {
      const row = await summaryFor(DIRECT, { [AUTHOR_U]: { showDeliveryReceipts: true, showReadReceipts: false } }, AUTHOR_U);
      expect(row).toEqual({ totalMembers: 1, receivedCount: 1, readCount: 0, deliveredToAllAt: DELIVERED_AT, readByAllAt: null });
    });

    it('un pair qui ne tait que sa lecture reste compté comme remis', async () => {
      const row = await summaryFor(DIRECT, { [ALICE_U]: { showDeliveryReceipts: true, showReadReceipts: false } }, AUTHOR_U);
      expect(row).toEqual({ totalMembers: 1, receivedCount: 1, readCount: 0, deliveredToAllAt: DELIVERED_AT, readByAllAt: null });
    });

    it('préférences ILLISIBLES : le résumé retient tout, il ne publie rien sur la foi d’un incident', async () => {
      const row = await summaryFor(DIRECT, {}, AUTHOR_U, { preferencesFail: true });
      expect(row).toEqual({ totalMembers: 1, receivedCount: 0, readCount: 0, deliveredToAllAt: null, readByAllAt: null });
    });
  });

  describe('groupe', () => {
    it('non-régression : rien de retenu, le résumé compte les trois destinataires', async () => {
      expect(await summaryFor(GROUP, {}, AUTHOR_U)).toMatchObject({ totalMembers: 3, receivedCount: 3, readCount: 3, readByAllAt: READ_AT });
    });

    it('un lecteur qui tait ses accusés ne reçoit aucun compteur : seule l’audience entière reste au dénominateur', async () => {
      const row = await summaryFor(GROUP, { [BOB_U]: { showReadReceipts: false } }, BOB_U);
      expect(row).toEqual({ totalMembers: 3, receivedCount: 0, readCount: 0, deliveredToAllAt: null, readByAllAt: null });
    });

    it('un membre qui ne tait que sa lecture reste dans le numérateur de remise, pas dans celui de lecture', async () => {
      const row = await summaryFor(GROUP, { [BOB_U]: { showDeliveryReceipts: true, showReadReceipts: false } }, AUTHOR_U);
      expect(row).toEqual({ totalMembers: 3, receivedCount: 3, readCount: 2, deliveredToAllAt: DELIVERED_AT, readByAllAt: null });
    });

    it('un membre qui tait tout sort du décompte sans être nommé', async () => {
      const row = await summaryFor(GROUP, { [BOB_U]: { showReadReceipts: false } }, AUTHOR_U);
      expect(row).toEqual({ totalMembers: 2, receivedCount: 2, readCount: 2, deliveredToAllAt: DELIVERED_AT, readByAllAt: READ_AT });
    });

    it('performance : UNE seule lecture des préférences, lecteur compris', async () => {
      const prisma = makePrisma(GROUP, { [BOB_U]: { showDeliveryReceipts: true, showReadReceipts: false } });
      await new MessageReadStatusService(prisma as never).getConversationReadStatuses(CONVERSATION, [MESSAGE], null, { viewerUserId: ALICE_U });
      expect(prisma.userPreferences.findMany).toHaveBeenCalledTimes(1);
    });
  });

  describe('getLatestMessageSummary', () => {
    it('le rattrapage d’un lecteur qui tait ses accusés ne porte aucun compteur', async () => {
      const svc = new MessageReadStatusService(makePrisma(DIRECT, { [AUTHOR_U]: { showReadReceipts: false } }) as never);
      expect(await svc.getLatestMessageSummary(CONVERSATION, { viewerUserId: AUTHOR_U })).toEqual({
        totalMembers: 1,
        deliveredCount: 0,
        readCount: 0,
        messageId: MESSAGE,
      });
    });

    it('le résumé d’éventail (sans lecteur) sépare remise et lecture du sujet', async () => {
      const svc = new MessageReadStatusService(makePrisma(GROUP, { [BOB_U]: { showDeliveryReceipts: true, showReadReceipts: false } }) as never);
      expect(await svc.getLatestMessageSummary(CONVERSATION)).toEqual({ totalMembers: 3, deliveredCount: 3, readCount: 2, messageId: MESSAGE });
    });

    it('le résumé d’éventail est fermé sur l’échec des préférences', async () => {
      const svc = new MessageReadStatusService(makePrisma(GROUP, {}, { preferencesFail: true }) as never);
      expect(await svc.getLatestMessageSummary(CONVERSATION)).toEqual({ totalMembers: 1, deliveredCount: 1, readCount: 1, messageId: MESSAGE });
    });
  });
});

describe('getMessageStatusDetails : la remise se règle à part de la lecture (#25121)', () => {
  beforeEach(() => clearPrivacyPreferencesCache());

  function detailsPrisma(parties: ReadonlyArray<Party>, privacyByUser: Record<string, Privacy>) {
    const recipients = parties.filter((p) => p.id !== AUTHOR_P);
    return {
      message: {
        findUnique: jest.fn<any>().mockResolvedValue({ createdAt: new Date('2026-12-01T10:00:00Z'), conversationId: CONVERSATION, senderId: AUTHOR_P }),
      },
      conversationReadCursor: { findMany: jest.fn<any>().mockResolvedValue([]) },
      messageStatusEntry: {
        findMany: jest.fn<any>().mockResolvedValue(
          recipients.map((p) => ({ participantId: p.id, deliveredAt: DELIVERED_AT, receivedAt: DELIVERED_AT, readAt: READ_AT, readDevice: 'ios' })),
        ),
      },
      participant: {
        findMany: jest.fn<any>().mockResolvedValue(recipients.map((p) => ({ ...p, displayName: p.id, avatar: null, user: null }))),
      },
      userPreferences: {
        findMany: jest.fn(async ({ where }: { where: { userId: { in: string[] } } }) =>
          where.userId.in.filter((id) => privacyByUser[id]).map((id) => ({ userId: id, privacy: privacyByUser[id] }))),
      },
      userPreference: { findMany: jest.fn<any>().mockResolvedValue([]) },
    };
  }

  const detailsFor = async (parties: ReadonlyArray<Party>, privacy: Record<string, Privacy>, viewerUserId: string) => {
    const svc = new MessageReadStatusService(detailsPrisma(parties, privacy) as never);
    const { statuses } = await svc.getMessageStatusDetails(MESSAGE, { viewerUserId });
    return statuses.map((s) => ({ participantId: s.participantId, receivedAt: s.receivedAt, readAt: s.readAt, readDevice: s.readDevice }));
  };

  it('tête-à-tête : un pair qui ne tait que sa lecture reste servi comme remis, sans sa lecture', async () => {
    expect(await detailsFor(DIRECT, { [ALICE_U]: { showDeliveryReceipts: true, showReadReceipts: false } }, AUTHOR_U)).toEqual([
      { participantId: ALICE_P, receivedAt: DELIVERED_AT, readAt: null, readDevice: null },
    ]);
  });

  it('groupe : un lecteur qui partage la remise mais tait la lecture voit les remises, aucune lecture', async () => {
    expect(await detailsFor(GROUP, { [AUTHOR_U]: { showDeliveryReceipts: true, showReadReceipts: false } }, AUTHOR_U)).toEqual([
      { participantId: ALICE_P, receivedAt: DELIVERED_AT, readAt: null, readDevice: null },
      { participantId: BOB_P, receivedAt: DELIVERED_AT, readAt: null, readDevice: null },
      { participantId: GUEST_P, receivedAt: DELIVERED_AT, readAt: null, readDevice: null },
    ]);
  });

  it('groupe : un membre qui tait tout n’est pas servi du tout', async () => {
    const rows = await detailsFor(GROUP, { [BOB_U]: { showReadReceipts: false } }, AUTHOR_U);
    expect(rows.map((r) => r.participantId)).toEqual([ALICE_P, GUEST_P]);
  });
});
