/**
 * #14261 — le ré-envoi d'une notification après modification d'un post
 * respecte blocage et comptes vivants.
 *
 * `announceNotificationsReproduced` / `pushReproducedNotification` réécrivent
 * une bannière déjà livrée. Comme `createNotification`, le ré-envoi doit
 * passer par la garde `refusesActorContent` sur la ligne RELUE juste avant
 * `sendToUser` : un blocage survenu depuis la création, ou un compte
 * supprimé/désactivé (destinataire ou acteur), refuse l'alerte — la
 * bannière périmée est alors révoquée en silence par le repli existant
 * (`handled === false`). Les types hors `ACTOR_CONTENT_TYPES` restent
 * hors garde, sans requête.
 *
 * @jest-environment node
 */

jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (input: string) => input?.replace(/<[^>]*>/g, '') ?? '' },
}));

jest.mock('../../../utils/logger-enhanced', () => ({
  notificationLogger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
  securityLogger: { logViolation: jest.fn() },
  enhancedLogger: { child: jest.fn(() => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() })) },
}));

jest.mock('@meeshy/shared/prisma/client', () => {
  const mockPrisma = {
    notification: {
      update: jest.fn(),
      updateMany: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
    },
    userPreferences: { findUnique: jest.fn() },
    user: {
      findUnique: jest.fn(async () => ({ systemLanguage: 'fr' })),
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    userConversationPreferences: { findMany: jest.fn() },
    $runCommandRaw: jest.fn(),
  };
  return { PrismaClient: jest.fn(() => mockPrisma) };
});

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { PrismaClient } from '@meeshy/shared/prisma/client';
import { NotificationService } from '../../../services/notifications/NotificationService';
import { REPLACES_NOTIFICATION_FIELD } from '@meeshy/shared/types/reproduced-notification-push';

const RECIPIENT_ID = '64a000000000000000000001';
const ACTOR_ID = '64a000000000000000000009';
const OTHER_ACTOR_ID = '64a00000000000000000000a';
const CONVERSATION_ID = '507f1f77bcf86cd799439021';
const MESSAGE_ID = '507f1f77bcf86cd799439011';
const POST_ID = '507f1f77bcf86cd799439031';
const NOTIF_ID = '64d000000000000000000004';

type UserRecord = {
  readonly id: string;
  isActive: boolean;
  deletedAt?: Date | null;
  readonly blockedUserIds: string[];
};

const actorOf = (id: string) => ({
  id,
  username: 'alice',
  displayName: 'Alice Martin',
  avatar: null,
});

const row = (overrides: Record<string, unknown> = {}) => ({
  id: NOTIF_ID,
  userId: RECIPIENT_ID,
  type: 'friend_new_post',
  priority: 'normal',
  title: null,
  subtitle: null,
  content: 'Un post corrigé',
  context: { postId: POST_ID },
  metadata: {},
  isRead: false,
  readAt: null,
  createdAt: new Date('2026-11-17T09:00:00Z'),
  expiresAt: null,
  delivery: { emailSent: false, pushSent: true },
  actor: actorOf(ACTOR_ID),
  ...overrides,
});

describe('#14261 — le push de remplacement passe par refusesActorContent', () => {
  let service: NotificationService;
  let prisma: any;
  let io: { to: jest.Mock<any>; emit: jest.Mock<any> };
  let sendToUser: jest.Mock<any>;
  let users: Map<string, UserRecord>;

  const pushCalls = (): Array<{ userId: string; payload: { data: Record<string, string> } }> =>
    sendToUser.mock.calls.map((call: any[]) => call[0]);
  const alerts = () => pushCalls().filter((call) => call.payload.data.type !== 'notification_revoked');
  const revocations = () => pushCalls().filter((call) => call.payload.data.type === 'notification_revoked');

  const announce = async () => {
    await service.announceNotificationsReproduced([{ id: NOTIF_ID, userId: RECIPIENT_ID }]);
    await service.flushPendingRevocations();
  };

  const block = (blockerId: string, blockedId: string) => {
    const blocker = users.get(blockerId);
    if (blocker && !blocker.blockedUserIds.includes(blockedId)) {
      users.set(blockerId, { ...blocker, blockedUserIds: [...blocker.blockedUserIds, blockedId] });
    }
  };

  beforeEach(() => {
    jest.clearAllMocks();
    users = new Map<string, UserRecord>([
      [RECIPIENT_ID, { id: RECIPIENT_ID, isActive: true, blockedUserIds: [] }],
      [ACTOR_ID, { id: ACTOR_ID, isActive: true, blockedUserIds: [] }],
      [OTHER_ACTOR_ID, { id: OTHER_ACTOR_ID, isActive: true, blockedUserIds: [] }],
    ]);
    prisma = new PrismaClient();
    service = new NotificationService(prisma);
    io = { to: jest.fn<any>().mockReturnThis(), emit: jest.fn<any>() };
    service.setSocketIO(io as never);
    sendToUser = jest.fn<any>().mockResolvedValue([{ success: true, tokenId: 'token-1' }]);
    service.setPushNotificationService({ sendToUser } as never);
    prisma.notification.count.mockResolvedValue(0);
    prisma.userPreferences.findUnique.mockResolvedValue(null);
    prisma.userConversationPreferences.findMany.mockResolvedValue([]);
    prisma.user.findUnique.mockResolvedValue({ systemLanguage: 'fr' });
    // `isBlockedBetween` : une clause `OR` par sens ; la ligne existe ssi
    // l'auteur de la clause a mis l'autre dans `blockedUserIds`.
    prisma.user.findFirst.mockImplementation(async (args: any) => {
      for (const clause of args?.where?.OR ?? []) {
        const holder = users.get(clause.id);
        if (holder && holder.blockedUserIds.includes(clause.blockedUserIds?.has)) return { id: holder.id };
      }
      return null;
    });
    // `livingAmong` : seuls `isActive` et `deletedAt` absent/nul survivent.
    prisma.user.findMany.mockImplementation(async (args: any) => {
      const ids: string[] = args?.where?.id?.in ?? [];
      return ids
        .filter((id) => {
          const user = users.get(id);
          return user?.isActive === true && (user.deletedAt === null || user.deletedAt === undefined);
        })
        .map((id) => ({ id }));
    });
  });

  it('aucun blocage, tous vivants : le remplacement part, inchangé', async () => {
    prisma.notification.findUnique.mockResolvedValue(row());

    await announce();

    expect(alerts()).toHaveLength(1);
    expect(alerts()[0].payload.data[REPLACES_NOTIFICATION_FIELD]).toBe(NOTIF_ID);
    expect(revocations()).toEqual([]);
  });

  it('le destinataire a bloqué l’acteur depuis : aucune alerte, seule la révocation silencieuse part', async () => {
    prisma.notification.findUnique.mockResolvedValue(row());
    block(RECIPIENT_ID, ACTOR_ID);

    await announce();

    expect(alerts()).toEqual([]);
    expect(revocations()).toHaveLength(1);
    expect(revocations()[0].payload.data.notificationIds).toBe(NOTIF_ID);
  });

  it('l’acteur a bloqué le destinataire depuis : même refus (blocage bidirectionnel)', async () => {
    prisma.notification.findUnique.mockResolvedValue(row());
    block(ACTOR_ID, RECIPIENT_ID);

    await announce();

    expect(alerts()).toEqual([]);
    expect(revocations()).toHaveLength(1);
    expect(revocations()[0].payload.data.notificationIds).toBe(NOTIF_ID);
  });

  it('destinataire supprimé depuis (deletedAt présent) : aucune alerte', async () => {
    prisma.notification.findUnique.mockResolvedValue(row());
    users.set(RECIPIENT_ID, { ...users.get(RECIPIENT_ID)!, deletedAt: new Date('2026-11-18T09:00:00Z') });

    await announce();

    expect(alerts()).toEqual([]);
    expect(revocations()).toHaveLength(1);
  });

  it('acteur désactivé depuis (isActive faux) : aucune alerte', async () => {
    prisma.notification.findUnique.mockResolvedValue(row());
    users.set(ACTOR_ID, { ...users.get(ACTOR_ID)!, isActive: false });

    await announce();

    expect(alerts()).toEqual([]);
    expect(revocations()).toHaveLength(1);
  });

  it('new_message entre personnes bloquées : la garde est hors champ, l’alerte part sans requête user', async () => {
    prisma.notification.findUnique.mockResolvedValue(row({
      type: 'new_message',
      context: { conversationId: CONVERSATION_ID, messageId: MESSAGE_ID },
      content: 'Petit message texte',
    }));
    block(RECIPIENT_ID, ACTOR_ID);

    await announce();

    expect(alerts()).toHaveLength(1);
    expect(revocations()).toEqual([]);
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  it('user_mentioned entre personnes bloquées : la garde est hors champ, l’alerte part sans requête user', async () => {
    prisma.notification.findUnique.mockResolvedValue(row({
      type: 'user_mentioned',
      context: { conversationId: CONVERSATION_ID, messageId: MESSAGE_ID },
      content: 'Mention corrigée',
    }));
    block(RECIPIENT_ID, ACTOR_ID);

    await announce();

    expect(alerts()).toHaveLength(1);
    expect(revocations()).toEqual([]);
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  it('type d’acteur sans actor.id sur la ligne relue : refus fail-closed, aucune alerte', async () => {
    prisma.notification.findUnique.mockResolvedValue(row({
      actor: { username: 'alice', displayName: 'Alice Martin', avatar: null },
    }));

    await announce();

    expect(alerts()).toEqual([]);
    expect(revocations()).toHaveLength(1);
  });

  it('lecture du blocage en échec : refus fail-closed, aucune alerte', async () => {
    prisma.notification.findUnique.mockResolvedValue(row());
    prisma.user.findFirst.mockRejectedValue(new Error('blocage illisible'));

    await announce();

    expect(alerts()).toEqual([]);
    expect(revocations()).toHaveLength(1);
  });

  it('lecture de vivacité en échec : refus fail-closed, aucune alerte', async () => {
    prisma.notification.findUnique.mockResolvedValue(row());
    prisma.user.findMany.mockRejectedValue(new Error('vivacité illisible'));

    await announce();

    expect(alerts()).toEqual([]);
    expect(revocations()).toHaveLength(1);
  });

  it('blocage survenu entre l’annonce et l’exécution de la file : la garde relue refuse', async () => {
    prisma.notification.findUnique.mockResolvedValue(row());
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let gated = false;
    prisma.userPreferences.findUnique.mockImplementation(async () => {
      if (!gated) { gated = true; await gate; }
      return null;
    });

    await service.announceNotificationsReproduced([{ id: NOTIF_ID, userId: RECIPIENT_ID }]);
    // Le push de remplacement est en file, bloqué sur les préférences : le
    // blocage survient AVANT que la garde ne soit évaluée.
    await new Promise((resolve) => setTimeout(resolve, 20));
    block(RECIPIENT_ID, ACTOR_ID);
    release();
    await service.flushPendingRevocations();

    expect(alerts()).toEqual([]);
    expect(revocations()).toHaveLength(1);
  });

  it('l’acteur de la ligne RELUE est bloqué, pas celui de l’annonce : la garde juge la ligne relue', async () => {
    let calls = 0;
    prisma.notification.findUnique.mockImplementation(async () => {
      calls += 1;
      return calls === 1 ? row({ actor: actorOf(ACTOR_ID) }) : row({ actor: actorOf(OTHER_ACTOR_ID) });
    });
    block(RECIPIENT_ID, OTHER_ACTOR_ID);

    await announce();

    expect(alerts()).toEqual([]);
    expect(revocations()).toHaveLength(1);
  });
});
