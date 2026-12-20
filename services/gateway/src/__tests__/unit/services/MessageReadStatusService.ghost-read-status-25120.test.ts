/**
 * Mode fantôme (#25120) — la fiche « qui a lu » des applications mobiles
 * (`GET /messages/:id/read-status`, `getMessageReadStatus`) obéit à la même loi
 * que sa jumelle `status-details` : RÉCIPROQUE et FERMÉE.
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
import { describe, it, expect, jest, beforeEach, afterAll } from '@jest/globals';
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

type FixtureOptions = { preferencesFail?: boolean; frozenEntries?: boolean };

function makePrisma(privacyByUser: Record<string, Privacy>, options: FixtureOptions = {}) {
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
    attachmentId: ATTACHMENT,
    viewedLanguages: ['fr'],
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
      findMany: jest.fn<any>().mockResolvedValue(
        options.frozenEntries
          ? []
          : [
              { participantId: ALICE_P, lastDeliveredAt: deliveredAt, lastReadAt: readAt },
              { participantId: GUEST_P, lastDeliveredAt: deliveredAt, lastReadAt: readAt },
            ],
      ),
    },
    messageStatusEntry: {
      findMany: jest.fn<any>().mockResolvedValue(
        options.frozenEntries
          ? [ALICE_P, GUEST_P].map((participantId) => ({
              participantId,
              deliveredAt,
              receivedAt: deliveredAt,
              readAt,
              viewedLanguages: ['fr'],
            }))
          : [],
      ),
    },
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


describe('getMessageReadStatus sous le mode fantôme (#25120)', () => {
  const CUTOVER_ENV = 'EXACT_READ_TRACKING_SINCE';
  const cutoverOfThisRunner = process.env[CUTOVER_ENV];
  beforeEach(() => {
    clearPrivacyPreferencesCache();
    delete process.env[CUTOVER_ENV];
  });
  afterAll(() => {
    if (cutoverOfThisRunner !== undefined) process.env[CUTOVER_ENV] = cutoverOfThisRunner;
  });
  const svc = (privacy: Record<string, Privacy>, opts: FixtureOptions = {}) => serviceOn(makePrisma(privacy, opts));
  const ids = (rows: ReadonlyArray<{ participantId: string }>) => rows.map((r) => r.participantId);

  it('préférences ILLISIBLES ⇒ la fiche ne nomme plus personne d’autre que le lecteur, invité compris, listes et médias', async () => {
    const res = await svc({}, { preferencesFail: true }).getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: AUTHOR_U });
    expect(ids(res.readBy)).toEqual([]);
    expect(ids(res.receivedBy)).toEqual([]);
    expect(ids(res.notSeenBy)).toEqual([]);
    expect(res.attachmentConsumption.flatMap((a) => ids(a.participants))).toEqual([AUTHOR_P]);
  });

  it('accusés FIGÉS par message (chemin de la production) : la même porte, réciprocité comprise', async () => {
    const open = await svc({}, { frozenEntries: true }).getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: AUTHOR_U });
    expect(ids(open.readBy).sort()).toEqual([ALICE_P, GUEST_P].sort());

    clearPrivacyPreferencesCache();
    const ghost = { [ALICE_U]: { showReadReceipts: false } };
    const servedToAuthor = await svc(ghost, { frozenEntries: true }).getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: AUTHOR_U });
    expect(ids(servedToAuthor.readBy)).toEqual([GUEST_P]);
    expect(ids(servedToAuthor.receivedBy)).toEqual([GUEST_P]);

    clearPrivacyPreferencesCache();
    const servedToGhost = await svc(ghost, { frozenEntries: true }).getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: ALICE_U });
    expect(ids(servedToGhost.readBy)).toEqual([ALICE_P]);
    expect(ids(servedToGhost.receivedBy)).toEqual([ALICE_P]);
    expect(ids(servedToGhost.notSeenBy)).toEqual([]);
  });

  it('non-régression : une participante qui tait sa lecture n’est nommée nulle part, et les compteurs se recalculent', async () => {
    const res = await svc({ [ALICE_U]: { showReadReceipts: false } }).getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: AUTHOR_U });
    expect(ids(res.readBy)).toEqual([GUEST_P]);
    expect(ids(res.receivedBy)).toEqual([GUEST_P]);
    expect(ids(res.notSeenBy)).toEqual([]);
    expect(res).toMatchObject({ totalMembers: 1, readCount: 1, receivedCount: 1, notSeenCount: 0 });
  });

  it('une participante qui tait sa consommation de média n’apparaît pas dans attachmentConsumption', async () => {
    const res = await svc({ [ALICE_U]: { showMediaConsumption: false } }).getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: AUTHOR_U });
    const named = res.attachmentConsumption.flatMap((a) => ids(a.participants));
    expect(named).not.toContain(ALICE_P);
    expect(named).toContain(GUEST_P);
    expect(ids(res.readBy)).toContain(ALICE_P);
  });

  it('réciprocité : un lecteur qui tait sa lecture ne voit que sa propre ligne, et aucun compteur (#25170)', async () => {
    const res = await svc({ [ALICE_U]: { showReadReceipts: false } }).getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: ALICE_U });
    expect(ids(res.readBy)).toEqual([ALICE_P]);
    expect(ids(res.receivedBy)).toEqual([ALICE_P]);
    expect(ids(res.notSeenBy)).toEqual([]);
    expect(res).toMatchObject({ totalMembers: 0, readCount: 0, receivedCount: 0, notSeenCount: 0 });
    expect(res.attachmentConsumption.flatMap((a) => ids(a.participants))).toEqual([ALICE_P]);
  });

  it('réciprocité : un lecteur qui tait sa consommation de média ne voit que la sienne', async () => {
    const res = await svc({ [ALICE_U]: { showMediaConsumption: false } }).getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: ALICE_U });
    expect(res.attachmentConsumption.flatMap((a) => ids(a.participants))).toEqual([ALICE_P]);
    expect(ids(res.readBy)).toEqual([ALICE_P, GUEST_P]);
  });

  it('non-régression : aucun réglage posé, tout le monde reste nommé', async () => {
    const res = await svc({}).getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: AUTHOR_U });
    expect(ids(res.readBy).sort()).toEqual([ALICE_P, GUEST_P].sort());
    expect(res.totalMembers).toBe(2);
  });
});

describe('getMessageReadStatus : « qui a vu » s’affiche, les compteurs ne parviennent pas à qui se tait (#25170)', () => {
  const CUTOVER_ENV = 'EXACT_READ_TRACKING_SINCE';
  const cutoverOfThisRunner = process.env[CUTOVER_ENV];
  beforeEach(() => {
    clearPrivacyPreferencesCache();
    delete process.env[CUTOVER_ENV];
  });
  afterAll(() => {
    if (cutoverOfThisRunner !== undefined) process.env[CUTOVER_ENV] = cutoverOfThisRunner;
  });
  const svc = (privacy: Record<string, Privacy>, opts: FixtureOptions = {}) => serviceOn(makePrisma(privacy, opts));
  const ids = (rows: ReadonlyArray<{ participantId: string }>) => rows.map((r) => r.participantId);
  const counters = (res: { totalMembers: number; receivedCount: number; readCount: number; notSeenCount: number }) => ({
    totalMembers: res.totalMembers,
    receivedCount: res.receivedCount,
    readCount: res.readCount,
    notSeenCount: res.notSeenCount,
  });

  it('un lecteur qui tait sa lecture ne reçoit pas un « lu par tous » fabriqué', async () => {
    const res = await svc({ [ALICE_U]: { showReadReceipts: false } }).getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: ALICE_U });
    expect(res.totalMembers > 0 && res.readCount >= res.totalMembers).toBe(false);
  });

  it('rien de retenu : `withheldForViewer` est vide et les compteurs sont servis', async () => {
    const res = await svc({}, { frozenEntries: true }).getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: AUTHOR_U });
    expect(res.withheldForViewer).toEqual([]);
    expect(counters(res)).toEqual({ totalMembers: 2, receivedCount: 2, readCount: 2, notSeenCount: 0 });
    expect(res.languageBreakdown).toEqual([{ language: 'fr', count: 2 }]);
  });

  it('destinataire qui tait sa lecture : sa ligne reste, chaque compteur et chaque répartition valent zéro, la cause est dite', async () => {
    const res = await svc({ [ALICE_U]: { showReadReceipts: false } }, { frozenEntries: true })
      .getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: ALICE_U });
    expect(res.withheldForViewer).toEqual(['delivery', 'read', 'mediaConsumption']);
    expect(counters(res)).toEqual({ totalMembers: 0, receivedCount: 0, readCount: 0, notSeenCount: 0 });
    expect(ids(res.readBy)).toEqual([ALICE_P]);
    expect(ids(res.receivedBy)).toEqual([ALICE_P]);
    expect(res.languageBreakdown).toEqual([]);
    expect(res.attachmentConsumption.map((a) => a.languageBreakdown)).toEqual([[]]);
    expect(res.attachmentConsumption.flatMap((a) => ids(a.participants))).toEqual([ALICE_P]);
  });

  it('auteur qui tait ses accusés, sur son propre message : tout vaut zéro, ni « personne n’a lu » ni « tout le monde a reçu » ne se déduit', async () => {
    const res = await svc({ [AUTHOR_U]: { showReadReceipts: false } }).getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: AUTHOR_U });
    expect(res.withheldForViewer).toEqual(['delivery', 'read', 'mediaConsumption']);
    expect(counters(res)).toEqual({ totalMembers: 0, receivedCount: 0, readCount: 0, notSeenCount: 0 });
    expect([...res.readBy, ...res.receivedBy, ...res.notSeenBy]).toEqual([]);
  });

  it('lecteur qui partage sa remise mais tait sa lecture : la remise des autres reste servie, pas leur lecture', async () => {
    const res = await svc({ [ALICE_U]: { showDeliveryReceipts: true, showReadReceipts: false } })
      .getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: ALICE_U });
    expect(res.withheldForViewer).toEqual(['read', 'mediaConsumption']);
    expect(ids(res.receivedBy).sort()).toEqual([ALICE_P, GUEST_P].sort());
    expect(ids(res.readBy)).toEqual([ALICE_P]);
    expect(counters(res)).toEqual({ totalMembers: 2, receivedCount: 2, readCount: 0, notSeenCount: 0 });
  });

  it('lecteur qui ne tait que sa consommation de média : les accusés restent comptés, la répartition des médias non', async () => {
    const res = await svc({ [ALICE_U]: { showMediaConsumption: false } }, { frozenEntries: true })
      .getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: ALICE_U });
    expect(res.withheldForViewer).toEqual(['mediaConsumption']);
    expect(counters(res)).toEqual({ totalMembers: 2, receivedCount: 2, readCount: 2, notSeenCount: 0 });
    expect(res.attachmentConsumption.map((a) => a.languageBreakdown)).toEqual([[]]);
  });

  it('préférences du lecteur ILLISIBLES : tout est retenu, et la réponse le dit', async () => {
    const res = await svc({}, { preferencesFail: true }).getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: ALICE_U });
    expect(res.withheldForViewer).toEqual(['delivery', 'read', 'mediaConsumption']);
    expect(counters(res)).toEqual({ totalMembers: 0, receivedCount: 0, readCount: 0, notSeenCount: 0 });
  });

  it('séparation remise / lecture du SUJET : une participante qui ne tait que sa lecture reste dans « Distribué » (#25121)', async () => {
    const res = await svc({ [ALICE_U]: { showDeliveryReceipts: true, showReadReceipts: false } })
      .getMessageReadStatus(MESSAGE, CONVERSATION, { viewerUserId: AUTHOR_U });
    expect(ids(res.receivedBy).sort()).toEqual([ALICE_P, GUEST_P].sort());
    expect(ids(res.readBy)).toEqual([GUEST_P]);
    expect(counters(res)).toEqual({ totalMembers: 2, receivedCount: 2, readCount: 1, notSeenCount: 0 });
  });
});
