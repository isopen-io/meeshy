/**
 * Mode fantôme (#25120) — les portes NOMINATIVES d'accusés (« qui a reçu, qui a
 * lu, et quand ») sont RÉCIPROQUES et FERMÉES.
 *
 * - Un participant qui ne partage pas une trace n'y est pas nommé (déjà vrai
 *   pour la lecture, désormais lu par la loi `sharesTrace`).
 * - Un LECTEUR qui ne partage pas la trace n'y voit personne d'autre que
 *   lui-même : « chacune de ces configurations est réciproque ».
 * - Une préférence illisible RETIENT : la porte nomme moins, jamais plus.
 *
 * La loi et le cache sont ceux de la production, sur un double Prisma.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { MessageReadStatusService } from '../../../services/MessageReadStatusService';
import { clearPrivacyPreferencesCache } from '../../../services/preferences/privacy-cache';

jest.mock('../../../services/notifications/NotificationService', () => ({
  NotificationService: jest.fn().mockImplementation(() => ({
    markConversationNotificationsAsRead: jest.fn<any>().mockResolvedValue(0),
  })),
}));

const CONVERSATION = '507f1f77bcf86cd799439301';
const MESSAGE = '507f1f77bcf86cd799439302';
const ATTACHMENT = '507f1f77bcf86cd799439303';
const AUTHOR_P = '507f1f77bcf86cd799439311';
const AUTHOR_U = '507f1f77bcf86cd799439312';
const ALICE_P = '507f1f77bcf86cd799439313';
const ALICE_U = '507f1f77bcf86cd799439314';
const GUEST_P = '507f1f77bcf86cd799439315';

type Privacy = Record<string, boolean>;

function makePrisma(privacyByUser: Record<string, Privacy>, options: { preferencesFail?: boolean } = {}) {
  const createdAt = new Date('2026-12-01T10:00:00Z');
  const deliveredAt = new Date('2026-12-01T10:01:00Z');
  const readAt = new Date('2026-12-01T10:02:00Z');
  const participants = [
    { id: AUTHOR_P, userId: AUTHOR_U, displayName: 'Auteur', avatar: null, user: null },
    { id: ALICE_P, userId: ALICE_U, displayName: 'Alice', avatar: null, user: null },
    { id: GUEST_P, userId: null, displayName: 'Invité', avatar: null, user: null },
  ];
  const statusEntries = [ALICE_P, GUEST_P, AUTHOR_P].map((participantId) => ({
    participantId,
    viewedAt: readAt,
    downloadedAt: null,
    listenedAt: readAt,
    watchedAt: null,
    listenCount: 1,
    watchCount: 0,
    lastPlayPositionMs: 4000,
    listenedComplete: false,
    watchedComplete: false,
  }));
  const notIn = (where: { participantId?: { notIn?: string[] } }) => where.participantId?.notIn ?? [];
  return {
    message: { findUnique: jest.fn<any>().mockResolvedValue({ createdAt, conversationId: CONVERSATION, senderId: AUTHOR_P }) },
    conversationReadCursor: {
      findMany: jest.fn<any>().mockResolvedValue([
        { participantId: ALICE_P, lastDeliveredAt: deliveredAt, lastReadAt: readAt },
        { participantId: GUEST_P, lastDeliveredAt: deliveredAt, lastReadAt: readAt },
      ]),
    },
    messageStatusEntry: { findMany: jest.fn<any>().mockResolvedValue([]) },
    participant: {
      findMany: jest.fn(async ({ where }: { where: { id?: { in: string[] } } }) =>
        participants.filter((p) => !where.id || where.id.in.includes(p.id)),
      ),
    },
    messageAttachment: {
      findUnique: jest.fn<any>().mockResolvedValue({
        message: { createdAt, conversation: { participants: participants.map(({ id, userId }) => ({ id, userId })) } },
      }),
    },
    attachmentStatusEntry: {
      count: jest.fn(async ({ where }: { where: { participantId?: { notIn?: string[] } } }) =>
        statusEntries.filter((e) => !notIn(where).includes(e.participantId)).length,
      ),
      findMany: jest.fn(async ({ where }: { where: { participantId?: { notIn?: string[] } } }) =>
        statusEntries.filter((e) => !notIn(where).includes(e.participantId)),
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

const serviceOn = (prisma: ReturnType<typeof makePrisma>) => new MessageReadStatusService(prisma as never);

const namedIn = async (privacy: Record<string, Privacy>, viewerUserId: string | null, options = {}) =>
  (await serviceOn(makePrisma(privacy, options)).getMessageStatusDetails(MESSAGE, { viewerUserId })).statuses
    .map((row) => row.participantId)
    .sort();

describe('getMessageStatusDetails — réciproque et fermé (#25120)', () => {
  beforeEach(() => clearPrivacyPreferencesCache());

  it('par défaut, chacun est nommé (rétrocompatible)', async () => {
    expect(await namedIn({}, AUTHOR_U)).toEqual([ALICE_P, GUEST_P].sort());
  });

  it('un destinataire qui tait ses accusés de lecture n’est pas nommé', async () => {
    expect(await namedIn({ [ALICE_U]: { showReadReceipts: false } }, AUTHOR_U)).toEqual([GUEST_P]);
  });

  it('un destinataire qui tait ses accusés de RÉCEPTION n’est pas nommé non plus (la lecture exige la réception)', async () => {
    expect(await namedIn({ [ALICE_U]: { showDeliveryReceipts: false } }, AUTHOR_U)).toEqual([GUEST_P]);
  });

  it('un LECTEUR qui tait ses accusés ne voit plus ceux des autres — invité compris', async () => {
    expect(await namedIn({ [AUTHOR_U]: { showReadReceipts: false } }, AUTHOR_U)).toEqual([]);
  });

  it('le lecteur qui tait les siens garde SA ligne', async () => {
    expect(await namedIn({ [ALICE_U]: { showReadReceipts: false } }, ALICE_U)).toEqual([ALICE_P]);
  });

  it('la pagination ne compte que ce qui est servi', async () => {
    const page = await serviceOn(makePrisma({ [AUTHOR_U]: { showReadReceipts: false } })).getMessageStatusDetails(MESSAGE, {
      viewerUserId: AUTHOR_U,
    });
    expect(page.pagination).toMatchObject({ total: 0, hasMore: false });
  });

  it('préférences ILLISIBLES ⇒ aucun inscrit nommé (repli fermé)', async () => {
    expect(await namedIn({}, AUTHOR_U, { preferencesFail: true })).toEqual([]);
  });
});

describe('filterReadReceiptVisible — réciproque (#25120)', () => {
  beforeEach(() => clearPrivacyPreferencesCache());
  const identities = [
    { id: ALICE_P, userId: ALICE_U },
    { id: GUEST_P, userId: null },
    { id: AUTHOR_P, userId: AUTHOR_U },
  ];

  it('sans lecteur déclaré, seule la préférence du sujet compte', async () => {
    const visible = await serviceOn(makePrisma({ [ALICE_U]: { showReadReceipts: false } })).filterReadReceiptVisible(identities);
    expect(visible.map((p) => p.id).sort()).toEqual([AUTHOR_P, GUEST_P].sort());
  });

  it('un lecteur qui tait ses accusés ne voit que lui-même', async () => {
    const visible = await serviceOn(makePrisma({ [AUTHOR_U]: { showReadReceipts: false } })).filterReadReceiptVisible(identities, {
      viewerUserId: AUTHOR_U,
    });
    expect(visible.map((p) => p.id)).toEqual([AUTHOR_P]);
  });
});

describe('getAttachmentStatusDetails — la consommation d’un média est réciproque (#25120)', () => {
  beforeEach(() => clearPrivacyPreferencesCache());
  const consumersSeenBy = async (privacy: Record<string, Privacy>, viewerUserId: string) =>
    (await serviceOn(makePrisma(privacy)).getAttachmentStatusDetails(ATTACHMENT, { viewerUserId })).statuses
      .map((row) => row.participantId)
      .sort();

  it('un participant qui tait sa consommation de média n’y est pas nommé, ses accusés texte restant ouverts', async () => {
    expect(await consumersSeenBy({ [ALICE_U]: { showMediaConsumption: false } }, AUTHOR_U)).toEqual([AUTHOR_P, GUEST_P].sort());
  });

  it('un lecteur qui tait sa consommation ne voit plus celle des autres, seulement la sienne', async () => {
    expect(await consumersSeenBy({ [AUTHOR_U]: { showMediaConsumption: false } }, AUTHOR_U)).toEqual([AUTHOR_P]);
  });
});
