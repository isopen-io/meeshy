/**
 * #20897 — la notification d'une mention ajoutée par une ÉDITION n'interrogeait
 * pas la porte des liens.
 *
 * C'est le puits le PIRE des deux : une bannière haute priorité, un e-mail
 * immédiat, et le texte gravé dans la base locale de l'appareil par la
 * pré-inscription de la NSE. Un inscrit entré par un lien ÉCHU le recevait
 * entier, pendant que `GET …/messages` et `/sync` lui refusent le même message.
 *
 * ── CE QUE LA PORTE COÛTE ICI, ET POURQUOI C'EST ÉCRIT ──────────────────────
 *
 * Rien qu'une COLONNE : la lecture des participants existait déjà, et
 * `MENTION_RECIPIENT_SELECT` lui ajoute l'identifiant de ligne et le lien
 * d'entrée. C'est la troisième fois que ce fichier de production paie ce
 * motif — « une projection trop étroite rend une loi impossible en aval sans
 * qu'aucun témoin ne rougisse » — d'où un témoin qui assert sur la REQUÊTE en
 * plus du rendu.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { NO_SEALED_QUOTE } from '../../../../socketio/quotedEphemeralAudience';

import { reconcileEditedMentions } from '../../../../services/messaging/messageMentions';

const CONV = '507f1f77bcf86cd799439222';
const MSG = '507f1f77bcf86cd799439251';
const SENDER_PART = '507f1f77bcf86cd799439231';
const SENDER = '507f1f77bcf86cd799439241';
/** Entré par un lien ÉCHU — la seule mort qui retire un INSCRIT (#20896 (2)). */
const LIE = '507f1f77bcf86cd799439242';
const MEMBRE = '507f1f77bcf86cd799439243';

const EXPIRED = new Date('2026-11-01T00:00:00.000Z');

type Row = {
  id: string;
  userId: string;
  messageRequestAt: Date | null;
  shareLinkId: string | null;
  joinedAt: Date;
  anonymousSession: null;
  user: { isActive: boolean; deletedAt: Date | null };
};

const row = (userId: string, shareLinkId: string | null): Row => ({
  id: `p-${userId}`,
  userId,
  messageRequestAt: null,
  shareLinkId,
  joinedAt: new Date('2026-11-20T09:00:00.000Z'),
  anonymousSession: null,
  user: { isActive: true, deletedAt: null },
});

const harness = async (links: ReadonlyArray<{ id: string; expiresAt: Date | null }>) => {
  const batch = jest.fn<any>().mockResolvedValue(1);
  const participantSelects: unknown[] = [];
  // MEMBRE est nommé lui aussi, et il est ADMIS : sans lui le lot serait vide,
  // l'unité rendrait avant d'appeler, et le témoin n'observerait plus rien —
  // vert par absence, ce que l'audit de #20100 avait déjà attrapé ici.
  const rows = [row(SENDER, null), row(MEMBRE, null), row(LIE, 'l-expired')];

  const prisma = {
    mention: { findMany: jest.fn<any>().mockResolvedValue([]), deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    message: {
      update: jest.fn<any>().mockResolvedValue({}),
      findUnique: jest.fn<any>().mockResolvedValue({
        createdAt: new Date('2026-11-20T10:00:00Z'), messageType: 'text', isEncrypted: false,
        isViewOnce: false, isBlurred: false, effectFlags: 0, expiresAt: null, ephemeralDuration: null,
      }),
    },
    user: {
      findMany: jest.fn<any>().mockResolvedValue([]),
      findUnique: jest.fn<any>().mockResolvedValue({ username: 'ed', displayName: 'Ed', avatar: null }),
    },
    userMessageDeletion: { findMany: async () => [] },
    participant: {
      // Le double HONORE le `where` : la lecture des DEMANDES EN ATTENTE
      // (`messageRequestAt`) est une seconde lecture de `participant`, et lui
      // rendre les mêmes lignes ferait passer tout le monde pour un porteur de
      // demande — donc tout retenir, donc un vert par fail-closed. Aucune
      // fixture de ce fichier ne porte de demande.
      findMany: jest.fn<any>(async (args: any) =>
        'messageRequestAt' in (args?.where ?? {})
          ? []
          // La ligne porte son `user` (#23587) : c'est la projection que la
          // lecture des MENTIONNABLES consomme, et sans elle le chargeur jetait
          // — défaut que son `catch` déguisait en « aucun membre mentionnable ».
          // Depuis #23587 une lecture illisible n'établit plus rien, donc un
          // double partiel ne rend plus un vert.
          : rows.map((r) => ({
              id: r.id,
              userId: r.userId,
              historyFloorAt: null,
              displayName: null,
              user: { id: r.userId, username: `u-${String(r.userId).slice(-4)}`, displayName: null },
            })),
      ),
      findUnique: jest.fn<any>().mockResolvedValue({ userId: SENDER, isActive: true, bannedAt: null, conversationId: CONV }),
      findFirst: jest.fn<any>().mockResolvedValue({ id: SENDER_PART, userId: SENDER }),
    },
    conversation: {
      findUnique: jest.fn<any>(async (args: any) => {
        const select = args?.select?.participants?.select;
        if (select) participantSelects.push(select);
        return { participants: rows };
      }),
    },
    conversationShareLink: {
      findMany: jest.fn<any>(async () =>
        links.map((link) => ({ ...link, isActive: true, guestRevocationPendingAt: null })),
      ),
    },
    userBlock: { findMany: jest.fn<any>().mockResolvedValue([]) },
  };

  await reconcileEditedMentions({
    quote: NO_SEALED_QUOTE,
    prisma: prisma as never,
    mentionService: {
      extractMentions: () => [LIE, MEMBRE],
      extractMentionsWithParticipants: () => ['lie', 'membre'],
      resolveUsernames: async () => new Map([['lie', { id: LIE, username: 'lie' }], ['membre', { id: MEMBRE, username: 'membre' }]]),
      validateMentionPermissions: async () => ({ validUserIds: [LIE, MEMBRE] }),
      createMentions: jest.fn<any>().mockResolvedValue(undefined),
    } as never,
    notificationService: { createMentionNotificationsBatch: batch } as never,
    message: { id: MSG, conversationId: CONV, senderId: SENDER_PART, expiresAt: null } as never,
    content: 'coucou @lie @membre',
    editorUserId: SENDER,
    onError: () => undefined,
  } as never);

  return { batch, participantSelects, prisma };
};

describe("la notification d'une mention ajoutée par édition interroge la porte des liens", () => {
  it('ne notifie pas un inscrit entré par un lien ÉCHU, et notifie l’autre nommé', async () => {
    const { batch } = await harness([{ id: 'l-expired', expiresAt: EXPIRED }]);

    expect(batch).toHaveBeenCalled();
    expect(batch.mock.calls[0][0] as string[]).toEqual([MEMBRE]);
  });

  /**
   * L'autre moitié de la DÉCISION #20896 (2) : seule l'ÉCHÉANCE retire un
   * INSCRIT entré par lien. Sans ce témoin, « la porte est interrogée » ne se
   * distingue pas de « la porte est trop stricte », et un lot qui retournerait
   * la décision passerait inaperçu sur ce canal.
   */
  it('notifie encore un inscrit dont le lien est VIVANT', async () => {
    const { batch } = await harness([{ id: 'l-expired', expiresAt: null }]);

    expect((batch.mock.calls[0][0] as string[]).sort()).toEqual([LIE, MEMBRE].sort());
  });

  /**
   * Le témoin de PROJECTION, et il assert sur la REQUÊTE : un double Prisma
   * rend ce qu'on lui dit quel que soit son `select`, donc le rendu ne peut pas
   * prouver qu'une colonne a été demandée. Retirer `shareLinkId` de
   * `MENTION_RECIPIENT_SELECT` laisserait la loi muette en production — un
   * `undefined` ne déclenche aucun repli — et tous les témoins de rendu verts.
   */
  it('demande à la base les colonnes dont la loi a besoin', async () => {
    const { participantSelects } = await harness([{ id: 'l-expired', expiresAt: EXPIRED }]);

    expect(participantSelects.length).toBeGreaterThan(0);
    expect(participantSelects[0]).toMatchObject({
      id: true,
      userId: true,
      messageRequestAt: true,
      shareLinkId: true,
      joinedAt: true,
      anonymousSession: { select: { shareLinkId: true } },
    });
  });
});
