/**
 * #20897 — **un lecteur dont le LIEN D'ENTRÉE est ÉCHU n'est l'audience d'aucun
 * canal NOMMÉ** : ni la bannière d'un message neuf, ni la notification d'une
 * mention ajoutée par une édition.
 *
 * #20868 et #20906 ont posé la porte du lien sur la branche de ROOM d'une
 * édition, sur les octets d'un fichier, sur les adresses signées et sur l'audience
 * d'une traduction. Les canaux qui adressent une personne par son NOM sont
 * restés dehors, et la raison est structurelle : ils n'ont **aucune audience à
 * composer** — ils ont une liste de `User.id` qui leur vient du texte — donc
 * rien ne les faisait passer par `loadAdmittedAudience`.
 *
 * Pour le lecteur au lien échu, le compte des canaux était donc :
 *
 * | canal | ce qu'il recevait |
 * |---|---|
 * | `message:edited`, `attachment-updated` | rien (#20868, #20906) |
 * | octets d'un fichier, adresses signées | `403` |
 * | file hors ligne | aucune entrée |
 * | `GET …/messages` | refusé par cette exacte loi |
 * | **bannière d'écran verrouillé** | **le TEXTE du message** |
 * | **`mention:created`** | **le texte APRÈS édition** |
 *
 * C'est la leçon 275 dans sa forme la plus coûteuse : les canaux gardés rendent
 * les deux derniers plus visibles, pas moins — ce sont les seuls qui percent
 * jusqu'à la sourdine.
 *
 * ── POURQUOI DEUX TÉMOINS PAR SITE, ET QU'AUCUN NE SUBSUME L'AUTRE ──────────
 *
 * Sur l'éventail, le correctif a DEUX moitiés : une PROJECTION (les colonnes du
 * lien, sur une lecture qui a déjà lieu) et un FILTRE appliqué en CODE après la
 * lecture. Un double Prisma rend ce qu'on lui dit quel que soit son `select` :
 * un témoin de comportement reste donc VERT quand la projection disparaît, et
 * en production la colonne manquante vaut `undefined`, donc « sans lien », donc
 * ADMIS — les quatre morts comprises (#20906, constat C1). L'inverse est vrai
 * aussi : un témoin de requête ne voit pas un filtre retiré.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

import { notifyMessageRecipients } from '../../../services/messaging/messageNotificationFanOut';
import { reconcileEditedMentions } from '../../../services/messaging/messageMentions';

const CONV = '507f1f77bcf86cd799439222';
const MSG = '507f1f77bcf86cd799439251';
const SENDER_PART = '507f1f77bcf86cd799439231';
const SENDER = '507f1f77bcf86cd799439241';
/** Entré par un lien désormais ÉCHU — inscrit, donc nommable et nommé. */
const LIEN_ECHU_LECTEUR = '507f1f77bcf86cd799439242';
const MEMBRE = '507f1f77bcf86cd799439243';
/** Non mentionnés : ils exercent le lot `regular`, qui saute les déjà-notifiés. */
const REGULIER = '507f1f77bcf86cd799439244';
const REGULIER_LIEN_ECHU = '507f1f77bcf86cd799439245';

const LIEN_ECHU = 'lnk-echu';
const JADIS = new Date('2026-11-01T00:00:00.000Z');
const MAINTENANT = new Date('2026-11-20T10:00:00.000Z');

const lienEchu = { id: LIEN_ECHU, isActive: true, expiresAt: JADIS, guestRevocationPendingAt: null };

describe("l'éventail de la bannière PROJETTE les colonnes du lien d'entrée", () => {
  /**
   * La moitié qu'aucun témoin de comportement ne peut voir. La mutation qu'elle
   * nomme : retirer `...LINKED_READER_SELECT` du `select` imbriqué.
   */
  it('demande `shareLinkId`, `joinedAt` et le repli de SESSION, sans quoi la porte est aveugle', async () => {
    const findUnique = jest.fn<any>().mockResolvedValue(null);
    await notifyMessageRecipients({
      prisma: {
        participant: { findUnique: jest.fn<any>().mockResolvedValue({ userId: SENDER, displayName: 'Alice', avatar: null }) },
        user: { findUnique: jest.fn<any>().mockResolvedValue({ username: 'alice', displayName: 'Alice', avatar: null }) },
        conversation: { findUnique },
        message: { findUnique: jest.fn<any>().mockResolvedValue({ deletedAt: null }) },
        notification: { findMany: jest.fn<any>().mockResolvedValue([]), deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
        messageAttachment: { findMany: jest.fn<any>().mockResolvedValue([]) },
        userConversationPreferences: { findMany: jest.fn<any>().mockResolvedValue([]) },
        conversationShareLink: { findMany: jest.fn<any>().mockResolvedValue([]) },
      } as never,
      notificationService: {} as never,
      message: {
        id: MSG, messageType: 'text', replyToId: null, isEncrypted: false, encryptionMode: null,
        isViewOnce: false, isBlurred: false, effectFlags: 0, expiresAt: null,
        createdAt: MAINTENANT, encryptedContent: null,
      } as never,
      senderParticipantId: SENDER_PART,
      conversationId: CONV,
      processedContent: 'salut',
    });

    const projection = (findUnique.mock.calls[0][0] as any).select.participants.select;

    expect(projection.shareLinkId).toBe(true);
    expect(projection.joinedAt).toBe(true);
    // Le REPLI : une ligne dont l'id de lien ne vit que sur la session serait
    // sinon « sans lien », donc admise inconditionnellement (#20906 C1).
    expect(projection.anonymousSession).toEqual({ select: { shareLinkId: true } });
  });
});

describe("l'éventail de la bannière n'adresse pas un membre au lien ÉCHU", () => {
  const membre = (userId: string, shareLinkId: string | null) => ({
    userId,
    messageRequestAt: null,
    user: { isActive: true, deletedAt: null },
    shareLinkId,
    joinedAt: JADIS,
    anonymousSession: null,
  });

  const eventer = async () => {
    const createMessageNotification = jest.fn<any>().mockResolvedValue(null);
    const createMentionNotificationsBatch = jest.fn<any>().mockResolvedValue(0);
    await notifyMessageRecipients({
      prisma: {
        participant: { findUnique: jest.fn<any>().mockResolvedValue({ userId: SENDER, displayName: 'Alice', avatar: null }) },
        user: { findUnique: jest.fn<any>().mockResolvedValue({ username: 'alice', displayName: 'Alice', avatar: null }) },
        conversation: {
          findUnique: jest.fn<any>().mockResolvedValue({
            title: null,
            type: 'group',
            encryptionMode: null,
            // MEMBRE est VIVANT et sans lien : sans lui le lot serait vide,
            // l'unité rendrait avant d'appeler, et le témoin n'observerait plus
            // rien — vert par absence.
            participants: [
              membre(SENDER, null),
              membre(MEMBRE, null),
              membre(LIEN_ECHU_LECTEUR, LIEN_ECHU),
              membre(REGULIER, null),
              membre(REGULIER_LIEN_ECHU, LIEN_ECHU),
            ],
          }),
        },
        message: { findUnique: jest.fn<any>().mockResolvedValue({ deletedAt: null }) },
        notification: { findMany: jest.fn<any>().mockResolvedValue([]), deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
        messageAttachment: { findMany: jest.fn<any>().mockResolvedValue([]) },
        userConversationPreferences: { findMany: jest.fn<any>().mockResolvedValue([]) },
        // La loi LIT ce lien : son échéance est le seul fait qui décide ici.
        conversationShareLink: { findMany: jest.fn<any>().mockResolvedValue([lienEchu]) },
      } as never,
      notificationService: {
        createReplyNotification: jest.fn<any>().mockResolvedValue(null),
        createMentionNotificationsBatch,
        createMessageNotification,
      } as never,
      message: {
        id: MSG, messageType: 'text', replyToId: null, isEncrypted: false, encryptionMode: null,
        isViewOnce: false, isBlurred: false, effectFlags: 0, expiresAt: null,
        createdAt: MAINTENANT, encryptedContent: null,
      } as never,
      senderParticipantId: SENDER_PART,
      conversationId: CONV,
      processedContent: 'salut tout le monde',
      validatedMentionUserIds: [LIEN_ECHU_LECTEUR, MEMBRE],
    });
    return { createMessageNotification, createMentionNotificationsBatch };
  };

  it('ne pousse aucune bannière de message vers lui, et sert le membre légitime', async () => {
    const { createMessageNotification } = await eventer();

    const destinataires = createMessageNotification.mock.calls.map((call: any) => call[0].recipientUserId as string);
    // Le membre sans lien est servi — la garde retire un lecteur, pas le canal.
    expect(destinataires).toContain(REGULIER);
    expect(destinataires).not.toContain(REGULIER_LIEN_ECHU);
  });

  /**
   * Le `memberIds` de l'éventail est la porte d'ADMISSION du lot de mentions
   * (`createMentionNotificationsBatch`, 3e argument, dont le filtre interne est
   * `if (!memberIds.includes(userId)) return false`). Le filtre est posé à la
   * COMPOSITION de cette liste, donc les TROIS lots en héritent — une garde
   * posée sur un seul se lirait comme posée sur le SUJET et ne le serait que sur
   * son CHEMIN (cycle 127).
   */
  it("ne le met pas dans le `memberIds` qui AUTORISE le lot de mentions", async () => {
    const { createMentionNotificationsBatch } = await eventer();

    expect(createMentionNotificationsBatch).toHaveBeenCalled();
    const memberIds = createMentionNotificationsBatch.mock.calls[0][2] as string[];
    expect(memberIds).toContain(MEMBRE);
    expect(memberIds).not.toContain(LIEN_ECHU_LECTEUR);
  });
});

describe("une édition qui ajoute une mention n'admet pas un lecteur au lien ÉCHU", () => {
  /**
   * Le double HONORE la clause de la lecture CIBLÉE de la loi
   * (`userId ∈ les nommés`) : sans cela, le témoin serait vert avant comme
   * après. C'est la leçon du harnais de #20100 — « un témoin qui ne peut pas
   * tomber n'est pas un témoin », et sa fixture est le second endroit où on
   * l'oublie.
   */
  const harness = async () => {
    const batch = jest.fn<any>().mockResolvedValue(1);
    const rows = [
      { userId: SENDER, shareLinkId: null },
      { userId: MEMBRE, shareLinkId: null },
      { userId: LIEN_ECHU_LECTEUR, shareLinkId: LIEN_ECHU },
    ];
    const ligne = (row: { userId: string; shareLinkId: string | null }) => ({
      id: row.userId,
      userId: row.userId,
      messageRequestAt: null,
      bannedAt: null,
      isActive: true,
      historyFloorAt: null,
      shareLinkId: row.shareLinkId,
      joinedAt: JADIS,
      anonymousSession: null,
      user: { isActive: true, deletedAt: null },
    });

    const prisma = {
      mention: { findMany: jest.fn<any>().mockResolvedValue([]), deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
      message: {
        update: jest.fn<any>().mockResolvedValue({}),
        findUnique: jest.fn<any>().mockResolvedValue({
          createdAt: MAINTENANT, messageType: 'text', isEncrypted: false,
          isViewOnce: false, isBlurred: false, effectFlags: 0, expiresAt: null, ephemeralDuration: null,
        }),
      },
      user: {
        findMany: jest.fn<any>().mockResolvedValue([]),
        findUnique: jest.fn<any>().mockResolvedValue({ username: 'ed', displayName: 'Ed', avatar: null }),
      },
      participant: {
        findMany: jest.fn<any>(async (args: any) => {
          // La lecture CIBLÉE de la loi des lecteurs nommés : on l'honore, sans
          // quoi la porte jugerait des lignes qu'elle n'a pas demandées.
          const nommes = args?.where?.userId?.in as string[] | undefined;
          const retenus = nommes === undefined ? rows : rows.filter((row) => nommes.includes(row.userId));
          return retenus.map(ligne);
        }),
        findUnique: jest.fn<any>().mockResolvedValue({ userId: SENDER, isActive: true, bannedAt: null, conversationId: CONV }),
        findFirst: jest.fn<any>().mockResolvedValue({ id: SENDER_PART, userId: SENDER }),
      },
      conversation: {
        findUnique: jest.fn<any>().mockResolvedValue({ participants: rows.map(ligne) }),
      },
      conversationShareLink: { findMany: jest.fn<any>().mockResolvedValue([lienEchu]) },
      userBlock: { findMany: jest.fn<any>().mockResolvedValue([]) },
    };

    await reconcileEditedMentions({
      prisma: prisma as never,
      mentionService: {
        extractMentions: () => [LIEN_ECHU_LECTEUR, MEMBRE],
        extractMentionsWithParticipants: () => ['lienechu', 'membre'],
        resolveUsernames: async () => new Map([
          ['lienechu', { id: LIEN_ECHU_LECTEUR, username: 'lienechu' }],
          ['membre', { id: MEMBRE, username: 'membre' }],
        ]),
        validateMentionPermissions: async () => ({ validUserIds: [LIEN_ECHU_LECTEUR, MEMBRE] }),
        createMentions: jest.fn<any>().mockResolvedValue(undefined),
      } as never,
      notificationService: { createMentionNotificationsBatch: batch } as never,
      message: { id: MSG, conversationId: CONV, senderId: SENDER_PART, expiresAt: null } as never,
      content: 'coucou @lienechu @membre',
      editorUserId: SENDER,
      onError: () => undefined,
    } as never);

    return batch;
  };

  it("ne l'admet pas parmi les mentionnés notifiés, et sert le membre légitime", async () => {
    const batch = await harness();

    expect(batch).toHaveBeenCalled();
    const notifies = batch.mock.calls[0][0] as string[];
    expect(notifies).toContain(MEMBRE);
    expect(notifies).not.toContain(LIEN_ECHU_LECTEUR);
  });
});
