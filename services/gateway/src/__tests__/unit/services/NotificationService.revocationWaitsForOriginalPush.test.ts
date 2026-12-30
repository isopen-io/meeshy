/**
 * NotificationService.revocationWaitsForOriginalPush.test.ts — #14274
 *
 * Le push d'origine part sans être attendu (`createNotification`,
 * `sendToUser().then`) : un retrait juste après la création lisait
 * `delivery.pushSent: false` et laissait la bannière sur l'écran verrouillé —
 * la révocation, filtrée par `pushSent`, ne partait jamais, ou partait avant
 * le push. La révocation doit attendre (ou rejouer après) l'envoi d'origine
 * en vol, pour TOUT retrait proche de la création, pas seulement pour un
 * hub d'annonce.
 *
 * Les témoins bloquent `sendToUser` sur un `deferred` : la porte fermée,
 * aucune révocation ne doit partir ; la porte ouverte, l'ordre des appels
 * `sendToUser` pour la même notification doit être
 * `[push d'origine, notification_revoked]`.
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
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
    },
    user: { findUnique: jest.fn() },
    userPreferences: { findUnique: jest.fn() },
    $runCommandRaw: jest.fn(),
  };
  return { PrismaClient: jest.fn(() => mockPrisma) };
});

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { PrismaClient } from '@meeshy/shared/prisma/client';
import { NotificationService } from '../../../services/notifications/NotificationService';

const RECIPIENT_ID = '64a000000000000000000001';
const NOTIF_ID = '64d000000000000000000004';
const CONVERSATION_ID = '507f1f77bcf86cd799439021';
const MESSAGE_ID = '507f1f77bcf86cd799439011';

type PushCall = {
  userId: string;
  payload: { silent?: boolean; data: Record<string, string> };
};

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const tick = async (times = 5): Promise<void> => {
  for (let index = 0; index < times; index += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};

/** Attend une condition observable du harnais, sans jamais pendre indéfiniment. */
async function waitUntil(condition: () => boolean, label: string): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (condition()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error(`condition jamais satisfaite : ${label}`);
}

const DELIVERED = [{ success: true, tokenId: 'token-1' }];

describe('NotificationService — la révocation ne précède jamais la bannière (#14274)', () => {
  let service: NotificationService;
  let prisma: any;
  let mockIO: any;
  let sendToUser: jest.Mock<any>;

  const pushCalls = (): PushCall[] => sendToUser.mock.calls.map((call: any[]) => call[0]);
  const callTypes = (): string[] => pushCalls().map((call) => call.payload.data.type);
  const originalCalls = (): PushCall[] => pushCalls().filter((call) => call.payload.data.type !== 'notification_revoked');
  const revocationCalls = (): PushCall[] => pushCalls().filter((call) => call.payload.data.type === 'notification_revoked');

  const createFresh = () =>
    service.createNotification({
      id: NOTIF_ID,
      userId: RECIPIENT_ID,
      type: 'new_message',
      priority: 'normal',
      lang: 'fr',
      content: 'Hello',
      context: { conversationId: CONVERSATION_ID, messageId: MESSAGE_ID },
      metadata: {},
    } as never);

  /** Bloque le push d'origine sur une porte ; la révocation, elle, part tout de suite. */
  const gateOriginalPush = (): Deferred<unknown> => {
    const gate = deferred<unknown>();
    sendToUser.mockImplementation(async (options: PushCall) =>
      options.payload.data.type === 'notification_revoked' ? [] : gate.promise,
    );
    return gate;
  };

  const deleteWithPushSent = async (pushSent: boolean): Promise<boolean> => {
    prisma.notification.findUnique.mockResolvedValue({
      userId: RECIPIENT_ID,
      type: 'new_message',
      context: { conversationId: CONVERSATION_ID },
      delivery: { pushSent },
    });
    prisma.notification.delete.mockResolvedValue({});
    return service.deleteNotification(NOTIF_ID, RECIPIENT_ID);
  };

  const announceWithPushSent = async (pushSent: boolean): Promise<void> => {
    await service.announceNotificationsRetracted([
      { id: NOTIF_ID, userId: RECIPIENT_ID, conversationId: CONVERSATION_ID, type: 'new_message', pushSent },
    ]);
  };

  /** Création + retrait immédiat, puis résolution de la porte et drainage de la file. */
  const settleGatedRetraction = async (gate: Deferred<unknown>, result: unknown): Promise<void> => {
    gate.resolve(result);
    await service.flushPendingRevocations();
  };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma = new PrismaClient();
    service = new NotificationService(prisma);

    mockIO = {
      to: jest.fn().mockReturnThis(),
      in: jest.fn().mockReturnThis(),
      fetchSockets: jest.fn(async () => []),
      emit: jest.fn(),
    };
    service.setSocketIO(mockIO);
    sendToUser = jest.fn<any>().mockResolvedValue(DELIVERED);
    service.setPushNotificationService({ sendToUser } as never);

    prisma.notification.count.mockResolvedValue(0);
    prisma.notification.create.mockImplementation(async ({ data }: any) => ({
      id: data.id ?? NOTIF_ID,
      ...data,
      createdAt: new Date(),
    }));
    prisma.notification.delete.mockResolvedValue({});
    prisma.notification.deleteMany.mockResolvedValue({ count: 1 });
    prisma.notification.updateMany.mockResolvedValue({ count: 0 });
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.userPreferences.findUnique.mockResolvedValue(null);
    prisma.$runCommandRaw.mockResolvedValue({});
  });

  it('témoin — deleteNotification juste après la création : aucune révocation tant que le push d’origine est en vol, puis ordre [origine, révocation]', async () => {
    const gate = gateOriginalPush();

    // `createNotification` rend la main avant la fin du push d'origine.
    await expect(createFresh()).resolves.not.toBeNull();
    expect(originalCalls()).toHaveLength(1);
    expect(originalCalls()[0]?.payload.data.notificationId).toBe(NOTIF_ID);

    // La relecture du retrait voit `pushSent: false` — la ligne vient d'être écrite.
    await expect(deleteWithPushSent(false)).resolves.toBe(true);
    await tick();

    expect(revocationCalls()).toHaveLength(0);
    expect(sendToUser).toHaveBeenCalledTimes(1);

    await settleGatedRetraction(gate, DELIVERED);

    expect(callTypes()).toEqual(['new_message', 'notification_revoked']);
    expect(revocationCalls()[0]?.payload.data).toEqual(
      expect.objectContaining({
        type: 'notification_revoked',
        notificationIds: NOTIF_ID,
        conversationIds: CONVERSATION_ID,
        types: 'new_message',
      }),
    );
  });

  it('témoin — announceNotificationsRetracted juste après la création : la révocation attend aussi, même entrée `pushSent: false`', async () => {
    const gate = gateOriginalPush();

    await expect(createFresh()).resolves.not.toBeNull();
    await expect(announceWithPushSent(false)).resolves.toBeUndefined();
    await tick();

    expect(revocationCalls()).toHaveLength(0);
    expect(sendToUser).toHaveBeenCalledTimes(1);

    await settleGatedRetraction(gate, DELIVERED);

    expect(callTypes()).toEqual(['new_message', 'notification_revoked']);
    expect(revocationCalls()[0]?.payload.data.notificationIds).toBe(NOTIF_ID);
  });

  it('un push d’origine en échec ne produit aucune révocation, une fois l’attente soldée', async () => {
    const gate = gateOriginalPush();

    await createFresh();
    await deleteWithPushSent(false);
    await tick();
    expect(revocationCalls()).toHaveLength(0);

    gate.reject(new Error('apns down'));
    await expect(service.flushPendingRevocations()).resolves.toBeUndefined();

    expect(sendToUser).toHaveBeenCalledTimes(1);
    expect(revocationCalls()).toHaveLength(0);
  });

  it('un push d’origine sans aucun appareil ne produit aucune révocation', async () => {
    const gate = gateOriginalPush();

    await createFresh();
    await deleteWithPushSent(false);
    await tick();

    await settleGatedRetraction(gate, []);

    expect(sendToUser).toHaveBeenCalledTimes(1);
    expect(revocationCalls()).toHaveLength(0);
  });

  it('un push d’origine refusé par tous les jetons ne produit aucune révocation', async () => {
    const gate = gateOriginalPush();

    await createFresh();
    await deleteWithPushSent(false);
    await tick();

    await settleGatedRetraction(gate, [{ success: false }]);

    expect(sendToUser).toHaveBeenCalledTimes(1);
    expect(revocationCalls()).toHaveLength(0);
  });

  it('retrait après résolution de l’envoi, `pushSent: true` en base : révocation immédiate, comme avant', async () => {
    await createFresh();
    // L'envoi d'origine est soldé : son flip `pushSent` est passé par `$runCommandRaw`.
    await waitUntil(
      () =>
        (prisma.$runCommandRaw as jest.Mock).mock.calls.some(
          (call: any[]) => typeof call[0]?.update === 'string',
        ),
      'flip pushSent de l’envoi d’origine',
    );

    await expect(deleteWithPushSent(true)).resolves.toBe(true);
    await service.flushPendingRevocations();

    expect(callTypes()).toEqual(['new_message', 'notification_revoked']);
  });

  it('retrait sans aucun envoi en vol, `pushSent: false` en base : aucune révocation, comme avant', async () => {
    await expect(deleteWithPushSent(false)).resolves.toBe(true);
    await service.flushPendingRevocations();

    expect(sendToUser).not.toHaveBeenCalled();
  });

  it('retrait pendant la construction de la charge (avant l’appel `sendToUser`) : la révocation attend aussi', async () => {
    // Porte sur l'émission socket, juste après `prisma.notification.create`
    // et avant la construction du push : la création est en vol, mais
    // `sendToUser` n'a pas encore été appelé.
    const seqGate = deferred<unknown>();
    prisma.$runCommandRaw.mockImplementation(async (command: Record<string, unknown>) => {
      if ('findAndModify' in command) {
        await seqGate.promise;
        return { value: { lastSeq: 1 } };
      }
      return {};
    });

    const createdPromise = createFresh();
    await waitUntil(
      () => (prisma.$runCommandRaw as jest.Mock).mock.calls.some((call: any[]) => 'findAndModify' in (call[0] ?? {})),
      'émission socket bloquée',
    );
    expect(sendToUser).not.toHaveBeenCalled();

    await expect(deleteWithPushSent(false)).resolves.toBe(true);
    await tick();
    expect(sendToUser).not.toHaveBeenCalled();

    seqGate.resolve(undefined);
    await expect(createdPromise).resolves.not.toBeNull();
    await service.flushPendingRevocations();

    expect(callTypes()).toEqual(['new_message', 'notification_revoked']);
    expect(revocationCalls()[0]?.payload.data.notificationIds).toBe(NOTIF_ID);
  });

  it('deux retraits de la même ligne pendant l’envoi : une seule révocation, après le push', async () => {
    const gate = gateOriginalPush();
    let reads = 0;
    prisma.notification.findUnique.mockImplementation(async () => {
      reads += 1;
      // La première relecture voit la ligne ; la seconde, la ligne est déjà partie.
      return reads === 1
        ? {
            userId: RECIPIENT_ID,
            type: 'new_message',
            context: { conversationId: CONVERSATION_ID },
            delivery: { pushSent: false },
          }
        : null;
    });

    await createFresh();
    await expect(service.deleteNotification(NOTIF_ID, RECIPIENT_ID)).resolves.toBe(true);
    await expect(service.deleteNotification(NOTIF_ID, RECIPIENT_ID)).resolves.toBe(false);
    await tick();
    expect(revocationCalls()).toHaveLength(0);

    await settleGatedRetraction(gate, DELIVERED);

    expect(callTypes()).toEqual(['new_message', 'notification_revoked']);
    expect(revocationCalls()).toHaveLength(1);
  });

  it('lecture de la conversation juste après la création : la révocation attend aussi, même si `pushSent` n’est pas encore vrai en base', async () => {
    const gate = gateOriginalPush();
    prisma.$runCommandRaw.mockImplementation(async (command: Record<string, unknown>) => {
      if (command.find === 'Notification') return { cursor: { firstBatch: [] } };
      const updates = command.updates as Array<{ u?: { $set?: { isRead?: boolean } } }> | undefined;
      if (command.update === 'Notification' && updates?.[0]?.u?.$set?.isRead === true) return { nModified: 1 };
      return {};
    });

    await expect(createFresh()).resolves.not.toBeNull();
    expect(originalCalls()).toHaveLength(1);

    // La lecture ne voit rien en base (`pushSent` encore `false`) : seule la
    // trace en vol doit faire partir la révocation, après le push.
    await expect(service.markConversationNotificationsAsRead(RECIPIENT_ID, CONVERSATION_ID)).resolves.toBe(1);
    await tick();
    expect(revocationCalls()).toHaveLength(0);
    expect(sendToUser).toHaveBeenCalledTimes(1);

    await settleGatedRetraction(gate, DELIVERED);

    expect(callTypes()).toEqual(['new_message', 'notification_revoked']);
    expect(revocationCalls()[0]?.payload.data).toEqual(
      expect.objectContaining({
        type: 'notification_revoked',
        notificationIds: NOTIF_ID,
        conversationIds: CONVERSATION_ID,
      }),
    );
  });

  it('lecture juste après la création, push d’origine en échec : aucune révocation une fois l’attente soldée', async () => {
    const gate = gateOriginalPush();
    prisma.$runCommandRaw.mockImplementation(async (command: Record<string, unknown>) => {
      if (command.find === 'Notification') return { cursor: { firstBatch: [] } };
      const updates = command.updates as Array<{ u?: { $set?: { isRead?: boolean } } }> | undefined;
      if (command.update === 'Notification' && updates?.[0]?.u?.$set?.isRead === true) return { nModified: 1 };
      return {};
    });

    await createFresh();
    await expect(service.markConversationNotificationsAsRead(RECIPIENT_ID, CONVERSATION_ID)).resolves.toBe(1);
    await tick();
    expect(revocationCalls()).toHaveLength(0);

    gate.reject(new Error('apns down'));
    await expect(service.flushPendingRevocations()).resolves.toBeUndefined();

    expect(sendToUser).toHaveBeenCalledTimes(1);
    expect(revocationCalls()).toHaveLength(0);
  });

  it('service push branché après l’inscription de l’envoi : le retrait attend quand même', async () => {
    // Création sans service push, bloquée à l’émission socket — donc APRÈS
    // l’inscription de l’envoi en vol, AVANT le bloc push qui lit
    // `this.pushService`. Le branchement entre les deux doit garder la trace.
    const seqGate = deferred<unknown>();
    prisma.$runCommandRaw.mockImplementation(async (command: Record<string, unknown>) => {
      if ('findAndModify' in command) {
        await seqGate.promise;
        return { value: { lastSeq: 1 } };
      }
      return {};
    });
    const offline = new NotificationService(prisma);
    offline.setSocketIO(mockIO);

    const createdPromise = offline.createNotification({
      id: NOTIF_ID,
      userId: RECIPIENT_ID,
      type: 'new_message',
      priority: 'normal',
      lang: 'fr',
      content: 'Hello',
      context: { conversationId: CONVERSATION_ID, messageId: MESSAGE_ID },
      metadata: {},
    } as never);
    await waitUntil(
      () => (prisma.$runCommandRaw as jest.Mock).mock.calls.some((call: any[]) => 'findAndModify' in (call[0] ?? {})),
      'émission socket bloquée',
    );

    const gate = deferred<unknown>();
    sendToUser.mockImplementation(async (options: PushCall) =>
      options.payload.data.type === 'notification_revoked' ? [] : gate.promise,
    );
    offline.setPushNotificationService({ sendToUser } as never);

    seqGate.resolve(undefined);
    await expect(createdPromise).resolves.not.toBeNull();
    await waitUntil(() => originalCalls().length === 1, 'push d’origine parti');

    prisma.notification.findUnique.mockResolvedValue({
      userId: RECIPIENT_ID,
      type: 'new_message',
      context: { conversationId: CONVERSATION_ID },
      delivery: { pushSent: false },
    });
    prisma.notification.delete.mockResolvedValue({});
    await expect(offline.deleteNotification(NOTIF_ID, RECIPIENT_ID)).resolves.toBe(true);
    await tick();
    expect(revocationCalls()).toHaveLength(0);

    gate.resolve(DELIVERED);
    await offline.flushPendingRevocations();

    expect(callTypes()).toEqual(['new_message', 'notification_revoked']);
    expect(revocationCalls()[0]?.payload.data.notificationIds).toBe(NOTIF_ID);
  });

  it('sans service push : création puis retrait ne pendent pas et n’émettent rien', async () => {
    const offline = new NotificationService(prisma);
    offline.setSocketIO(mockIO);

    await expect(
      offline.createNotification({
        id: NOTIF_ID,
        userId: RECIPIENT_ID,
        type: 'new_message',
        priority: 'normal',
        lang: 'fr',
        content: 'Hello',
        context: { conversationId: CONVERSATION_ID, messageId: MESSAGE_ID },
        metadata: {},
      } as never),
    ).resolves.not.toBeNull();

    prisma.notification.findUnique.mockResolvedValue({
      userId: RECIPIENT_ID,
      type: 'new_message',
      context: { conversationId: CONVERSATION_ID },
      delivery: { pushSent: true },
    });
    prisma.notification.delete.mockResolvedValue({});

    await expect(offline.deleteNotification(NOTIF_ID, RECIPIENT_ID)).resolves.toBe(true);
    await expect(offline.flushPendingRevocations()).resolves.toBeUndefined();

    expect(sendToUser).not.toHaveBeenCalled();
  });

  it('témoin — la porte se résout pendant la suppression : la capture, prise avant la relecture, garde l’issue', async () => {
    const gate = gateOriginalPush();
    await expect(createFresh()).resolves.not.toBeNull();
    expect(originalCalls()).toHaveLength(1);

    prisma.notification.findUnique.mockResolvedValue({
      userId: RECIPIENT_ID,
      type: 'new_message',
      context: { conversationId: CONVERSATION_ID },
      delivery: { pushSent: false },
    });
    prisma.notification.delete.mockImplementation(async () => {
      // L’envoi se solde (et l’entrée est effacée) avant la révocation.
      gate.resolve(DELIVERED);
      await tick(5);
      return {};
    });

    await expect(service.deleteNotification(NOTIF_ID, RECIPIENT_ID)).resolves.toBe(true);
    await service.flushPendingRevocations();

    expect(callTypes()).toEqual(['new_message', 'notification_revoked']);
    expect(revocationCalls()[0]?.payload.data.notificationIds).toBe(NOTIF_ID);
  });

  it('témoin — la porte se résout pendant la boucle d’émission : la capture, prise avant la boucle, garde l’issue', async () => {
    const gate = gateOriginalPush();
    await expect(createFresh()).resolves.not.toBeNull();

    mockIO.emit.mockImplementation(async () => {
      gate.resolve(DELIVERED);
      await tick(5);
    });

    await expect(announceWithPushSent(false)).resolves.toBeUndefined();
    await service.flushPendingRevocations();

    expect(callTypes()).toEqual(['new_message', 'notification_revoked']);
    expect(revocationCalls()[0]?.payload.data.notificationIds).toBe(NOTIF_ID);
  });

  it('témoin — la porte se résout pendant la mise à jour de lecture : la capture, prise avant la lecture en base, garde l’issue', async () => {
    const gate = gateOriginalPush();
    prisma.$runCommandRaw.mockImplementation(async (command: Record<string, unknown>) => {
      if (command.find === 'Notification') return { cursor: { firstBatch: [] } };
      const updates = command.updates as Array<{ u?: { $set?: { isRead?: boolean } } }> | undefined;
      if (command.update === 'Notification' && updates?.[0]?.u?.$set?.isRead === true) {
        gate.resolve(DELIVERED);
        await tick(5);
        return { nModified: 1 };
      }
      return {};
    });

    await expect(createFresh()).resolves.not.toBeNull();
    expect(originalCalls()).toHaveLength(1);

    await expect(service.markConversationNotificationsAsRead(RECIPIENT_ID, CONVERSATION_ID)).resolves.toBe(1);
    await service.flushPendingRevocations();

    expect(callTypes()).toEqual(['new_message', 'notification_revoked']);
    expect(revocationCalls()[0]?.payload.data.notificationIds).toBe(NOTIF_ID);
  });

  it('repli de reproduction : un remplacement sans appareil attend l’envoi d’origine avant la révocation', async () => {
    const gate = deferred<unknown>();
    let originalSeen = false;
    sendToUser.mockImplementation(async (options: PushCall) => {
      if (options.payload.data.type === 'notification_revoked') return [];
      if (!originalSeen) {
        originalSeen = true;
        return gate.promise;
      }
      return []; // Le remplacement n’atteint aucun appareil.
    });

    await expect(createFresh()).resolves.not.toBeNull();
    expect(originalCalls()).toHaveLength(1);

    prisma.notification.findUnique.mockResolvedValue({
      id: NOTIF_ID,
      userId: RECIPIENT_ID,
      type: 'new_message',
      priority: 'normal',
      title: null,
      subtitle: null,
      content: 'Hello, version corrigée',
      context: { conversationId: CONVERSATION_ID, messageId: MESSAGE_ID },
      metadata: {},
      isRead: false,
      readAt: null,
      createdAt: new Date(),
      expiresAt: null,
      delivery: { emailSent: false, pushSent: true },
      actor: null,
    });

    await service.announceNotificationsReproduced([{ id: NOTIF_ID, userId: RECIPIENT_ID }]);
    await waitUntil(() => pushCalls().length === 2, 'remplacement parti');
    await tick();

    expect(revocationCalls()).toHaveLength(0);

    gate.resolve(DELIVERED);
    await service.flushPendingRevocations();

    expect(callTypes()).toEqual(['new_message', 'new_message', 'notification_revoked']);
    expect(revocationCalls()[0]?.payload.data.notificationIds).toBe(NOTIF_ID);
  });

  it('témoin — l’envoi se solde entre la lecture du producteur et l’annonce : la capture retrouve l’issue soldée', async () => {
    // Un producteur externe (retract* hors NotificationService) lit
    // `pushSent: false`, supprime la ligne, puis n’appelle l’annonce qu’après
    // ces attentes. L’envoi se solde pendant cet intervalle : sans trace de
    // l’issue, la capture de l’annonce ne trouve plus l’envoi et la
    // révocation ne part jamais.
    const gate = gateOriginalPush();
    await expect(createFresh()).resolves.not.toBeNull();
    expect(originalCalls()).toHaveLength(1);

    gate.resolve(DELIVERED);
    await tick(10);
    expect(sendToUser).toHaveBeenCalledTimes(1);

    await expect(announceWithPushSent(false)).resolves.toBeUndefined();
    await service.flushPendingRevocations();

    expect(callTypes()).toEqual(['new_message', 'notification_revoked']);
    expect(revocationCalls()[0]?.payload.data.notificationIds).toBe(NOTIF_ID);
  });

  it('témoin — l’envoi se solde entre la lecture du producteur et l’annonce, en échec : aucune révocation', async () => {
    const gate = gateOriginalPush();
    await expect(createFresh()).resolves.not.toBeNull();

    gate.reject(new Error('apns down'));
    await tick(10);

    await expect(announceWithPushSent(false)).resolves.toBeUndefined();
    await service.flushPendingRevocations();

    expect(sendToUser).toHaveBeenCalledTimes(1);
    expect(revocationCalls()).toHaveLength(0);
  });

  it('témoin — reproduction relue pendant l’envoi : la décision est différée, le remplacement puis le repli partent après le push', async () => {
    const gate = deferred<unknown>();
    let originalSeen = false;
    sendToUser.mockImplementation(async (options: PushCall) => {
      if (options.payload.data.type === 'notification_revoked') return [];
      if (!originalSeen) {
        originalSeen = true;
        return gate.promise;
      }
      return []; // Le remplacement n’atteint aucun appareil.
    });

    await expect(createFresh()).resolves.not.toBeNull();
    expect(originalCalls()).toHaveLength(1);

    const rowOf = (pushSent: boolean) => ({
      id: NOTIF_ID,
      userId: RECIPIENT_ID,
      type: 'new_message',
      priority: 'normal',
      title: null,
      subtitle: null,
      content: 'Hello, version corrigée',
      context: { conversationId: CONVERSATION_ID, messageId: MESSAGE_ID },
      metadata: {},
      isRead: false,
      readAt: null,
      createdAt: new Date(),
      expiresAt: null,
      delivery: { emailSent: false, pushSent },
      actor: null,
    });
    let reads = 0;
    prisma.notification.findUnique.mockImplementation(async () => {
      reads += 1;
      if (reads === 1) {
        // L’envoi se solde pendant la relecture de l’annonce, avant la
        // décision d’audience : la ligne relue porte encore `pushSent: false`.
        gate.resolve(DELIVERED);
        await tick(5);
        return rowOf(false);
      }
      // La relecture de l’étape en file voit le flip `pushSent` déjà posé.
      return rowOf(true);
    });

    await service.announceNotificationsReproduced([{ id: NOTIF_ID, userId: RECIPIENT_ID }]);
    await service.flushPendingRevocations();

    expect(callTypes()).toEqual(['new_message', 'new_message', 'notification_revoked']);
    expect(revocationCalls()[0]?.payload.data.notificationIds).toBe(NOTIF_ID);
  });
});
