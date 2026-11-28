/**
 * #20825 — un compteur de non-lus qu'on n'a PAS pu calculer se TAIT.
 *
 * Les quatre émetteurs de pastille lisaient leur compteur à travers un
 * collaborateur qui ne rejette JAMAIS : `computeUnreadCounts` et ses deux
 * orchestrateurs fail-open vers une carte de ZÉROS aux mêmes clés, et
 * `readUnreadCount` vers `0`. Un accroc Mongo poussait donc
 * `{ unreadCount: 0, bridge: null }` — « j'ai calculé : tu n'as rien de non lu,
 * et tu n'as aucun pont » — ce qui efface la pastille d'app iOS et la surcharge
 * optimiste du web, sans aucun signal pour la remettre (la liste tourne en
 * `staleTime: Infinity`).
 *
 * ─── Pourquoi ces témoins doublent le VRAI collaborateur ─────────────────────
 *
 * Le seul témoin best-effort qui existait posait
 * `getUnreadCountsForParticipants: mockRejectedValue(boom)` — **une forme que le
 * vrai collaborateur ne peut pas produire.** Sous un rejet, le `try` englobant
 * de l'éventail abandonne et rien ne part : c'est SÛR, et c'est le cas que
 * personne n'avait besoin de garder. La forme RÉELLE — une carte RÉSOLUE de
 * zéros, aucun rejet — n'était exercée nulle part.
 *
 * Ces témoins injectent donc la panne là où elle se produit vraiment : dans la
 * requête Prisma que `computeUnreadCounts` enveloppe de son `try`. Le service
 * est le VRAI `MessageReadStatusService`, et c'est ce qui les rend capables de
 * tomber si le fail-open redevient autoritatif.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

import { emitUnreadCountsToRecipients } from '../../../socketio/emitUnreadCountsToRecipients';
import { broadcastReadStatus } from '../../../socketio/broadcastReadStatus';
import { MessageReadStatusService } from '../../../services/MessageReadStatusService';

const CONV_ID = '507f1f77bcf86cd799439022';
const PEER_PART_ID = '507f1f77bcf86cd799439032';
const PEER_USER_ID = '507f1f77bcf86cd799439042';
const SENDER_PART_ID = '507f1f77bcf86cd799439031';
const SENDER_USER_ID = '507f1f77bcf86cd799439041';

const BOOM = new Error('mongo: no primary available');

function makeIO() {
  const emit = jest.fn<any>();
  const to = jest.fn<any>(() => ({ emit }));
  return { io: { to }, to, emit };
}

/**
 * Un Prisma dont TOUTES les lectures réussissent SAUF la fenêtre de messages —
 * la requête que `computeUnreadCounts` et `readUnreadCount` enveloppent de leur
 * `try`. C'est la forme exacte d'un accroc Mongo : élection de primaire,
 * épuisement du pool, disjoncteur. Aucune promesse ne remonte au-dessus du
 * compteur.
 */
function makePrismaWithBrokenMessageWindow(participants: ReadonlyArray<{ id: string; userId: string | null; joinedAt: Date | null; conversationId?: string }>) {
  return {
    participant: {
      findMany: jest.fn<any>().mockResolvedValue(
        participants.map((p) => ({ ...p, conversationId: p.conversationId ?? CONV_ID }))
      ),
      findFirst: jest.fn<any>().mockResolvedValue(
        participants[0] ? { ...participants[0], conversationId: CONV_ID } : null
      ),
    },
    conversationReadCursor: {
      findMany: jest.fn<any>().mockResolvedValue([]),
      findUnique: jest.fn<any>().mockResolvedValue(null),
    },
    userConversationPreferences: {
      findMany: jest.fn<any>().mockResolvedValue([]),
      findFirst: jest.fn<any>().mockResolvedValue(null),
    },
    userMessageDeletion: { findMany: jest.fn<any>().mockResolvedValue([]) },
    message: {
      findMany: jest.fn<any>().mockRejectedValue(BOOM),
      count: jest.fn<any>().mockRejectedValue(BOOM),
    },
    conversation: {
      findMany: jest.fn<any>().mockResolvedValue([{ id: CONV_ID, lastMessageAt: new Date() }]),
      findUnique: jest.fn<any>().mockResolvedValue({ id: CONV_ID }),
    },
  };
}

describe("#20825 — l'éventail d'envoi ne pousse pas un compteur qu'il n'a pas calculé", () => {
  it('se TAIT pour le destinataire dont le compteur est indisponible, au lieu de pousser zéro', async () => {
    const { io, emit } = makeIO();
    const prisma = makePrismaWithBrokenMessageWindow([
      { id: SENDER_PART_ID, userId: SENDER_USER_ID, joinedAt: null },
      { id: PEER_PART_ID, userId: PEER_USER_ID, joinedAt: null },
    ]);

    await emitUnreadCountsToRecipients({
      io: io as any,
      prisma: prisma as any,
      readStatusService: new MessageReadStatusService(prisma as any),
      conversationId: CONV_ID,
      senderId: SENDER_PART_ID,
    });

    // Rien ne part : ni le compteur (qu'on n'a pas), ni le `bridge: null` qui
    // ordonnerait au client d'effacer le pont qu'il tient.
    expect(emit).not.toHaveBeenCalled();
  });

  it("n'ordonne jamais l'effacement du pont sur une panne de compteur", async () => {
    const { io, emit } = makeIO();
    const prisma = makePrismaWithBrokenMessageWindow([
      { id: SENDER_PART_ID, userId: SENDER_USER_ID, joinedAt: null },
      { id: PEER_PART_ID, userId: PEER_USER_ID, joinedAt: null },
    ]);

    await emitUnreadCountsToRecipients({
      io: io as any,
      prisma: prisma as any,
      readStatusService: new MessageReadStatusService(prisma as any),
      conversationId: CONV_ID,
      senderId: SENDER_PART_ID,
      bridgeService: { buildBridgeDataForViewers: jest.fn<any>().mockResolvedValue(new Map()) },
    });

    const payloads = emit.mock.calls.map((call) => call[1] as Record<string, unknown>);
    // `bridge: null` est l'ORDRE d'effacement (cycle 63). Sur une ignorance, ni
    // la clé ni l'émission n'ont lieu d'être.
    expect(payloads.some((p) => 'bridge' in p && p.bridge === null)).toBe(false);
  });

  it('sert normalement le destinataire dont le compteur EST calculé', async () => {
    const { io, emit } = makeIO();
    const prisma = makePrismaWithBrokenMessageWindow([
      { id: SENDER_PART_ID, userId: SENDER_USER_ID, joinedAt: null },
      { id: PEER_PART_ID, userId: PEER_USER_ID, joinedAt: null },
    ]);
    prisma.message.findMany = jest.fn<any>().mockResolvedValue([
      { id: '507f1f77bcf86cd7994390a1', createdAt: new Date(), senderId: SENDER_PART_ID },
    ]);

    await emitUnreadCountsToRecipients({
      io: io as any,
      prisma: prisma as any,
      readStatusService: new MessageReadStatusService(prisma as any),
      conversationId: CONV_ID,
      senderId: SENDER_PART_ID,
    });

    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit.mock.calls[0][1]).toMatchObject({ conversationId: CONV_ID, unreadCount: 1 });
  });
});

describe("#20825 — l'accusé de lecture ne déclare pas « tu as tout lu » sur une panne", () => {
  const ACTOR_PART_ID = PEER_PART_ID;
  const UNREAD_UPDATED = 'conversation:unread-updated';

  /**
   * Le compteur passe par le VRAI service ; seul le résumé de dernier message
   * est doublé, parce qu'il n'est pas le sujet. C'est la même précaution que
   * l'en-tête : la panne est injectée dans la requête Prisma, jamais dans la
   * promesse que l'émetteur reçoit.
   */
  function makeDeps(prisma: ReturnType<typeof makePrismaWithBrokenMessageWindow>) {
    const real = new MessageReadStatusService(prisma as any);
    const io = makeIO();
    return {
      io,
      deps: {
        io: io.io,
        prisma,
        readStatusService: {
          getLatestMessageSummary: jest.fn<any>().mockResolvedValue({ lastMessageId: 'm1' }),
          getUnreadCount: (participantId: string, conversationId: string) =>
            real.getUnreadCount(participantId, conversationId),
        },
        privacyPreferencesService: {
          shouldShowReadReceipts: jest.fn<any>().mockResolvedValue(false),
        },
        bridgeService: { buildBridgeData: jest.fn<any>().mockResolvedValue(new Map()) },
      },
    };
  }

  const readArgs = {
    conversationId: CONV_ID,
    participantId: PEER_PART_ID,
    userId: PEER_USER_ID,
    isAnonymous: false,
    type: 'read' as const,
  };

  it("ne pousse aucun `conversation:unread-updated` quand le compteur de l'acteur est indisponible", async () => {
    const prisma = makePrismaWithBrokenMessageWindow([
      { id: ACTOR_PART_ID, userId: PEER_USER_ID, joinedAt: null },
    ]);
    const { io, deps } = makeDeps(prisma);

    await broadcastReadStatus(deps as never, readArgs);

    const unreadEmissions = io.emit.mock.calls.filter((call) => call[0] === UNREAD_UPDATED);
    // « tu as tout lu, lâche ton pont » est exactement ce que l'ancien zéro de
    // repli disait, sur le chemin dont le doc-comment affirme que l'inverse est
    // tout l'objet (la lecture PARTIELLE).
    expect(unreadEmissions).toHaveLength(0);
  });

  it('pousse normalement le compteur quand la lecture le rend', async () => {
    const prisma = makePrismaWithBrokenMessageWindow([
      { id: ACTOR_PART_ID, userId: PEER_USER_ID, joinedAt: null },
    ]);
    prisma.message.count = jest.fn<any>().mockResolvedValue(3);
    prisma.message.findMany = jest.fn<any>().mockResolvedValue([]);
    const { io, deps } = makeDeps(prisma);

    await broadcastReadStatus(deps as never, readArgs);

    const unreadEmissions = io.emit.mock.calls.filter((call) => call[0] === UNREAD_UPDATED);
    expect(unreadEmissions).toHaveLength(1);
    expect(unreadEmissions[0][1]).toMatchObject({ conversationId: CONV_ID, unreadCount: 3 });
  });
});
