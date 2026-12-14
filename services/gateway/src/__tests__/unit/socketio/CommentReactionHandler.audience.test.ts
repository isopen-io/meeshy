/**
 * CommentReactionHandler — l'AUDIENCE d'une réaction de commentaire par socket.
 *
 * Qui est refusé (post restreint, `postId` du payload non cru, commentaire
 * absent) et qui reçoit (room du post ET salon de fil de l'auteur, #23833).
 * Ces témoins vivaient dans `CommentReactionHandler.test.ts`, que #23833 avait
 * porté à 1 103 lignes : le cliquet `gateway-test-file-size-budget` (#4531)
 * l'a refusé, et une suite se découpe par RESPONSABILITÉ (#23851).
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';

// ===== MOCKS =====

jest.mock('../../../services/CommentReactionService', () => ({
  CommentReactionService: jest.fn(),
}));

jest.mock('../../../services/notifications/NotificationService', () => ({
  NotificationService: jest.fn(),
}));

jest.mock('../../../validation/socket-event-schemas', () => ({
  SocketCommentReactionAddSchema: {
    safeParse: jest.fn(),
  },
  SocketCommentReactionRemoveSchema: {
    safeParse: jest.fn(),
  },
  SocketCommentReactionRequestSyncSchema: {
    safeParse: jest.fn(),
  },
}));

jest.mock('../../../middleware/validation', () => ({
  validateSocketEvent: jest.fn(),
  isValidationFailure: jest.fn((r) => !r.success),
}));

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn().mockReturnValue({
      info: jest.fn(),
      debug: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    }),
  },
}));

const mockCheckLimit = jest.fn<() => Promise<boolean>>();
// #22036 — double de module ENTIER : vraie table des budgets + port complet.
jest.mock('../../../utils/socket-rate-limiter', () => {
  const { limiterModuleDouble } = require('../../helpers/socket-rate-limiter-double');
  return limiterModuleDouble({
    actual: jest.requireActual('../../../utils/socket-rate-limiter'),
    probes: { allowed: (...a: unknown[]) => mockCheckLimit(...(a as [])) },
    instance: { checkLimit: mockCheckLimit },
  });
});

// Import after mocks
import { CommentReactionHandler } from '../../../socketio/handlers/CommentReactionHandler';
import type { CommentReactionService } from '../../../services/CommentReactionService';
import {
  COMMENT_ID,
  POST_ID,
  USER_ID,
  ANOTHER_USER_ID,
  SOCKET_ID,
  EMOJI,
  createMockSocket,
  createMockIO,
  createMockCommentReactionService,
  createMockNotificationService,
  createMockPrisma,
  createConnectedUsers,
  createSocketToUser,
  sampleUpdateEvent,
  sampleReactionData,
} from '../../helpers/comment-reaction-handler-harness';
import type { NotificationService } from '../../../services/notifications/NotificationService';
import { validateSocketEvent } from '../../../middleware/validation';


// ===== TESTS =====

// ===== TESTS =====

describe('CommentReactionHandler — audience', () => {
  let handler: CommentReactionHandler;
  let mockIO: ReturnType<typeof createMockIO>;
  let mockPrisma: any;
  let mockReactionService: jest.Mocked<CommentReactionService>;
  let mockNotificationService: any;
  let connectedUsers: Map<string, unknown>;
  let socketToUser: Map<string, string>;

  const mockValidate = validateSocketEvent as jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();

    // Reset rate limiter to allow by default
    mockCheckLimit.mockResolvedValue(true);

    mockIO = createMockIO();
    mockPrisma = createMockPrisma(USER_ID);
    mockReactionService = createMockCommentReactionService();
    mockNotificationService = createMockNotificationService();
    connectedUsers = createConnectedUsers(USER_ID);
    socketToUser = createSocketToUser(SOCKET_ID, USER_ID);

    // Set default mock return values
    mockPrisma.postComment.findUnique.mockResolvedValue({ authorId: USER_ID });
    mockNotificationService.createCommentReactionNotification.mockResolvedValue(undefined);
    // Default: PUBLIC post, not deleted
    mockPrisma.post.findUnique.mockResolvedValue({
      id: POST_ID,
      authorId: ANOTHER_USER_ID,
      visibility: 'PUBLIC',
      visibilityUserIds: [],
      deletedAt: null,
    });
    // Le même post, vu par la garde d'audience via le commentaire visé.
    mockPrisma.postComment.findFirst.mockResolvedValue({
      postId: POST_ID,
      post: { authorId: ANOTHER_USER_ID, visibility: 'PUBLIC', visibilityUserIds: [] },
    });

    handler = new CommentReactionHandler({
      io: mockIO as any,
      prisma: mockPrisma,
      notificationService: mockNotificationService,
      commentReactionService: mockReactionService,
      connectedUsers: connectedUsers as any,
      socketToUser,
    });
  });

  // ===== Audience du post portant le commentaire =====

  describe('audience du post portant le commentaire', () => {
    /**
     * Ce handler importait `canUserViewPost` et portait un wrapper privé
     * `_canUserViewPost` — que RIEN n'appelait. L'intention était écrite, le
     * branchement manquait : réagir au commentaire d'un post restreint
     * réussissait, pesait dans les agrégats et notifiait l'auteur du
     * commentaire.
     */
    it('test_handleAddReaction_privatePost_deniesAndNeverReachesService', async () => {
      const socket = createMockSocket();
      const data = { commentId: COMMENT_ID, postId: POST_ID, emoji: EMOJI };
      const callback = jest.fn();

      mockValidate.mockReturnValue({ success: true, data });
      mockPrisma.postComment.findFirst.mockResolvedValue({
        postId: POST_ID,
        post: { authorId: ANOTHER_USER_ID, visibility: 'PRIVATE', visibilityUserIds: [] },
      });

      await handler.handleAddReaction(socket as any, data, callback);

      expect(mockReactionService.addReaction).not.toHaveBeenCalled();
      expect(callback).toHaveBeenCalledWith({ success: false, error: 'Comment not found' });
    });

    it('test_handleAddReaction_payloadPostIdIsNotTrusted_deniesOnRealPost', async () => {
      const socket = createMockSocket();
      // Le payload annonce un post public ; le commentaire visé appartient en
      // réalité à un autre post, privé.
      const data = { commentId: COMMENT_ID, postId: POST_ID, emoji: EMOJI };
      const callback = jest.fn();

      mockValidate.mockReturnValue({ success: true, data });
      mockPrisma.post.findFirst.mockResolvedValue({
        authorId: ANOTHER_USER_ID,
        visibility: 'PUBLIC',
        visibilityUserIds: [],
      });
      mockPrisma.postComment.findFirst.mockResolvedValue({
        postId: 'p-autre',
        post: { authorId: ANOTHER_USER_ID, visibility: 'PRIVATE', visibilityUserIds: [] },
      });

      await handler.handleAddReaction(socket as any, data, callback);

      expect(mockReactionService.addReaction).not.toHaveBeenCalled();
    });

    it('test_handleAddReaction_missingComment_denies', async () => {
      const socket = createMockSocket();
      const data = { commentId: COMMENT_ID, postId: POST_ID, emoji: EMOJI };
      const callback = jest.fn();

      mockValidate.mockReturnValue({ success: true, data });
      mockPrisma.postComment.findFirst.mockResolvedValue(null);

      await handler.handleAddReaction(socket as any, data, callback);

      expect(mockReactionService.addReaction).not.toHaveBeenCalled();
      expect(callback).toHaveBeenCalledWith({ success: false, error: 'Comment not found' });
    });

    it('test_handleRemoveReaction_privatePost_deniesAndNeverReachesService', async () => {
      const socket = createMockSocket();
      const data = { commentId: COMMENT_ID, postId: POST_ID, emoji: EMOJI };
      const callback = jest.fn();

      mockValidate.mockReturnValue({ success: true, data });
      mockPrisma.postComment.findFirst.mockResolvedValue({
        postId: POST_ID,
        post: { authorId: ANOTHER_USER_ID, visibility: 'PRIVATE', visibilityUserIds: [] },
      });

      await handler.handleRemoveReaction(socket as any, data, callback);

      expect(mockReactionService.removeReaction).not.toHaveBeenCalled();
      expect(callback).toHaveBeenCalledWith({ success: false, error: 'Comment not found' });
    });

    it('test_handleAddReaction_friendsPostOfFriend_allows', async () => {
      const socket = createMockSocket();
      const data = { commentId: COMMENT_ID, postId: POST_ID, emoji: EMOJI };
      const callback = jest.fn();

      mockValidate.mockReturnValue({ success: true, data });
      mockPrisma.postComment.findFirst.mockResolvedValue({
        postId: POST_ID,
        post: { authorId: ANOTHER_USER_ID, visibility: 'FRIENDS', visibilityUserIds: [] },
      });
      mockPrisma.friendRequest.findFirst.mockResolvedValue({ id: 'fr-1' });
      mockReactionService.addReaction.mockResolvedValue(sampleReactionData);
      mockReactionService.createUpdateEvent.mockResolvedValue(sampleUpdateEvent);

      await handler.handleAddReaction(socket as any, data, callback);

      expect(mockReactionService.addReaction).toHaveBeenCalled();
    });
  });
  /**
   * #23833 — le salon de fil de l'AUTEUR du commentaire fait partie de l'audience
   * du transport SOCKET, comme il l'est depuis toujours du transport REST.
   *
   * Les deux transports écrivent la MÊME table `commentReaction` — le dépôt le
   * dit (`socialEmissionCore.ts` : « deux transports d'une seule mutation ») — et
   * ils ne servaient pas la même audience : REST sert `ROOMS.feed(auteur)` **et**
   * `ROOMS.post(postId)` (le doc-comment d'`emitCommentActivity` nomme les deux),
   * le socket servait la seule room du post.
   *
   * Or `ROOMS.post(<id>)` n'est rejointe que par `post:join`, donc **tant qu'un
   * écran MONTRE la publication**, quand `ROOMS.feed(<userId>)` est rejointe
   * inconditionnellement à l'authentification de tout compte inscrit. L'auteur
   * d'un commentaire qui n'a pas la publication à l'écran était donc hors de la
   * seule adresse servie — et c'est le transport des deux clients mobiles
   * (`CommentHeartTransport.swift` : « réaction socket ❤️ (source unique) »).
   *
   * ## Ces témoins vivent ICI, et pas dans l'autre suite du handler
   *
   * `socketio/handlers/__tests__/CommentReactionHandler.test.ts` double le module
   * d'ACL en bloc, et son `loadCommentPostAcl` ne rend **pas** `authorId` : dans
   * cette suite-là, `thread.authorId` vaut toujours `undefined`, donc ni cette
   * adresse ni la séparation de l'AUTEUR (#20236) n'y sont exerçables. Son
   * doc-comment le dit déjà et renvoie ici. Le `postComment.findFirst` de CETTE
   * suite l'omettait aussi par défaut — ces témoins le fournissent, et c'est la
   * précondition de ce qu'ils prouvent.
   */
  describe('#23833 — l’audience d’une réaction de commentaire par socket', () => {
    const aclWithAuthor = () => {
      mockPrisma.postComment.findFirst.mockResolvedValue({
        postId: POST_ID,
        authorId: ANOTHER_USER_ID,
        post: { authorId: ANOTHER_USER_ID, visibility: 'PUBLIC', visibilityUserIds: [] },
      });
    };

    const drive = async (methode: 'handleAddReaction' | 'handleRemoveReaction') => {
      const data = { commentId: COMMENT_ID, postId: POST_ID, emoji: EMOJI };
      mockValidate.mockReturnValue({ success: true, data });
      mockReactionService.addReaction.mockResolvedValue(sampleReactionData);
      mockReactionService.removeReaction.mockResolvedValue(true as never);
      mockReactionService.createUpdateEvent.mockResolvedValue(sampleUpdateEvent);
      aclWithAuthor();
      await (handler as any)[methode](createMockSocket(), data, jest.fn());
    };

    it('la POSE adresse le salon de fil de l’auteur, en plus de la room du post', async () => {
      await drive('handleAddReaction');

      expect(mockIO._rooms).toEqual(
        expect.arrayContaining([`post:${POST_ID}`, `feed:${ANOTHER_USER_ID}`]),
      );
    });

    it('le RETRAIT l’adresse aussi — c’est le chemin qui annonce une activité qui DISPARAÎT', async () => {
      await drive('handleRemoveReaction');

      expect(mockIO._rooms).toEqual(
        expect.arrayContaining([`post:${POST_ID}`, `feed:${ANOTHER_USER_ID}`]),
      );
    });

    // UNE SEULE ÉMISSION. Socket.IO ne dédoublonne par socket que PAR ÉMISSION :
    // l'auteur qui a AUSSI la publication à l'écran recevrait deux copies si les
    // deux adresses partaient séparément. C'est elle qui interdit de recopier la
    // forme du jumeau REST, qui émet son salon de fil dans une émission à part.
    it('les deux adresses partent dans UNE SEULE émission', async () => {
      await drive('handleAddReaction');

      // Une chaîne pour la diffusion de room, une pour l'acteur (`emitToActor`),
      // qui est une émission à part PAR CONSTRUCTION (#20337).
      expect(mockIO.to).toHaveBeenCalledTimes(2);
    });

    // L'ACTEUR est toujours dans `separated` (#20337), donc « on aime son propre
    // commentaire » ne double pas non plus : ses sockets sortent de la diffusion
    // de room, et il reçoit sa charge FILTRÉE par `emitToActor`. Un `except` posé
    // sur la chaîne vaut pour TOUTE la chaîne — c'est ce qui dispense du garde
    // explicite que le jumeau REST doit poser autour de son salon de fil.
    it('la loi de séparation retire des DEUX adresses à la fois', async () => {
      await drive('handleAddReaction');

      expect(mockIO._excepted).toEqual(expect.arrayContaining([`user:${USER_ID}`]));
    });
  });
});
