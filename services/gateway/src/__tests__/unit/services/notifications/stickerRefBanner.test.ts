/**
 * #23142 (G4b) — la bannière d'un message STICKER par référence dit « Sticker » et ce que le sticker
 * montre (`alt` du manifeste, glyphe, titre du fournisseur), sur les TROIS éventails — message, réponse,
 * mention. Le texte du message, qui est celui du sticker, ne compte pour aucun mot ; un sticker de
 * bibliothèque ne dit pas son `alt`, écrit par son auteur (#14309) ; et rien d'autre ne part à côté :
 * aucune adresse d'actif dans la charge push.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

import { NotificationService } from '../../../../services/notifications/NotificationService';

jest.mock('../../../../utils/logger-enhanced', () => ({
  ...jest.requireActual<Record<string, unknown>>('../../../../utils/logger-enhanced'),
  notificationLogger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
  securityLogger: { logViolation: jest.fn() },
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }) },
}));



const CONV_ID = '507f1f77bcf86cd799439022';
const MSG_ID = '507f1f77bcf86cd799439051';
const REPLIED_MSG_ID = '507f1f77bcf86cd799439052';
const SENDER_USER_ID = '507f1f77bcf86cd799439041';
const RECIPIENT_ID = '507f1f77bcf86cd799439043';
const OTHER_RECIPIENT_ID = '507f1f77bcf86cd799439044';

function makePrisma(conversationMode: string | null | undefined = undefined) {
  return {
    message: {
      findUnique: jest.fn<any>().mockResolvedValue({
        deletedAt: null,
        expiresAt: null,
        createdAt: new Date('2026-11-02T10:00:00Z'),
        messageType: 'text',
        translations: null,
        originalLanguage: 'fr',
      }),
    },
    notification: {
      create: jest.fn<any>().mockImplementation((args: any) => ({ id: 'notif_created', ...args.data })),
      findMany: jest.fn<any>(),
      findUnique: jest.fn<any>(),
      update: jest.fn<any>(),
      updateMany: jest.fn<any>(),
      delete: jest.fn<any>(),
      deleteMany: jest.fn<any>(),
      count: jest.fn<any>().mockResolvedValue(0),
    },
    user: {
      findUnique: jest.fn<any>().mockImplementation(({ where }: any) =>
        Promise.resolve(
          where?.id === SENDER_USER_ID
            ? { id: SENDER_USER_ID, username: 'alice', displayName: 'Alice', avatar: null }
            : { id: where?.id, username: 'bob', displayName: 'Bob', avatar: null, systemLanguage: 'fr' }
        )
      ),
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
    conversation: {
      findUnique: jest.fn<any>().mockResolvedValue({
        title: 'Salon',
        type: 'group',
        avatar: null,
        ...(conversationMode === undefined ? {} : { encryptionMode: conversationMode }),
      }),
    },
    userPreferences: { findUnique: jest.fn<any>().mockResolvedValue(null) },
    userConversationPreferences: { findMany: jest.fn<any>().mockResolvedValue([]) },
  } as any;
}

function makeService(conversationMode: string | null | undefined = undefined) {
  const prisma = makePrisma(conversationMode);
  const sendToUser = jest.fn<any>().mockResolvedValue(undefined);
  const service = new NotificationService(prisma);
  service.setSocketIO({
    to: jest.fn<any>().mockReturnThis(),
    in: jest.fn<any>().mockReturnThis(),
    fetchSockets: jest.fn<any>().mockResolvedValue([]),
    emit: jest.fn<any>(),
  } as any);
  service.setPushNotificationService({ sendToUser } as any);
  return { service, sendToUser, prisma };
}


import type { NotificationContentDetail } from '@meeshy/shared/types/notification-content-detail';
import { resolveContentDetail } from '../../../../services/notifications/content-detail';

const sticker = async (ref: Record<string, unknown>, emoji?: string): Promise<NotificationContentDetail> => {
  const detail = await resolveContentDetail(
    { text: 'Coucou', metadata: { sticker: { ...(emoji ? { emoji } : {}), ref } }, storyReplyToId: null, firstAttachment: undefined },
    async () => null,
  );
  if (!detail) throw new Error('aucun détail');
  return detail;
};

const runners = [
  ['createMessageNotification', (service: NotificationService, contentDetail: NotificationContentDetail) =>
    service.createMessageNotification({ recipientUserId: RECIPIENT_ID, senderId: SENDER_USER_ID, messageId: MSG_ID, conversationId: CONV_ID, messagePreview: 'Coucou', contentDetail } as any)],
  ['createReplyNotification', (service: NotificationService, contentDetail: NotificationContentDetail) =>
    service.createReplyNotification({ recipientUserId: RECIPIENT_ID, replierUserId: SENDER_USER_ID, messageId: MSG_ID, conversationId: CONV_ID, messagePreview: 'Coucou', originalMessageId: REPLIED_MSG_ID, contentDetail } as any)],
  ['createMentionNotification', (service: NotificationService, contentDetail: NotificationContentDetail) =>
    service.createMentionNotification({ mentionedUserId: RECIPIENT_ID, mentionerUserId: SENDER_USER_ID, messageId: MSG_ID, conversationId: CONV_ID, messagePreview: 'Coucou', contentDetail } as any)],
] as const;

const PACK = { kind: 'pack', pack: 'mee', rev: 1, key: 'coucou', alt: '👋' };

describe.each(runners)('%s — un sticker par référence', (_name, run) => {
  it('dit « Sticker · alt » pour un pack, sans « Message texte »', async () => {
    const { service, sendToUser } = makeService();
    await run(service, await sticker(PACK));
    expect(sendToUser.mock.calls[0]?.[0]?.payload?.body).toBe('Sticker · 👋');
  });

  it('ne dit pas l’alt d’un sticker de bibliothèque, écrit par son auteur', async () => {
    const { service, sendToUser } = makeService();
    await run(service, await sticker({ kind: 'user', id: 'c'.repeat(32), alt: 'ma tante au marché' }));
    expect(sendToUser.mock.calls[0]?.[0]?.payload?.body).toBe('Sticker');
    expect(JSON.stringify(sendToUser.mock.calls[0]?.[0]?.payload)).not.toContain('tante');
  });

  it("ne laisse partir aucune adresse d'actif dans la charge push", async () => {
    const { service, sendToUser } = makeService();
    await run(service, await sticker(PACK));
    const payload = sendToUser.mock.calls[0]?.[0]?.payload ?? {};
    expect(JSON.stringify(payload)).not.toMatch(/https?:|\/stickers\/|\.lottie|\.webp|mee\/1/);
    expect(payload.data?.attachmentUrl ?? '').toBe('');
    expect(payload.data?.imageURL ?? '').toBe('');
  });
});

describe('le détail d’un sticker par référence', () => {
  it('un emoji dit son glyphe', async () => {
    expect((await sticker({ kind: 'emoji', key: '1f44b' })).sticker).toEqual(expect.objectContaining({ kind: 'emoji', alt: '👋' }));
  });

  it("aucun TEXTE d'utilisateur ne part (#14309) : ni le titre libre d'un fournisseur, ni l'alt texte d'un pack", async () => {
    expect((await sticker({ kind: 'provider', provider: 'klipy', media: 'gif', slug: 'chat-danse', title: 'Rendez-vous 22h derrière la gare', width: 200, height: 200 })).sticker)
      .toEqual({ emoji: null, kind: 'provider' });
    expect((await sticker({ kind: 'pack', pack: 'communaute', rev: 1, key: 'k', alt: 'Rendez-vous 22h' })).sticker)
      .toEqual({ emoji: null, kind: 'pack' });
  });

  it('un sticker hérité garde son détail d’avant, sans genre ni alt', async () => {
    const detail = await resolveContentDetail(
      { text: '', metadata: { sticker: { emoji: '🔥', templateId: 'mee.coucou' } }, storyReplyToId: null, firstAttachment: undefined },
      async () => null,
    );
    expect(detail?.sticker).toEqual({ emoji: '🔥' });
  });
});
