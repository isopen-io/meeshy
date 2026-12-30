/**
 * #14044 — le cran demandé voyage dans la notification `friend_request` et
 * dans l’événement `friend-request:new`.
 *
 * Par l’interface publique de `NotificationService` : un niveau valide nomme
 * le cran dans le texte (langue du destinataire) et dans `metadata.targetLevel` ;
 * absent ou illisible, le texte reste générique et aucune clé `targetLevel`
 * n’est servie. L’événement n’ajoute le cran que s’il est valide, et reste
 * un no-op sans socket.
 *
 * @jest-environment node
 */
import { NotificationService } from '../../../../services/notifications/NotificationService';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';

jest.mock('../../../../utils/logger-enhanced', () => ({
  notificationLogger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
  securityLogger: { logViolation: jest.fn() },
}));

const REQUESTER_ID = '507f1f77bcf86cd799439011';
const RECIPIENT_ID = '507f1f77bcf86cd799439012';
const FRIEND_REQUEST_ID = 'cccccccccccccccccccccccc';

const makePrismaMock = (requesterExists = true) => ({
  notification: {
    create: jest.fn().mockImplementation((args: { data: Record<string, unknown> }) => ({ id: 'notif-1', ...args.data })),
  },
  user: {
    findUnique: jest.fn().mockImplementation(({ where }: { where: { id: string } }) => {
      if (where.id === REQUESTER_ID) {
        return Promise.resolve(requesterExists
          ? { username: 'bob', displayName: 'Bob', avatar: null }
          : null);
      }
      if (where.id === RECIPIENT_ID) {
        return Promise.resolve({ systemLanguage: 'fr', username: 'alice', displayName: 'Alice', avatar: null });
      }
      return Promise.resolve(null);
    }),
  },
  userPreferences: {
    findUnique: jest.fn().mockResolvedValue(null),
  },
}) as never;

const makeIO = () => ({
  to: jest.fn().mockReturnThis(),
  emit: jest.fn(),
}) as never;

const persisted = (prisma: { notification: { create: jest.Mock } }) =>
  prisma.notification.create.mock.calls[0][0].data as {
    content: string;
    title: string;
    metadata: Record<string, unknown>;
  };

describe('#14044 — createFriendRequestNotification porte le cran demandé', () => {
  it('CLOSE : metadata.targetLevel et texte fr nommant Proche', async () => {
    const prisma = makePrismaMock() as unknown as { notification: { create: jest.Mock } };
    const service = new NotificationService(prisma as never);

    await service.createFriendRequestNotification({
      recipientUserId: RECIPIENT_ID,
      requesterId: REQUESTER_ID,
      friendRequestId: FRIEND_REQUEST_ID,
      targetLevel: 'CLOSE',
    });

    expect(prisma.notification.create).toHaveBeenCalledTimes(1);
    expect(persisted(prisma).metadata).toMatchObject({ action: 'accept_or_reject_contact', targetLevel: 'CLOSE' });
    expect(persisted(prisma).content).toContain('Proche');
    expect(persisted(prisma).title).toContain('Proche');
  });

  it('sans niveau : pas de clé targetLevel, texte générique', async () => {
    const prisma = makePrismaMock() as unknown as { notification: { create: jest.Mock } };
    const service = new NotificationService(prisma as never);

    await service.createFriendRequestNotification({
      recipientUserId: RECIPIENT_ID,
      requesterId: REQUESTER_ID,
      friendRequestId: FRIEND_REQUEST_ID,
    });

    expect(prisma.notification.create).toHaveBeenCalledTimes(1);
    expect(persisted(prisma).metadata).not.toHaveProperty('targetLevel');
    expect(persisted(prisma).metadata).toMatchObject({ action: 'accept_or_reject_contact' });
    expect(persisted(prisma).content).toBe('Nouvelle demande de contact');
    expect(persisted(prisma).title).toBe('Bob veut se connecter');
  });

  it('niveau illisible (ATOM) : générique, sans clé, sans exception', async () => {
    const prisma = makePrismaMock() as unknown as { notification: { create: jest.Mock } };
    const service = new NotificationService(prisma as never);

    await expect(service.createFriendRequestNotification({
      recipientUserId: RECIPIENT_ID,
      requesterId: REQUESTER_ID,
      friendRequestId: FRIEND_REQUEST_ID,
      targetLevel: 'ATOM',
    })).resolves.toBeTruthy();

    expect(prisma.notification.create).toHaveBeenCalledTimes(1);
    expect(persisted(prisma).metadata).not.toHaveProperty('targetLevel');
    expect(persisted(prisma).content).toBe('Nouvelle demande de contact');
  });

  it('demandeur introuvable : null, aucune notification', async () => {
    const prisma = makePrismaMock(false) as unknown as { notification: { create: jest.Mock } };
    const service = new NotificationService(prisma as never);

    await expect(service.createFriendRequestNotification({
      recipientUserId: RECIPIENT_ID,
      requesterId: REQUESTER_ID,
      friendRequestId: FRIEND_REQUEST_ID,
      targetLevel: 'CLOSE',
    })).resolves.toBeNull();

    expect(prisma.notification.create).not.toHaveBeenCalled();
  });
});

describe('#14044 — emitFriendRequestNew porte le cran demandé', () => {
  it('avec io et CLOSE : la charge porte targetLevel', () => {
    const io = makeIO();
    const service = new NotificationService(makePrismaMock());
    service.setSocketIO(io as never);

    service.emitFriendRequestNew({
      receiverId: RECIPIENT_ID,
      friendRequestId: FRIEND_REQUEST_ID,
      senderId: REQUESTER_ID,
      targetLevel: 'CLOSE',
    });

    expect((io as unknown as { to: jest.Mock }).to).toHaveBeenCalledWith(ROOMS.user(RECIPIENT_ID));
    expect((io as unknown as { emit: jest.Mock }).emit).toHaveBeenCalledWith(
      SERVER_EVENTS.FRIEND_REQUEST_NEW,
      expect.objectContaining({
        friendRequestId: FRIEND_REQUEST_ID,
        senderId: REQUESTER_ID,
        receiverId: RECIPIENT_ID,
        targetLevel: 'CLOSE',
      }),
    );
  });

  it('sans niveau : la charge reste à trois champs', () => {
    const io = makeIO();
    const service = new NotificationService(makePrismaMock());
    service.setSocketIO(io as never);

    service.emitFriendRequestNew({
      receiverId: RECIPIENT_ID,
      friendRequestId: FRIEND_REQUEST_ID,
      senderId: REQUESTER_ID,
    });

    const payload = (io as unknown as { emit: jest.Mock }).emit.mock.calls[0][1] as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(['friendRequestId', 'receiverId', 'senderId']);
    expect(payload).not.toHaveProperty('targetLevel');
  });

  it('niveau illisible : la charge reste à trois champs', () => {
    const io = makeIO();
    const service = new NotificationService(makePrismaMock());
    service.setSocketIO(io as never);

    service.emitFriendRequestNew({
      receiverId: RECIPIENT_ID,
      friendRequestId: FRIEND_REQUEST_ID,
      senderId: REQUESTER_ID,
      targetLevel: 'ATOM',
    });

    const payload = (io as unknown as { emit: jest.Mock }).emit.mock.calls[0][1] as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(['friendRequestId', 'receiverId', 'senderId']);
  });

  it('sans io : no-op, même avec un niveau', () => {
    const service = new NotificationService(makePrismaMock());

    expect(() => service.emitFriendRequestNew({
      receiverId: RECIPIENT_ID,
      friendRequestId: FRIEND_REQUEST_ID,
      senderId: REQUESTER_ID,
      targetLevel: 'CLOSE',
    })).not.toThrow();
  });
});
