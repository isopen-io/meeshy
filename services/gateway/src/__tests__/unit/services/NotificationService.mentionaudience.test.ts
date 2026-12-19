/**
 * Les deux lots de notification de mention n'ont plus le MÊME rapport à
 * l'AUDIENCE du post — décision produit 2026-08-19.
 *
 * `createCommentMentionNotificationsBatch` filtre toujours : commenter
 * n'ouvre aucun droit, l'audience du post y reste souveraine. Tout le reste du
 * domaine social filtre de la même façon : `createStoryCommentNotificationsBatch`
 * (`canSeePost`), `createFriendContentNotificationsBatch` (ONLY/EXCEPT/COMMUNITY),
 * `SocialEventsHandler.getVisibilityFilteredRecipients`,
 * `StoryTextObjectTranslationService.resolveBroadcastRecipients`.
 *
 * `createPostMentionNotificationsBatch`, lui, NE FILTRE PLUS par l'audience :
 * nommer quelqu'un dans un post lui OUVRE désormais le contenu
 * (`resolveReferenceAccess`). Mais être autorisé à lire n'est pas être PRÉVENU
 * (#14168) : dans les deux lots, seul un LIEN de celui qui nomme reçoit la
 * mention. Ici tout le monde est lié sauf `STRANGER_ID` ; la règle de lien
 * elle-même est tenue par `mention-lien-14168.test.ts`.
 *
 * @jest-environment node
 */

jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: {
    sanitize: (input: string) => input?.replace(/<[^>]*>/g, '') || '',
  },
}));

jest.mock('../../../utils/sanitize', () => ({
  SecuritySanitizer: {
    sanitizeText: jest.fn((input: string) => input?.replace(/<[^>]*>/g, '') || ''),
    sanitizeUsername: jest.fn((input: string) => input?.replace(/[^a-zA-Z0-9_.-]/g, '').substring(0, 50) || ''),
    sanitizeURL: jest.fn(() => null),
    sanitizeJSON: jest.fn((input: unknown) => input),
    isValidNotificationType: jest.fn(() => true),
    isValidPriority: jest.fn(() => true),
  },
}));

jest.mock('@meeshy/shared/prisma/client', () => {
  const mockPrisma = {
    notification: {
      create: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
      count: jest.fn(),
      groupBy: jest.fn(),
      createMany: jest.fn(),
    },
    notificationPreference: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    user: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
    },
    userPreferences: {
      findUnique: jest.fn(),
    },
    userRelation: {
      findUnique: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
    },
    friendRequest: {
      findMany: jest.fn(),
    },
    communityMember: {
      findMany: jest.fn(),
    },
    participant: {
      findMany: jest.fn(),
    },
    message: {
      findMany: jest.fn(async ({ where }: { where: { senderId: { in: string[] } } }) =>
        where.senderId.in.map((senderId) => ({ senderId }))
      ),
    },
  };

  return {
    PrismaClient: jest.fn(() => mockPrisma),
  };
});

jest.mock('firebase-admin/app', () => ({
  getApps: jest.fn(() => []),
  initializeApp: jest.fn(),
  cert: jest.fn(),
}));
jest.mock('firebase-admin/messaging', () => ({
  getMessaging: jest.fn(() => ({ send: jest.fn().mockResolvedValue('message-id') })),
}));

jest.mock('fs', () => ({
  existsSync: jest.fn().mockReturnValue(false),
  readFileSync: jest.fn(),
}));

jest.mock('../../../utils/logger', () => ({
  logger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

jest.mock('../../../utils/logger-enhanced', () => ({
  ...jest.requireActual<Record<string, unknown>>('../../../utils/logger-enhanced'),
  notificationLogger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
  securityLogger: { logViolation: jest.fn(), logAttempt: jest.fn(), logSuccess: jest.fn() },
}));

import { NotificationService } from '../../../services/notifications/NotificationService';
import { PrismaClient } from '@meeshy/shared/prisma/client';
import { aliveAndUnblocked, userRelationRows } from '../../helpers/linked-to-everyone';

const AUTHOR_ID = '507f1f77bcf86cd799439001';
const FRIEND_ID = '507f1f77bcf86cd799439002';
const STRANGER_ID = '507f1f77bcf86cd799439003';
const DM_CONTACT_ID = '507f1f77bcf86cd799439004';
const DM_CONVERSATION_ID = '507f1f77bcf86cd7994390d1';
const POST_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const COMMENT_ID = 'bbbbbbbbbbbbbbbbbbbbbbbb';

describe('NotificationService — les mentions respectent l’audience du post', () => {
  let service: NotificationService;
  let prisma: any;

  beforeEach(() => {
    jest.clearAllMocks();

    prisma = new PrismaClient();
    service = new NotificationService(prisma);
    service.setSocketIO({ to: jest.fn().mockReturnThis(), emit: jest.fn() } as any, new Map());

    prisma.userPreferences.findUnique.mockResolvedValue(null);
    prisma.user.findUnique.mockResolvedValue({
      username: 'author',
      displayName: 'Author',
      avatar: null,
    });
    prisma.user.findMany.mockImplementation(aliveAndUnblocked());
    prisma.userRelation.findMany.mockImplementation(userRelationRows('FRIEND', [STRANGER_ID]));
    prisma.notification.create.mockResolvedValue({
      id: 'notif-1',
      type: 'user_mentioned',
      isRead: false,
      createdAt: new Date(),
    });
    // L'ami l'est dans les deux sens ; l'inconnu n'apparaît dans aucun lien.
    prisma.friendRequest.findMany.mockResolvedValue([
      { senderId: AUTHOR_ID, receiverId: FRIEND_ID },
    ]);
    prisma.communityMember.findMany.mockResolvedValue([]);
    // Par défaut l'auteur n'a AUCUNE conversation directe : les refus vérifiés
    // ci-dessous sont des refus d'audience, pas l'effet d'un délégué absent.
    prisma.participant.findMany.mockResolvedValue([]);
  });

  /**
   * Donne à l'auteur une conversation directe active avec `DM_CONTACT_ID` —
   * l'audience de consommation admet amis ∪ contacts DM, exactement comme le
   * feed qui montre le post à ce contact.
   */
  const givenAuthorHasDirectContact = (): void => {
    prisma.participant.findMany.mockImplementation(async ({ where }: any) =>
      where?.userId === AUTHOR_ID
        ? [{ conversationId: DM_CONVERSATION_ID }]
        : (where?.userId?.in as string[] ?? [])
            .filter((id) => id === DM_CONTACT_ID)
            .map((id) => ({ id: `participant-${id}`, userId: id }))
    );
  };

  /** Les destinataires réellement notifiés, lus sur les écritures de notification. */
  const notifiedUserIds = (): string[] =>
    (prisma.notification.create.mock.calls as Array<[{ data: { userId: string } }]>).map(
      (call) => call[0].data.userId
    );

  describe('createPostMentionNotificationsBatch', () => {
    it('un post réservé aux amis ne décide plus : l’ami nommé est prévenu, l’inconnu nommé ne l’est pas (#14168)', async () => {
      await service.createPostMentionNotificationsBatch({
        postId: POST_ID,
        posterId: AUTHOR_ID,
        mentionedUserIds: [FRIEND_ID, STRANGER_ID],
        postExcerpt: 'secret entre amis, coucou @stranger',
        visibility: 'FRIENDS',
      });

      expect(notifiedUserIds()).toEqual([FRIEND_ID]);
    });

    it('même sur un post PRIVATE, la visibilité ne décide pas : seul le lien le fait (#14168)', async () => {
      await service.createPostMentionNotificationsBatch({
        postId: POST_ID,
        posterId: AUTHOR_ID,
        mentionedUserIds: [FRIEND_ID, STRANGER_ID],
        postExcerpt: 'brouillon',
        visibility: 'PRIVATE',
      });

      expect(notifiedUserIds()).toEqual([FRIEND_ID]);
    });

    it('l\'appartenance à ONLY ne décide plus : un lien hors liste est prévenu, un inconnu sur la liste ne l\'est pas (#14168)', async () => {
      await service.createPostMentionNotificationsBatch({
        postId: POST_ID,
        posterId: AUTHOR_ID,
        mentionedUserIds: [FRIEND_ID, STRANGER_ID],
        postExcerpt: 'pour toi seul',
        visibility: 'ONLY',
        visibilityUserIds: [STRANGER_ID],
      });

      expect(notifiedUserIds()).toEqual([FRIEND_ID]);
    });

    it('notifie DÉSORMAIS un ami explicitement exclu par EXCEPT — l\'exclusion de visibilité ne décide plus', async () => {
      await service.createPostMentionNotificationsBatch({
        postId: POST_ID,
        posterId: AUTHOR_ID,
        mentionedUserIds: [FRIEND_ID],
        postExcerpt: 'sauf toi',
        visibility: 'EXCEPT',
        visibilityUserIds: [FRIEND_ID],
      });

      expect(notifiedUserIds()).toEqual([FRIEND_ID]);
    });

    it('ne prévient pas un INCONNU nommé dans un post PUBLIC — il peut le lire, rien ne le lui pousse (#14168)', async () => {
      await service.createPostMentionNotificationsBatch({
        postId: POST_ID,
        posterId: AUTHOR_ID,
        mentionedUserIds: [STRANGER_ID],
        postExcerpt: 'bravo @stranger',
        visibility: 'PUBLIC',
      });

      expect(notifiedUserIds()).toEqual([]);
    });

    it('prévient un contact DM nommé dans un post FRIENDS, pas l\'inconnu nommé à côté — le feed n\'est plus ce qui décide', async () => {
      givenAuthorHasDirectContact();

      await service.createPostMentionNotificationsBatch({
        postId: POST_ID,
        posterId: AUTHOR_ID,
        mentionedUserIds: [DM_CONTACT_ID, STRANGER_ID],
        postExcerpt: 'coucou @dm et @stranger',
        visibility: 'FRIENDS',
      });

      expect(notifiedUserIds()).toEqual([DM_CONTACT_ID]);
    });

    it('notifie DÉSORMAIS un contact DM explicitement exclu par EXCEPT', async () => {
      givenAuthorHasDirectContact();

      await service.createPostMentionNotificationsBatch({
        postId: POST_ID,
        posterId: AUTHOR_ID,
        mentionedUserIds: [DM_CONTACT_ID],
        postExcerpt: 'sauf toi',
        visibility: 'EXCEPT',
        visibilityUserIds: [DM_CONTACT_ID],
      });

      expect(notifiedUserIds()).toEqual([DM_CONTACT_ID]);
    });

    it('notifie DÉSORMAIS même quand le graphe d’audience est illisible — la mention de POST ne le consulte plus du tout', async () => {
      prisma.friendRequest.findMany.mockRejectedValue(new Error('mongo down'));

      await service.createPostMentionNotificationsBatch({
        postId: POST_ID,
        posterId: AUTHOR_ID,
        mentionedUserIds: [FRIEND_ID],
        postExcerpt: 'entre amis',
        visibility: 'FRIENDS',
      });

      expect(notifiedUserIds()).toEqual([FRIEND_ID]);
      // Le chemin de référence ne dépend plus du graphe ami : une panne du
      // graphe n'a plus rien à faire échouer ici.
      expect(prisma.friendRequest.findMany).not.toHaveBeenCalled();
    });
  });

  describe('createCommentMentionNotificationsBatch', () => {
    it('ne notifie PAS un inconnu nommé dans un commentaire sur un post réservé aux amis', async () => {
      await service.createCommentMentionNotificationsBatch({
        commentId: COMMENT_ID,
        postId: POST_ID,
        commenterId: FRIEND_ID,
        postAuthorId: AUTHOR_ID,
        mentionedUserIds: [STRANGER_ID],
        commentExcerpt: 'regarde ça @stranger',
        visibility: 'FRIENDS',
      });

      expect(notifiedUserIds()).toEqual([]);
    });

    it('l’audience est celle du POST, pas celle du commentateur', async () => {
      // Le commentateur est un ami de l'auteur ; le mentionné aussi. Le graphe
      // interrogé doit être celui de l'AUTEUR du post — c'est lui qui a choisi
      // qui peut voir. Un graphe centré sur le commentateur admettrait des gens
      // que l'auteur n'a jamais autorisés.
      await service.createCommentMentionNotificationsBatch({
        commentId: COMMENT_ID,
        postId: POST_ID,
        commenterId: DM_CONTACT_ID,
        postAuthorId: AUTHOR_ID,
        mentionedUserIds: [FRIEND_ID],
        commentExcerpt: 'coucou @friend',
        visibility: 'FRIENDS',
      });

      expect(notifiedUserIds()).toEqual([FRIEND_ID]);
      // Le graphe de niveaux (`userRelation`) porte désormais le lien FRIEND,
      // et répond sans repli sur `friendRequest` (#13931) — c'est lui qu'il
      // faut voir interrogé depuis l'AUTEUR, pas `friendRequest`.
      const where = prisma.userRelation.findMany.mock.calls[0][0].where;
      expect(JSON.stringify(where)).toContain(AUTHOR_ID);
    });

    it('notifie normalement un lien du commentateur sur un post PUBLIC — jamais un inconnu (#14168)', async () => {
      await service.createCommentMentionNotificationsBatch({
        commentId: COMMENT_ID,
        postId: POST_ID,
        commenterId: FRIEND_ID,
        postAuthorId: AUTHOR_ID,
        mentionedUserIds: [STRANGER_ID, DM_CONTACT_ID],
        commentExcerpt: 'coucou @stranger',
        visibility: 'PUBLIC',
      });

      expect(notifiedUserIds()).toEqual([DM_CONTACT_ID]);
    });

    it('notifie un contact DM non-ami nommé dans un commentaire sur un post FRIENDS', async () => {
      givenAuthorHasDirectContact();

      await service.createCommentMentionNotificationsBatch({
        commentId: COMMENT_ID,
        postId: POST_ID,
        commenterId: FRIEND_ID,
        postAuthorId: AUTHOR_ID,
        mentionedUserIds: [DM_CONTACT_ID],
        commentExcerpt: 'regarde ça @dm',
        visibility: 'FRIENDS',
      });

      expect(notifiedUserIds()).toEqual([DM_CONTACT_ID]);
    });

    it('ne notifie personne sur un post PRIVATE', async () => {
      await service.createCommentMentionNotificationsBatch({
        commentId: COMMENT_ID,
        postId: POST_ID,
        commenterId: AUTHOR_ID,
        postAuthorId: AUTHOR_ID,
        mentionedUserIds: [FRIEND_ID],
        commentExcerpt: 'note perso @friend',
        visibility: 'PRIVATE',
      });

      expect(notifiedUserIds()).toEqual([]);
    });
  });
});
