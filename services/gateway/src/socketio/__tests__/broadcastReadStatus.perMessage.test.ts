/**
 * G-5 (#7347) — `read-status:updated` NOMME le message qu'il décrit.
 *
 * Avant ce lot, `broadcastReadStatus` calculait UN SEUL résumé —
 * `getLatestMessageSummary`, le DERNIER message non supprimé de la
 * conversation — quel que soit le lot RÉELLEMENT figé par l'accusé. Une rafale
 * de lecture sur trois messages de trois auteurs distincts (M1, M2, M3)
 * n'émettait qu'UN événement décrivant M3 ; les coches et compteurs de M1 et M2
 * ne bougeaient jamais tant que M3 ne devenait pas, à son tour, le dernier
 * message d'un autre accusé.
 *
 * Ce fichier fige la forme retenue (doc-comment `ReadStatusSummary`,
 * `packages/shared/types/socketio-events/message.ts`) : quand l'appelant
 * connaît le lot EXACT (`args.messageIds`, le "arriéré figé"), UN résumé PAR
 * message — chacun nommant le sien via `summary.messageId` — dans l'ORDRE
 * fourni. Sans lot exact (repli legacy), le comportement d'AVANT ce lot est
 * intact : un seul événement agrégé sur le dernier message.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { broadcastReadStatus, PER_MESSAGE_FANOUT_MAX } from '../broadcastReadStatus';
import { makeChainableIO } from '../../__tests__/helpers/chainable-io';

const CONVERSATION_ID = '507f1f77bcf86cd799439012';
const ACTOR_USER_ID = '507f1f77bcf86cd799439077';
const ACTOR_PARTICIPANT_ID = '507f1f77bcf86cd799439066';
const PEER_PARTICIPANT_ID = '507f1f77bcf86cd799439044';
const PEER_USER_ID = '507f1f77bcf86cd799439055';
const READ_STATUS_UPDATED = 'read-status:updated';

const M1 = '507f1f77bcf86cd799439101';
const M2 = '507f1f77bcf86cd799439102';
const M3 = '507f1f77bcf86cd799439103';

const READ_BY_ALL_AT = new Date('2026-09-22T08:00:00.000Z');

function makeHarness(overrides: {
  perMessage?: Map<string, { totalMembers: number; receivedCount: number; readCount: number; readByAllAt: Date | null }>;
  cursorRow?: { lastReadAt: Date | null; lastReadMessageCreatedAt: Date | null } | null;
} = {}) {
  const io = makeChainableIO();

  const findUnique = jest.fn<any>().mockResolvedValue(
    overrides.cursorRow === undefined
      ? { lastReadAt: READ_BY_ALL_AT, lastReadMessageCreatedAt: READ_BY_ALL_AT }
      : overrides.cursorRow
  );
  const findMany = jest.fn<any>().mockResolvedValue([
    { id: ACTOR_PARTICIPANT_ID, userId: ACTOR_USER_ID },
    { id: PEER_PARTICIPANT_ID, userId: PEER_USER_ID },
  ]);

  const getConversationReadStatuses = jest.fn<any>().mockResolvedValue(
    overrides.perMessage ??
      new Map([
        [M1, { totalMembers: 2, receivedCount: 2, readCount: 2, readByAllAt: READ_BY_ALL_AT }],
        [M2, { totalMembers: 2, receivedCount: 2, readCount: 1, readByAllAt: null }],
        [M3, { totalMembers: 2, receivedCount: 1, readCount: 0, readByAllAt: null }],
      ])
  );

  const deps = {
    io,
    prisma: {
      conversationReadCursor: { findUnique },
      participant: { findMany },
    } as any,
    readStatusService: {
      getLatestMessageSummary: jest.fn<any>().mockResolvedValue({
        totalMembers: 2,
        deliveredCount: 2,
        readCount: 2,
      }),
      measureUnreadCount: jest.fn<any>().mockResolvedValue({ count: 0, complete: true }),
      getConversationReadStatuses,
    },
    privacyPreferencesService: {
      shouldShowReadReceipts: jest.fn<any>().mockResolvedValue(true),
      readersWithholdingTrace: async () => new Set<string>(),
    },
  };

  return { io, deps, getConversationReadStatuses, findMany };
}

const readArgs = (over: Partial<Record<string, unknown>> = {}) => ({
  conversationId: CONVERSATION_ID,
  participantId: ACTOR_PARTICIPANT_ID,
  userId: ACTOR_USER_ID,
  isAnonymous: false,
  type: 'read' as const,
  ...over,
});

describe('broadcastReadStatus — un résumé PAR message figé (G-5, #7347)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('émet TROIS `read-status:updated` pour une rafale M1 M2 M3 lue, pas un agrégat sur le dernier', async () => {
    const { io, deps } = makeHarness();

    await broadcastReadStatus(deps as any, readArgs({ messageIds: [M1, M2, M3] }));

    const fanOut = io._sendsFor(READ_STATUS_UPDATED).filter((s: any) => s.rooms.length > 1);
    expect(fanOut).toHaveLength(3);
  });

  it('chaque résumé nomme SON message et porte ses propres compteurs + readByAllAt', async () => {
    const { io, deps } = makeHarness();

    await broadcastReadStatus(deps as any, readArgs({ messageIds: [M1, M2, M3] }));

    const fanOut = io._sendsFor(READ_STATUS_UPDATED).filter((s: any) => s.rooms.length > 1);
    const summaries = fanOut.map((s: any) => s.payload.summary);

    expect(summaries).toEqual([
      { messageId: M1, totalMembers: 2, deliveredCount: 2, readCount: 2, readByAllAt: READ_BY_ALL_AT },
      { messageId: M2, totalMembers: 2, deliveredCount: 2, readCount: 1, readByAllAt: null },
      { messageId: M3, totalMembers: 2, deliveredCount: 1, readCount: 0, readByAllAt: null },
    ]);
  });

  it('interroge `getConversationReadStatuses` avec le lot EXACT, dans la conversation appelante', async () => {
    const { deps, getConversationReadStatuses } = makeHarness();

    await broadcastReadStatus(deps as any, readArgs({ messageIds: [M1, M2, M3] }));

    expect(getConversationReadStatuses).toHaveBeenCalledWith(CONVERSATION_ID, [M1, M2, M3], null);
  });

  it("livre aussi TROIS copies à la room personnelle de l'acteur, chacune avec son arriéré", async () => {
    const { io, deps } = makeHarness();

    await broadcastReadStatus(deps as any, readArgs({ messageIds: [M1, M2, M3] }));

    const personal = io
      ._sendsFor(READ_STATUS_UPDATED)
      .filter((s: any) => s.rooms.length === 1 && s.rooms[0] === `user:${ACTOR_USER_ID}`);
    expect(personal).toHaveLength(3);
    for (const send of personal) {
      expect(send.payload).toMatchObject({ lastReadAt: READ_BY_ALL_AT, unreadCount: 0 });
    }
    expect(personal.map((s: any) => s.payload.summary.messageId)).toEqual([M1, M2, M3]);
  });

  it("n'émet AUCUN résumé pour un message que le moteur ne rend pas — jamais des compteurs à zéro inventés", async () => {
    const { io, deps } = makeHarness({
      perMessage: new Map([
        [M1, { totalMembers: 2, receivedCount: 2, readCount: 2, readByAllAt: READ_BY_ALL_AT }],
        [M3, { totalMembers: 2, receivedCount: 1, readCount: 0, readByAllAt: null }],
      ]),
    });

    await broadcastReadStatus(deps as any, readArgs({ messageIds: [M1, M2, M3] }));

    const fanOut = io._sendsFor(READ_STATUS_UPDATED).filter((s: any) => s.rooms.length > 1);
    expect(fanOut.map((s: any) => s.payload.summary.messageId)).toEqual([M1, M3]);
  });

  it("retombe sur l'agrégat LEGACY (un seul événement) quand aucun lot exact n'est fourni", async () => {
    const { io, deps } = makeHarness();

    await broadcastReadStatus(deps as any, readArgs());

    const fanOut = io._sendsFor(READ_STATUS_UPDATED).filter((s: any) => s.rooms.length > 1);
    expect(fanOut).toHaveLength(1);
    expect(fanOut[0].payload.summary).toEqual({ totalMembers: 2, deliveredCount: 2, readCount: 2 });
  });

  it("retombe sur l'agrégat quand `messageIds` est fourni mais VIDE", async () => {
    const { io, deps } = makeHarness();

    await broadcastReadStatus(deps as any, readArgs({ messageIds: [] }));

    const fanOut = io._sendsFor(READ_STATUS_UPDATED).filter((s: any) => s.rooms.length > 1);
    expect(fanOut).toHaveLength(1);
    expect(fanOut[0].payload.summary).toEqual({ totalMembers: 2, deliveredCount: 2, readCount: 2 });
  });

  /**
   * #16961 — ce témoin assertait l'INVERSE jusqu'à ce lot (« ignore
   * `messageIds` sur un accusé de RÉCEPTION — la forme par message reste
   * réservée à `read` »), et il gelait un REPORT, pas une propriété : la
   * réservation à `read` était écrite dans le doc-comment du champ, donc
   * incapable de rougir, et elle coûtait au seul chemin qui produit ces
   * accusés — l'extension de notification iOS, qui poste un reçu `delivered`
   * par push, dont l'écriture bouclait déjà par message.
   *
   * La décision n'a pas DISPARU, elle a CHANGÉ D'ÉTAGE : c'est l'appelant —
   * seul à savoir ce que son écriture a figé — qui déclare le lot ou se taise,
   * et `receipts.ts` tait `received` parce que son écriture avance un curseur
   * sur tout le préfixe du fil. La garde de cette décision vit donc avec elle,
   * dans `__tests__/unit/routes/delivery-receipt-names-its-message.test.ts`
   * (« `received` garde son repli agrégé »). Ici on garde la propriété de
   * l'UNITÉ : elle honore le lot DÉCLARÉ, et le `type` ne le gouverne plus.
   */
  it('honore le lot déclaré quel que soit le `type` — la décision est à l’appelant (#16961)', async () => {
    const { io, deps, getConversationReadStatuses } = makeHarness();

    await broadcastReadStatus(deps as any, readArgs({ type: 'received', messageIds: [M1, M2, M3] }));

    expect(getConversationReadStatuses).toHaveBeenCalledWith(CONVERSATION_ID, [M1, M2, M3], null);
    const fanOut = io._sendsFor(READ_STATUS_UPDATED).filter((s: any) => s.rooms.length > 1);
    expect(fanOut).toHaveLength(3);
    expect(fanOut.map((s: any) => s.payload.summary.messageId)).toEqual([M1, M2, M3]);
  });

  /**
   * #16961 — la résolution par message a TROIS issues et une seule a le droit
   * de faire taire la diffusion. `getConversationReadStatuses` journalise et
   * RELÈVE sur une panne de lecture : la levée remontait jusqu'au `try`
   * best-effort de l'appelant, qui la journalise et passe, si bien qu'AUCUN
   * `read-status:updated` ne partait. L'expéditeur n'apprenait rien du tout,
   * là où l'agrégat lui aurait au moins servi l'état du fil. Sur un verdict de
   * LIVRAISON, l'absence de preuve échoue OUVERT (cycle 127).
   *
   * Le défaut PRÉEXISTE à #16961, sur `read`, depuis G-5 — il n'y avait
   * simplement aucun témoin pour le voir.
   */
  it('une lecture par message qui LÈVE retombe sur l’agrégat, elle ne se tait pas', async () => {
    const { io, deps } = makeHarness();
    deps.readStatusService.getConversationReadStatuses = jest
      .fn<any>()
      .mockRejectedValue(new Error('mongo down'));

    await broadcastReadStatus(deps as any, readArgs({ messageIds: [M1, M2, M3] }));

    const fanOut = io._sendsFor(READ_STATUS_UPDATED).filter((s: any) => s.rooms.length > 1);
    expect(fanOut).toHaveLength(1);
    expect(fanOut[0].payload.summary).toEqual({ totalMembers: 2, deliveredCount: 2, readCount: 2 });
  });

  it('une carte VIDE ne prouve rien non plus — même repli', async () => {
    const { io, deps } = makeHarness({ perMessage: new Map() });

    await broadcastReadStatus(deps as any, readArgs({ messageIds: [M1, M2, M3] }));

    const fanOut = io._sendsFor(READ_STATUS_UPDATED).filter((s: any) => s.rooms.length > 1);
    expect(fanOut).toHaveLength(1);
  });

  /**
   * La moitié qu'il ne faut PAS confondre avec les deux ci-dessus : une carte
   * INCOMPLÈTE a prouvé quelque chose, et la règle d'origine tient — un message
   * que le moteur ne rend pas n'a pas de résumé, et lui inventer des compteurs
   * à zéro ferait régresser ses coches.
   */
  it('une carte INCOMPLÈTE sert les messages rendus, et eux seuls', async () => {
    const { io, deps } = makeHarness({
      perMessage: new Map([[M2, { totalMembers: 2, receivedCount: 2, readCount: 1, readByAllAt: null }]]),
    });

    await broadcastReadStatus(deps as any, readArgs({ messageIds: [M1, M2, M3] }));

    const fanOut = io._sendsFor(READ_STATUS_UPDATED).filter((s: any) => s.rooms.length > 1);
    expect(fanOut.map((s: any) => s.payload.summary.messageId)).toEqual([M2]);
  });

  /**
   * Et la moitié qui SURVIT sans condition : un accusé qui ne déclare aucun lot
   * — la fenêtre, ou `received` — retombe sur l'agrégat. C'est le repli legacy,
   * intact, et c'est lui qui rend le silence de l'appelant exploitable.
   */
  /**
   * #20978 — l'audience peut venir de l'APPELANT, et c'est alors elle qui sert.
   *
   * Le drain de reconnexion lit l'audience de TOUTES les conversations qu'il
   * remet en UNE requête, parce que son travail est par LOT. Lui faire relire
   * une audience par conversation échangerait 1 requête contre K sur le chemin
   * que chaque retour au premier plan emprunte, pour une liste identique — les
   * deux lectures épellent `PARTICIPATION_VIVANTE`.
   *
   * Le témoin assert les DEUX moitiés, et aucune ne subsume l'autre : la base
   * n'est pas relue, ET c'est bien la liste fournie qui NOMME les rooms. Sans la
   * seconde, un passage ignoré en silence laisserait l'éventail vide sans faire
   * tomber quoi que ce soit.
   */
  it('sert l’audience que l’appelant FOURNIT, sans relire la base (#20978)', async () => {
    const { io, deps, findMany } = makeHarness();
    const OTHER_PARTICIPANT_ID = '507f1f77bcf86cd799439033';

    await broadcastReadStatus(
      deps as any,
      readArgs({
        type: 'received',
        messageIds: [M1],
        participants: [{ id: OTHER_PARTICIPANT_ID, userId: null }],
      })
    );

    expect(findMany).not.toHaveBeenCalled();
    const fanOut = io._sendsFor(READ_STATUS_UPDATED);
    expect(fanOut).toHaveLength(1);
    expect(fanOut[0].rooms).toEqual([
      `conversation:${CONVERSATION_ID}`,
      `user:${OTHER_PARTICIPANT_ID}`,
    ]);
  });

  /**
   * #20978, audit adversarial — **un lot non borné est une amplification
   * d'émission**, et l'unité ne doit pas en dépendre de la discipline de son
   * appelant.
   *
   * Les trois producteurs REST sont plafonnés à la SOURCE
   * (`RECEIPTS_MAX_WRITE_MESSAGE_IDS` = 200, `RECEIPTS_MAX_READ_MESSAGE_IDS`
   * = 100, refusés en 400 par `vetReportedMessages` ET par `maxItems` du
   * schéma). Le drain de reconnexion, lui, est borné par la FILE
   * (`DELIVERY_QUEUE_MAX_PER_USER` = 500) et par rien d'autre : une absence de
   * 48 h pouvait faire partir **500** `read-status:updated`, chacun chaîné sur
   * la room de conversation plus celle de CHAQUE participant — sur le chemin
   * qu'une tempête de reconnexion emprunte en cohorte.
   *
   * Au-delà du plafond, le lot n'est pas TRONQUÉ (ce qui priverait
   * silencieusement les messages évincés de tout accusé) : il n'est plus
   * DÉCLARÉ, donc la diffusion retombe sur l'agrégat — exactement le
   * comportement d'avant #20978, et le seul que le volume rende sensé. Le
   * client, lui, a déjà reçu `message:pending-delivered` avec ses
   * `conversationIds` et refetche.
   *
   * > **Une défense qui vit chez l'appelant protège cet appelant-là.** Le
   * > plafond est ici parce que c'est l'unité qui ÉMET, et parce que le prochain
   * > appelant à déclarer un lot n'aura pas lu ce fichier.
   */
  it('au-delà du plafond, le lot cesse d’être DÉCLARÉ et la diffusion retombe sur l’agrégat (#20978)', async () => {
    const { io, deps, getConversationReadStatuses } = makeHarness();
    const trop = Array.from({ length: PER_MESSAGE_FANOUT_MAX + 1 }, (_, i) =>
      `507f1f77bcf86cd7994${String(40000 + i).slice(0, 5)}`
    );

    await broadcastReadStatus(deps as any, readArgs({ type: 'received', messageIds: trop }));

    expect(getConversationReadStatuses).not.toHaveBeenCalled();
    expect(io._sendsFor(READ_STATUS_UPDATED)).toHaveLength(1);
  });

  it('le plafond ne mord PAS sur un lot à sa taille exacte', async () => {
    const { io, deps } = makeHarness({
      perMessage: new Map(
        Array.from({ length: PER_MESSAGE_FANOUT_MAX }, (_, i) => [
          `507f1f77bcf86cd7994${String(40000 + i).slice(0, 5)}`,
          { totalMembers: 2, receivedCount: 1, readCount: 0, readByAllAt: null },
        ])
      ),
    });
    const pile = Array.from({ length: PER_MESSAGE_FANOUT_MAX }, (_, i) =>
      `507f1f77bcf86cd7994${String(40000 + i).slice(0, 5)}`
    );

    await broadcastReadStatus(deps as any, readArgs({ type: 'received', messageIds: pile }));

    expect(io._sendsFor(READ_STATUS_UPDATED)).toHaveLength(PER_MESSAGE_FANOUT_MAX);
  });

  /**
   * #20978, audit adversarial — **une émission qui LÈVE ne doit pas emporter
   * les suivantes.**
   *
   * Avant ce plafond-ci, la boucle d'émission n'avait aucune garde : un
   * `io.emit` qui lève sur le premier résumé privait d'accusé les N−1 suivants
   * de la MÊME conversation, avec N jusqu'au plafond. Le défaut n'existait pas
   * avant #20978 (il n'y avait qu'un résumé à perdre) : c'est le correctif qui
   * a créé le rayon d'explosion, et c'est à lui de le borner.
   *
   * Et c'est exactement la doctrine que le drain écrit chez lui — « so one
   * corrupt entry can never poison a whole drain/peek » — que son propre témoin
   * `n'accuse pas la remise d'un message dont l'émission a LEVÉ` exerce une
   * couche plus haut, et que l'unité ne tenait pas.
   */
  it('une émission qui LÈVE ne prive pas les résumés suivants du leur (#20978)', async () => {
    const { io, deps } = makeHarness();
    io._emit.mockImplementationOnce(() => {
      throw new Error('adapter down');
    });

    await broadcastReadStatus(deps as any, readArgs({ type: 'received', messageIds: [M1, M2, M3] }));

    expect(io._emit.mock.calls).toHaveLength(3);
    expect(io._emit.mock.calls.slice(1).map(([, p]: any[]) => p.summary.messageId)).toEqual([M2, M3]);
  });

  /**
   * #20978, audit adversarial — **une audience VIDE est un silence, pas une
   * audience.** `args.participants ?? …` faisait d'un `[]` une liste servie :
   * la lecture de secours était supprimée et l'éventail se réduisait à la seule
   * room de conversation. Inatteignable depuis le drain (une entrée
   * `ownParticipant` implique au moins une ligne), et un piège de contrat pour
   * le prochain appelant — la forme exacte que ce dépôt nomme « un champ
   * facultatif qui dégrade ».
   */
  it('une audience FOURNIE mais vide ne supprime pas la lecture de secours (#20978)', async () => {
    const { deps, findMany } = makeHarness();

    await broadcastReadStatus(deps as any, readArgs({ type: 'received', messageIds: [M1], participants: [] }));

    expect(findMany).toHaveBeenCalled();
  });

  it('un accusé de RÉCEPTION qui ne déclare AUCUN lot retombe sur l’agrégat', async () => {
    const { io, deps, getConversationReadStatuses } = makeHarness();

    await broadcastReadStatus(deps as any, readArgs({ type: 'received' }));

    expect(getConversationReadStatuses).not.toHaveBeenCalled();
    const fanOut = io._sendsFor(READ_STATUS_UPDATED).filter((s: any) => s.rooms.length > 1);
    expect(fanOut).toHaveLength(1);
  });
});
