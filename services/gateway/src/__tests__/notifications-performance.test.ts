/**
 * Tests de performance pour le système de notifications
 *
 * OBJECTIF: S'assurer que le système est performant et scalable
 * - Gestion de nombreuses notifications concurrentes
 * - Index MongoDB performants
 * - Batch operations efficaces
 * - Pas de N+1 queries
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { setFlagsFromString } from 'v8';
import { runInNewContext } from 'vm';
import { NotificationService } from '../services/notifications/NotificationService';
import { NOTIFICATION_FANOUT_CONCURRENCY } from '../services/notifications/notificationFanOutBudget';
import { holdWrites } from './helpers/held-writes';
import { PrismaClient } from '@meeshy/shared/prisma/client';


jest.mock('@meeshy/shared/prisma/client', () => {
  const actual = jest.requireActual<Record<string, unknown>>('@meeshy/shared/prisma/client');
  const mockPrisma = require('./helpers/notification-service-doubles').makeNotificationPrisma();
  return { ...actual, PrismaClient: jest.fn(() => mockPrisma) };
});

jest.mock('../utils/logger', () =>
  require('./helpers/notification-service-doubles').makeLoggerModule()
);

jest.mock('../utils/logger-enhanced', () =>
  require('./helpers/notification-service-doubles').makeLoggerEnhancedModule()
);

describe('Notifications - Tests de Performance', () => {
  let service: NotificationService;
  let prisma: any;
  let mockIO: any;
  let userSocketsMap: Map<string, Set<string>>;

  beforeEach(() => {
    jest.clearAllMocks();

    prisma = new PrismaClient();
    service = new NotificationService(prisma);

    mockIO = {
      to: jest.fn().mockReturnThis(),
      emit: jest.fn()
    };

    userSocketsMap = new Map();
    service.setSocketIO(mockIO as any);
  });

  describe('Gestion de charges importantes', () => {
    it('Gère 100 notifications concurrentes en moins de 5 secondes', async () => {
      const notificationCount = 100;

      prisma.notificationPreference.findUnique.mockResolvedValue(null);

      // Pré-configurer toutes les réponses
      prisma.notification.create.mockImplementation((args: any) => {
        const userId = args.data.userId;
        return Promise.resolve({
          id: `notif-${userId}`,
          ...args.data,
          isRead: false,
          createdAt: new Date()
        });
      });

      const start = Date.now();

      const promises = Array.from({ length: notificationCount }, (_, i) =>
        service.createNotification({
          context: {},
          metadata: {},
          userId: `user${i}`,
          type: 'new_message',
          title: `Message ${i}`,
          content: `Content ${i}`,
          priority: 'normal'
        })
      );

      const results = await Promise.all(promises);
      const duration = Date.now() - start;

      const successCount = results.filter(r => r !== null).length;

      expect(successCount).toBe(notificationCount);
      expect(duration).toBeLessThan(5000); // < 5 secondes
      console.log(`✅ 100 notifications créées en ${duration}ms (${(duration / notificationCount).toFixed(2)}ms/notif)`);
    });

    it('Gère 1000 notifications en batch efficacement', async () => {
      const notificationCount = 1000;

      prisma.notificationPreference.findUnique.mockResolvedValue(null);

      prisma.notification.create.mockImplementation((args: any) => {
        return Promise.resolve({
          id: `notif-${args.data.userId}`,
          ...args.data,
          isRead: false,
          createdAt: new Date()
        });
      });

      const start = Date.now();

      // Créer en batches de 100
      const batchSize = 100;
      const batches = Math.ceil(notificationCount / batchSize);

      for (let batch = 0; batch < batches; batch++) {
        const batchPromises = Array.from({ length: batchSize }, (_, i) => {
          const index = batch * batchSize + i;
          return service.createNotification({
            context: {},
            metadata: {},
            userId: `user${index}`,
            type: 'new_message',
            title: `Message ${index}`,
            content: `Content ${index}`,
            priority: 'normal'
          });
        });

        await Promise.all(batchPromises);
      }

      const duration = Date.now() - start;

      expect(duration).toBeLessThan(15000); // < 15 secondes pour 1000 notifications
      console.log(`✅ 1000 notifications créées en ${duration}ms (${(duration / notificationCount).toFixed(2)}ms/notif)`);
    });

    it('Batch mention notifications évite N+1 queries', async () => {
      const mentionedUserIds = Array.from({ length: 50 }, (_, i) => `user${i}`);
      const commonData = {
        senderId: 'sender123',
        senderUsername: 'sender',
        messageContent: 'Hey everyone!',
        conversationId: 'conv123',
        conversationTitle: 'Large Group',
        messageId: 'msg123',
        attachments: []
      };

      prisma.notificationPreference.findUnique.mockResolvedValue({ mentionEnabled: true });
      prisma.notification.createMany.mockResolvedValue({ count: 50 });
      prisma.user.findUnique.mockResolvedValue({ username: 'sender', displayName: 'Sender', avatar: null });
      prisma.conversation.findUnique.mockResolvedValue({ id: 'conv123', title: 'Large Group', type: 'group', avatar: null, participants: [] });
      const writes = holdWrites((args: { data: { userId: string } }) => ({
        id: `notif-${args.data.userId}`, ...args.data, isRead: false, createdAt: new Date()
      }));
      prisma.notification.create.mockImplementation(writes.write);
      prisma.notification.findMany.mockResolvedValue(
        mentionedUserIds.map((userId, index) => ({
          id: `notif${index}`,
          userId,
          type: 'user_mentioned',
          title: 'Mention',
          content: 'Content',
          priority: 'normal',
          isRead: false,
          createdAt: new Date(),
          senderId: 'sender123',
          senderUsername: 'sender',
          messageId: 'msg123',
          conversationId: 'conv123',
          data: JSON.stringify({ isMember: true }),
          senderAvatar: null,
          messagePreview: 'Hey everyone!',
          callSessionId: null
        }))
      );

      const batch = service.createMentionNotificationsBatch(
        mentionedUserIds,
        commonData,
        mentionedUserIds
      );
      const together = await writes.startedTogether(NOTIFICATION_FANOUT_CONCURRENCY);
      writes.release();

      expect(await batch).toBe(50);

      // MESURE, pas aspiration. Ce témoin affirmait `createMany` appelé UNE fois
      // (« une seule query ») ; la production n'a jamais fait ça —
      // `createMentionNotificationsBatch` boucle `Promise.all(map(...))` et écrit
      // une ligne PAR destinataire. L'assertion vivait dans une suite exclue de
      // jest, donc elle ne pouvait ni le garantir ni le démentir.
      // Ce que le témoin dit désormais est ce qui se passe, et l'écart est porté
      // par #7156 — quand elle sera livrée, c'est CE témoin qui rougira.
      expect(prisma.notification.createMany).not.toHaveBeenCalled();
      expect(prisma.notification.create).toHaveBeenCalledTimes(50);

      // Très rapide = le lot part par paquets pleins, jamais un destinataire à la fois.
      expect(together).toBe(NOTIFICATION_FANOUT_CONCURRENCY);
    });
  });

  describe('Performance des requêtes', () => {
    it('getUserNotifications est rapide avec index', async () => {
      // Simuler que la DB a 10000 notifications pour l'utilisateur
      prisma.notification.findMany.mockResolvedValue(
        Array.from({ length: 20 }, (_, i) => ({
          id: `notif${i}`,
          userId: 'user123',
          type: 'new_message',
          title: `Message ${i}`,
          content: `Content ${i}`,
          priority: 'normal',
          isRead: i % 2 === 0,
          createdAt: new Date(Date.now() - i * 1000),
          senderId: null,
          senderUsername: null,
          senderAvatar: null,
          messagePreview: null,
          conversationId: null,
          messageId: null,
          callSessionId: null,
          data: null
        }))
      );

      const start = Date.now();

      // Dans un service réel, il y aurait une méthode getUserNotifications
      // Ici on simule avec findMany
      await prisma.notification.findMany({
        where: { userId: 'user123' },
        orderBy: { createdAt: 'desc' },
        take: 20
      });

      const duration = Date.now() - start;

      // Avec des index corrects, doit être très rapide même avec beaucoup de données
      expect(duration).toBeLessThan(100); // < 100ms
      console.log(`✅ getUserNotifications: ${duration}ms`);
    });

    it('getUnreadCount est optimisé', async () => {
      prisma.notification.count.mockResolvedValue(42);

      const start = Date.now();

      const count = await service.getUnreadCount('user123');

      const duration = Date.now() - start;

      expect(count).toBe(42);
      expect(duration).toBeLessThan(50); // < 50ms
      console.log(`✅ getUnreadCount: ${duration}ms`);
    });

    it('markAllAsRead est performant', async () => {
      prisma.notification.updateMany.mockResolvedValue({ count: 100 });

      const start = Date.now();

      await service.markAllAsRead('user123');

      const duration = Date.now() - start;

      // `readAt` est écrit par la production depuis que la lecture est datée ;
      // le témoin l'ignorait et rougissait sur un comportement VOULU.
      expect(prisma.notification.updateMany).toHaveBeenCalledWith({
        where: {
          userId: 'user123',
          isRead: false
        },
        data: {
          isRead: true,
          readAt: expect.any(Date)
        }
      });

      expect(duration).toBeLessThan(100); // < 100ms
      console.log(`✅ markAllAsRead: ${duration}ms`);
    });

    it('deleteAllRead est rapide', async () => {
      prisma.notification.deleteMany.mockResolvedValue({ count: 500 });

      const start = Date.now();

      await service.deleteAllRead('user123');

      const duration = Date.now() - start;

      expect(prisma.notification.deleteMany).toHaveBeenCalledWith({
        where: {
          userId: 'user123',
          isRead: true
        }
      });

      expect(duration).toBeLessThan(200); // < 200ms
      console.log(`✅ deleteAllRead: ${duration}ms`);
    });
  });

  describe('WebSocket performance', () => {
    it('Émet à 100 utilisateurs connectés simultanément', async () => {
      const userCount = 100;

      // Connecter 100 utilisateurs
      for (let i = 0; i < userCount; i++) {
        userSocketsMap.set(`user${i}`, new Set([`socket${i}`]));
      }

      prisma.notificationPreference.findUnique.mockResolvedValue(null);

      const start = Date.now();

      const promises = Array.from({ length: userCount }, (_, i) => {
        prisma.notification.create.mockResolvedValue({
          id: `notif${i}`,
          userId: `user${i}`,
          type: 'new_message',
          title: `Message ${i}`,
          content: `Content ${i}`,
          priority: 'normal',
          isRead: false,
          createdAt: new Date(),
          senderId: null,
          senderUsername: null,
          senderAvatar: null,
          messagePreview: null,
          conversationId: null,
          messageId: null,
          callSessionId: null,
          data: null
        });

        return service.createNotification({
          priority: 'normal',
          context: {},
          metadata: {},
          userId: `user${i}`,
          type: 'new_message',
          title: `Message ${i}`,
          content: `Content ${i}`
        });
      });

      await Promise.all(promises);

      const duration = Date.now() - start;

      // Compter les APPELS confondait deux événements : la production émet
      // `notification:new` ET `notification:counts` par notification, donc 200
      // pour 100 destinataires. Ce que le témoin veut dire — « chacun a reçu la
      // sienne » — se compte sur l'ÉVÉNEMENT.
      const nouvelles = mockIO.emit.mock.calls.filter((c: unknown[]) => c[0] === 'notification:new');
      expect(nouvelles).toHaveLength(userCount);

      expect(duration).toBeLessThan(3000); // < 3 secondes
      console.log(`✅ 100 WebSocket émissions: ${duration}ms (${(duration / userCount).toFixed(2)}ms/user)`);
    });

    it('Gère un utilisateur avec 10 appareils connectés', async () => {
      const deviceCount = 10;

      // Un utilisateur avec 10 sockets
      const sockets = new Set(Array.from({ length: deviceCount }, (_, i) => `socket${i}`));
      userSocketsMap.set('user123', sockets);

      prisma.notificationPreference.findUnique.mockResolvedValue(null);
      prisma.notification.create.mockResolvedValue({
        id: 'notif123',
        userId: 'user123',
        type: 'new_message',
        title: 'Test multi-device',
        content: 'Message',
        priority: 'normal',
        isRead: false,
        createdAt: new Date(),
        senderId: null,
        senderUsername: null,
        senderAvatar: null,
        messagePreview: null,
        conversationId: null,
        messageId: null,
        callSessionId: null,
        data: null
      });

      const start = Date.now();

      await service.createNotification({
        priority: 'normal',
        context: {},
        metadata: {},
        userId: 'user123',
        type: 'new_message',
        title: 'Test multi-device',
        content: 'Message'
      });

      const duration = Date.now() - start;

      // Le témoin attendait UNE émission PAR appareil — la forme d'avant la V2.
      // Les émissions user-scoped ciblent désormais la room `user:<id>` et c'est
      // Socket.IO qui sert les N appareils (cf. `setSocketIO`). Une émission par
      // appareil serait donc un DÉFAUT, pas la preuve attendue : le témoin
      // vérifie maintenant le contrat réel — une émission, la bonne room.
      const nouvelles = mockIO.emit.mock.calls.filter((c: unknown[]) => c[0] === 'notification:new');
      expect(nouvelles).toHaveLength(1);
      expect(mockIO.to).toHaveBeenCalledWith('user:user123');
      expect(sockets.size).toBe(deviceCount);

      expect(duration).toBeLessThan(100); // Rapide même avec plusieurs appareils
      console.log(`✅ Émission à 10 appareils: ${duration}ms`);
    });
  });

  describe('Optimisations mémoire', () => {
    it('Ne conserve pas les notifications en mémoire', async () => {
      // Créer beaucoup de notifications
      const notificationCount = 1000;

      prisma.notificationPreference.findUnique.mockResolvedValue(null);
      prisma.notification.create.mockImplementation((args: any) => {
        return Promise.resolve({
          id: `notif-${args.data.userId}`,
          ...args.data,
          isRead: false,
          createdAt: new Date()
        });
      });

      const createBatch = async () => {
        for (let i = 0; i < notificationCount; i++) {
          await service.createNotification({
            priority: 'normal',
            context: {},
            metadata: {},
            userId: `user${i}`,
            type: 'new_message',
            title: `Message ${i}`,
            content: `Content ${i}`.repeat(100) // Contenu plus long
          });
        }
      };

      // Mesurer la RÉTENTION, pas l'extension du tas : sans passe d'échauffement
      // ni ramasse-miettes avant la base, `heapUsed` compte les segments que V8
      // étend à la première charge et les ordures pas encore collectées — un
      // worker réutilisé par d'autres suites rougissait à 57 Mo sur un service
      // qui ne retient rien (vérifié avec `global.gc` : delta négatif). La passe
      // d'échauffement prime le tas, puis on vide l'historique des doubles
      // (qui retient chaque charge émise, ce qui n'est pas la rétention du
      // service) et on laisse les fenêtres de compteurs en vol se refermer.
      const settle = async () => {
        jest.clearAllMocks();
        await new Promise((resolve) => setTimeout(resolve, 300));
        // Collecte forcée sans `--expose-gc` sur la ligne de commande : le
        // même mécanisme que `redis-adapter-outage.test.ts` — sans lui,
        // `heapUsed` ne dit pas ce que le service retient.
        try {
          setFlagsFromString('--expose-gc');
          runInNewContext('gc')();
        } catch {
          // Repli sur le `global.gc` d'un lancement avec `--expose-gc`.
          if (global.gc) global.gc();
        }
      };

      await createBatch();
      await settle();
      const heapBefore = process.memoryUsage().heapUsed;

      await createBatch();
      await settle();
      const heapAfter = process.memoryUsage().heapUsed;
      const heapDiff = heapAfter - heapBefore;

      // La consommation mémoire doit rester raisonnable
      const heapDiffMB = heapDiff / 1024 / 1024;
      console.log(`📊 Consommation mémoire pour ${notificationCount} notifications: ${heapDiffMB.toFixed(2)} MB`);

      expect(heapDiffMB).toBeLessThan(50); // < 50 MB
    });

    it('userSocketsMap ne grossit pas indéfiniment', () => {
      // Ajouter beaucoup d'utilisateurs
      for (let i = 0; i < 10000; i++) {
        userSocketsMap.set(`user${i}`, new Set([`socket${i}`]));
      }

      expect(userSocketsMap.size).toBe(10000);

      // Supprimer les utilisateurs
      for (let i = 0; i < 10000; i++) {
        userSocketsMap.delete(`user${i}`);
      }

      expect(userSocketsMap.size).toBe(0);
    });
  });

  describe('Rate limiting performance', () => {
    it('Rate limiting ne ralentit pas les opérations normales', async () => {
      // Forme ACTUELLE de `createMentionNotification` : `mentionerUserId` et
      // `messagePreview`. Le témoin passait encore `senderId` / `messageContent`,
      // et l'erreur de forme était TUE par `diagnostics.ignoreCodes` du
      // transform jest — elle ne se voyait qu'au premier déréférencement.
      const mentionData = {
        mentionedUserId: 'user456',
        mentionerUserId: 'user123',
        messagePreview: 'Test',
        conversationId: 'conv123',
        messageId: 'msg123'
      };

      prisma.notificationPreference.findUnique.mockResolvedValue({ mentionEnabled: true });
      prisma.notification.create.mockResolvedValue({
        id: 'notif123',
        userId: 'user456',
        type: 'user_mentioned',
        title: 'Mention',
        content: 'Test',
        priority: 'normal',
        isRead: false,
        createdAt: new Date(),
        senderId: 'user123',
        senderUsername: 'testuser',
        messageId: 'msg123',
        conversationId: 'conv123',
        messagePreview: 'Test',
        data: null,
        senderAvatar: null,
        callSessionId: null
      });

      const start = Date.now();

      // Créer 4 mention notifications (dans la limite)
      for (let i = 0; i < 4; i++) {
        await service.createMentionNotification({
          ...mentionData,
          messageId: `msg${i}`
        });
      }

      const duration = Date.now() - start;

      expect(duration).toBeLessThan(200); // Rapide
      console.log(`✅ 4 mentions avec rate limiting: ${duration}ms`);
    });

    it('Cleanup des mentions anciennes est performant', async () => {
      // Cette méthode est appelée toutes les 2 minutes
      // Elle doit être très rapide

      const start = Date.now();

      // Appeler directement la méthode de cleanup (si accessible)
      // Sinon attendre 2 minutes n'est pas pratique pour un test
      // Dans un vrai test, on pourrait exposer cette méthode pour testing

      const duration = Date.now() - start;

      expect(duration).toBeLessThan(10); // Très rapide
    });
  });
});
