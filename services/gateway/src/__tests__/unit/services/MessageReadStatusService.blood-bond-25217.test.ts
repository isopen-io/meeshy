/**
 * « La configuration fantôme ne s'applique pas au Sang » (#25217) — les portes
 * d'accusés du service : la fiche « qui a vu », les résumés (compteurs) et le
 * détail par participant.
 *
 * - Un LECTEUR fantôme reçoit quand même ses Sangs, et ses compteurs ne
 *   comptent qu'eux (0 s'il n'en a pas dans la conversation).
 * - Un SUJET fantôme est servi à ses Sangs, à eux seuls.
 * - `withheldForViewer` reste dit : le réglage du lecteur retient la trace.
 * - Personne ne retient rien : aucune lecture de niveaux.
 * - Un mineur du Sang est servi comme un adulte (#25223).
 *
 * Les niveaux se lisent par la VRAIE loi (`niveauxParmi`) sur un monde en
 * mémoire ; aucun double ne décide qui est du Sang.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterAll } from '@jest/globals';
import { MessageReadStatusService } from '../../../services/MessageReadStatusService';
import { clearPrivacyPreferencesCache } from '../../../services/preferences/privacy-cache';
import { bloodBondWorld, sangRelation, type WorldPrivacy } from '../../helpers/blood-bond-world';

jest.mock('../../../services/notifications/NotificationService', () => ({
  NotificationService: jest.fn().mockImplementation(() => ({
    markConversationNotificationsAsRead: jest.fn<any>().mockResolvedValue(0),
  })),
}));

const CONVERSATION = '507f1f77bcf86cd799439501';
const MESSAGE = '507f1f77bcf86cd799439502';
const AUTHOR_P = '507f1f77bcf86cd799439511';
const AUTHOR_U = '507f1f77bcf86cd799439512';
const SANG_P = '507f1f77bcf86cd799439513';
const SANG_U = '507f1f77bcf86cd799439514';
const BOB_P = '507f1f77bcf86cd799439515';
const BOB_U = '507f1f77bcf86cd799439516';

const CREATED_AT = new Date('2026-12-01T10:00:00Z');
const DELIVERED_AT = new Date('2026-12-01T10:01:00Z');
const READ_AT = new Date('2026-12-01T10:02:00Z');

const PARTIES = [
  { id: AUTHOR_P, userId: AUTHOR_U, displayName: 'Auteur', avatar: null, user: null },
  { id: SANG_P, userId: SANG_U, displayName: 'Sang', avatar: null, user: null },
  { id: BOB_P, userId: BOB_U, displayName: 'Bob', avatar: null, user: null },
];

const GHOST = { showReadReceipts: false, showDeliveryReceipts: false, showMediaConsumption: false };

const ADULT = new Date('1990-01-01T00:00:00.000Z');
const MINOR = new Date('2013-06-01T00:00:00.000Z');

function makeService(privacy: WorldPrivacy, options: { readonly sang?: boolean; readonly sangIsMinor?: boolean } = {}) {
  const world = bloodBondWorld({
    users: [
      { id: AUTHOR_U, birthDate: ADULT },
      { id: SANG_U, birthDate: options.sangIsMinor ? MINOR : ADULT },
      { id: BOB_U, birthDate: ADULT },
    ],
    relations: options.sang === false ? [] : [sangRelation(AUTHOR_U, SANG_U)],
    privacy,
  });
  const message = { id: MESSAGE, createdAt: CREATED_AT, senderId: AUTHOR_P, conversationId: CONVERSATION };
  const prisma = {
    ...world.prisma,
    message: {
      findMany: jest.fn<any>().mockResolvedValue([message]),
      findFirst: jest.fn<any>().mockResolvedValue(message),
      findUnique: jest.fn<any>().mockResolvedValue(message),
    },
    participant: {
      findMany: jest.fn(async ({ where }: { where: { id?: { in: string[] } } }) =>
        PARTIES.filter((p) => !where.id || where.id.in.includes(p.id)).map((p) => ({ ...p })),
      ),
    },
    conversationReadCursor: { findMany: jest.fn<any>().mockResolvedValue([]) },
    messageStatusEntry: {
      findMany: jest.fn<any>().mockResolvedValue(
        [SANG_P, BOB_P].map((participantId) => ({
          messageId: MESSAGE,
          participantId,
          deliveredAt: DELIVERED_AT,
          receivedAt: DELIVERED_AT,
          readAt: READ_AT,
          readDevice: 'ios',
          viewedLanguages: ['fr'],
        })),
      ),
    },
    attachmentStatusEntry: { findMany: jest.fn<any>().mockResolvedValue([]) },
  };
  return { service: new MessageReadStatusService(prisma as never), levelReads: world.levelReads };
}

describe('le Sang face au mode fantôme, côté service (#25217)', () => {
  const CUTOVER_ENV = 'EXACT_READ_TRACKING_SINCE';
  const cutoverOfThisRunner = process.env[CUTOVER_ENV];
  beforeEach(() => {
    clearPrivacyPreferencesCache();
    delete process.env[CUTOVER_ENV];
  });
  afterAll(() => {
    if (cutoverOfThisRunner !== undefined) process.env[CUTOVER_ENV] = cutoverOfThisRunner;
  });

  describe('la fiche « qui a vu »', () => {
    it('un lecteur fantôme reçoit quand même son Sang, compte lui seul sur toute l’audience, et la cause reste dite', async () => {
      const { service } = makeService({ [AUTHOR_U]: GHOST });
      const sheet = await service.getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: AUTHOR_U });
      expect(sheet.readBy.map((row) => row.participantId)).toEqual([SANG_P]);
      expect(sheet.receivedBy.map((row) => row.participantId)).toEqual([SANG_P]);
      expect({ totalMembers: sheet.totalMembers, receivedCount: sheet.receivedCount, readCount: sheet.readCount }).toEqual({
        totalMembers: 2,
        receivedCount: 1,
        readCount: 1,
      });
      expect(sheet.withheldForViewer).toEqual(['delivery', 'read', 'mediaConsumption']);
    });

    it('un lecteur fantôme SANS Sang dans la conversation ne compte rien', async () => {
      const { service } = makeService({ [AUTHOR_U]: GHOST }, { sang: false });
      const sheet = await service.getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: AUTHOR_U });
      expect(sheet.readBy).toEqual([]);
      expect({ totalMembers: sheet.totalMembers, readCount: sheet.readCount }).toEqual({ totalMembers: 0, readCount: 0 });
    });

    it('un sujet fantôme est servi à son Sang, et à lui seul', async () => {
      const { service } = makeService({ [SANG_U]: GHOST });
      const toSang = await service.getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: AUTHOR_U });
      const toBob = await service.getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: BOB_U });
      expect(toSang.readBy.map((row) => row.participantId)).toEqual([SANG_P, BOB_P]);
      expect(toSang.readCount).toBe(2);
      expect(toBob.readBy.map((row) => row.participantId)).toEqual([BOB_P]);
    });
  });

  describe('les résumés (compteurs)', () => {
    const summaryFor = async (privacy: WorldPrivacy, viewerUserId: string, options: { readonly sang?: boolean } = {}) =>
      (await makeService(privacy, options).service.getConversationReadStatuses(CONVERSATION, [MESSAGE], null, { viewerUserId })).get(MESSAGE);

    it('un lecteur fantôme compte ses seuls Sangs, sans rien affirmer « à tous » tant qu’ils ne sont pas toute l’audience', async () => {
      expect(await summaryFor({ [AUTHOR_U]: GHOST }, AUTHOR_U)).toEqual({
        totalMembers: 2,
        receivedCount: 1,
        readCount: 1,
        deliveredToAllAt: null,
        readByAllAt: null,
      });
    });

    it('un lecteur fantôme sans Sang dans la conversation compte zéro', async () => {
      expect(await summaryFor({ [AUTHOR_U]: GHOST }, AUTHOR_U, { sang: false })).toEqual({
        totalMembers: 0,
        receivedCount: 0,
        readCount: 0,
        deliveredToAllAt: null,
        readByAllAt: null,
      });
    });

    it('un sujet fantôme est compté pour son Sang, pas pour les autres', async () => {
      expect((await summaryFor({ [SANG_U]: GHOST }, AUTHOR_U))?.readCount).toBe(2);
      expect((await summaryFor({ [SANG_U]: GHOST }, BOB_U))?.totalMembers).toBe(1);
    });
  });

  describe('le détail par participant', () => {
    it('un lecteur fantôme y voit son Sang, remise et lecture', async () => {
      const { service } = makeService({ [AUTHOR_U]: GHOST });
      const { statuses } = await service.getMessageStatusDetails(MESSAGE, { viewerUserId: AUTHOR_U });
      expect(statuses.map((s) => ({ participantId: s.participantId, receivedAt: s.receivedAt, readAt: s.readAt }))).toEqual([
        { participantId: SANG_P, receivedAt: DELIVERED_AT, readAt: READ_AT },
      ]);
    });
  });

  describe('un mineur du Sang subit les règles du Sang (#25223)', () => {
    it('fiche : un lecteur adulte fantôme reçoit son Sang mineur, et un sujet mineur fantôme est servi à son Sang', async () => {
      const readerGhost = await makeService({ [AUTHOR_U]: GHOST }, { sangIsMinor: true }).service.getMessageReadStatus(
        MESSAGE,
        CONVERSATION,
        { viewerUserId: AUTHOR_U },
      );
      clearPrivacyPreferencesCache();
      const subjectGhost = await makeService({ [SANG_U]: GHOST }, { sangIsMinor: true }).service.getMessageReadStatus(
        MESSAGE,
        CONVERSATION,
        { viewerUserId: AUTHOR_U },
      );
      expect(readerGhost.readBy.map((row) => row.participantId)).toEqual([SANG_P]);
      expect(subjectGhost.readBy.map((row) => row.participantId)).toEqual([SANG_P, BOB_P]);
    });

    it('compteurs : le Sang mineur est compté pour un lecteur fantôme', async () => {
      const { service } = makeService({ [AUTHOR_U]: GHOST }, { sangIsMinor: true });
      const row = (await service.getConversationReadStatuses(CONVERSATION, [MESSAGE], null, { viewerUserId: AUTHOR_U })).get(MESSAGE);
      expect(row?.readCount).toBe(1);
    });
  });

  describe('le coût', () => {
    it('personne ne retient rien : AUCUNE lecture de niveaux, sur aucune des trois portes', async () => {
      const { service, levelReads } = makeService({});
      await service.getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: AUTHOR_U });
      await service.getConversationReadStatuses(CONVERSATION, [MESSAGE], null, { viewerUserId: AUTHOR_U });
      await service.getMessageStatusDetails(MESSAGE, { viewerUserId: AUTHOR_U });
      expect(levelReads).not.toHaveBeenCalled();
    });

    it('quelqu’un retient : UNE lecture de niveaux par requête, jamais une par participant', async () => {
      const { service, levelReads } = makeService({ [AUTHOR_U]: GHOST });
      await service.getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: AUTHOR_U });
      expect(levelReads).toHaveBeenCalledTimes(1);
    });
  });
});
