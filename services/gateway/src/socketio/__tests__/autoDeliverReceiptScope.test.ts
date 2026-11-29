/**
 * La remise automatique accuse LE message qu'elle vient de livrer (#21006).
 *
 * ## Le défaut
 *
 * `autoDeliverToOnlineRecipients` composait son accusé à la main, et son résumé
 * venait de `getLatestMessageSummary(conversationId)` — qui ne reçoit PAS
 * `message.id` et lit le DERNIER message non supprimé du fil
 * (`orderBy: { createdAt: 'desc' }`, `MessageReadStatusService`).
 *
 * Deux messages A puis B envoyés dans la même fenêtre d'une conversation
 * active : l'éventail de **A** gèle la remise de A, puis lit un résumé qui
 * nomme **B**. Les clients appliquent le résumé PAR message — le web résout
 * `findCachedThreadMessage(…, summary.messageId)` et ne patche que cette ligne
 * — donc **la coche de A n'avance jamais** par cet accusé.
 *
 * C'est le symptôme que #20978 a fermé pour le drain de reconnexion, par une
 * cause DIFFÉRENTE : là un agrégat *pour un lot*, ici un agrégat *pour un autre
 * message*.
 *
 * ## Pourquoi #21006 avait exonéré ce site
 *
 * L'issue affirmait : « son agrégat EST le message qui vient d'arriver, donc il
 * décrit exactement ce que son écriture a figé ». Les deux moitiés sont
 * fausses, et pas du même défaut — le résumé nomme un AUTRE message (ci-dessus),
 * et l'écriture est la forme FENÊTRE
 * (`markMessagesAsReceived(id, conversation, message.id)` sans `options`), qui
 * avance un curseur sur tout le préfixe.
 *
 * > **Une issue qui exonère un site le fait sur une lecture, et une lecture est
 * > une affirmation.** Celle-ci était vraisemblable, vraie dans le cas nominal
 * > (un seul message en vol), et fausse dès qu'il y en a deux. Elle se vérifie
 * > en ouvrant le producteur du résumé, qui ne reçoit même pas l'id du message.
 *
 * ## Ce que le lot DÉCLARE, et pourquoi ce n'est pas la ligne de la table
 *
 * La table de `ReadStatusBroadcastArgs.messageIds` donne à `received` **sans**
 * périmètre d'écriture le repli agrégé, au motif que « servir les seuls ids
 * rapportés décrirait MOINS que ce que l'appel a figé ». Vrai — et insuffisant
 * ici, parce que l'agrégat ne décrit pas *moins*, il décrit **autre chose** :
 *
 * | ce qu'on déclare | ce que ça décrit | pour le lecteur |
 * |---|---|---|
 * | rien (agrégat) — AVANT | le DERNIER message du fil | la coche du message livré n'avance pas sous concurrence |
 * | `messageIds: [message.id]` — APRÈS | moins que l'écriture : UN message d'un préfixe | la coche du message livré avance, et les plus anciens du préfixe ont déjà reçu la leur par leur propre éventail |
 * | le préfixe entier | exactement l'écriture | N accusés par message envoyé — inacceptable sur ce chemin |
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';

jest.mock('../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({
      info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(),
    })),
    warn: jest.fn(),
  },
  performanceLogger: {
    withTiming: jest.fn().mockImplementation((_n: unknown, fn: () => unknown) => fn()),
  },
}));

import {
  autoDeliverToOnlineRecipients,
  type AutoDeliveryReceiptDeps,
} from '../autoDeliveryReceipt';

const CONV = 'conv-0011223344556677889900';
const SENDER_PART = 'sender-part-00112233445566';
const RECIP_PART = 'recip-part-001122334455667';
const RECIP_USER = 'recip-user-00112233445566';
const DELIVERED = 'msg-delivered-0011223344';
const NEWER = 'msg-newer-001122334455667';

type Emission = {
  readonly rooms: readonly string[];
  readonly excluded: readonly string[];
  readonly event: string;
  readonly payload: any;
};

/**
 * Les SEULS collaborateurs que ce chemin touche, construits à la main — et le
 * vrai `broadcastReadStatus` tourne : c'est lui dont on mesure le résumé, donc
 * le doubler reviendrait à tester le double.
 */
function makeDeps(): {
  deps: AutoDeliveryReceiptDeps;
  emissions: Emission[];
  perMessageCalls: unknown[][];
  aggregateCalls: number;
} {
  const emissions: Emission[] = [];
  const perMessageCalls: unknown[][] = [];
  let aggregateCalls = 0;

  // L'éventail CHAÎNE ses rooms (`io.to(a).to(b).except(c).emit(…)`), donc le
  // double doit être chaînable : un `to()` qui rend un objet à `emit` seul
  // n'exerce pas l'unité, il la fait lever.
  const makeTarget = (rooms: readonly string[], excluded: readonly string[]): any => ({
    to: (room: string) => makeTarget([...rooms, room], excluded),
    except: (room: string) => makeTarget(rooms, [...excluded, room]),
    emit: (event: string, payload: unknown) => {
      emissions.push({ rooms, excluded, event, payload });
      return true;
    },
  });

  const io = {
    to: (room: string) => makeTarget([room], []),
    sockets: { adapter: { rooms: new Map() }, sockets: new Map() },
  };

  const prisma = {
    participant: {
      findMany: jest.fn<any>().mockResolvedValue([
        { id: SENDER_PART, userId: null },
        { id: RECIP_PART, userId: RECIP_USER },
      ]),
    },
    conversationReadCursor: { findUnique: jest.fn<any>().mockResolvedValue(null) },
  };

  const readStatusService = {
    markMessagesAsReceived: jest.fn<any>().mockResolvedValue(1),
    // Le DERNIER message du fil — pas celui qu'on vient de livrer. C'est le
    // producteur du défaut, et le double reproduit fidèlement son contrat.
    getLatestMessageSummary: jest.fn<any>().mockImplementation(async () => {
      aggregateCalls += 1;
      return {
        messageId: NEWER,
        totalMembers: 2,
        deliveredCount: 2,
        readCount: 0,
        readByAllAt: null,
      };
    }),
    getConversationReadStatuses: jest.fn<any>().mockImplementation(
      async (...args: unknown[]) => {
        perMessageCalls.push(args);
        const ids = (args[1] as string[]) ?? [];
        return new Map(
          ids.map((id) => [
            id,
            { totalMembers: 2, receivedCount: 1, readCount: 0, readByAllAt: null },
          ]),
        );
      },
    ),
  };

  const privacyPreferencesService = {
    getPreferencesForUsers: jest
      .fn<any>()
      .mockResolvedValue(new Map([[RECIP_USER, { showReadReceipts: true }]])),
    shouldShowReadReceipts: jest.fn<any>().mockResolvedValue(true),
  };

  const connectedUsers = new Map<string, any>([
    [RECIP_USER, { id: RECIP_USER, userId: RECIP_USER, socketId: 's1' }],
  ]);

  return {
    emissions,
    perMessageCalls,
    get aggregateCalls() {
      return aggregateCalls;
    },
    // Les CINQ collaborateurs que l'unité déclare, et rien de plus : c'est ce
    // que l'extraction achète. Avant #21006 il fallait un
    // `MessageHandlerDependencies` entier — treize champs dont huit que ce
    // chemin ne touche pas — et un double partiel de chacun.
    deps: {
      io,
      prisma,
      connectedUsers,
      readStatusService,
      privacyPreferencesService,
    } as unknown as AutoDeliveryReceiptDeps,
  } as any;
}

describe('remise automatique — l’accusé nomme le message LIVRÉ', () => {
  let harness: ReturnType<typeof makeDeps>;

  beforeEach(() => {
    harness = makeDeps();
  });

  const receipts = () =>
    harness.emissions.filter((e) => e.event === SERVER_EVENTS.READ_STATUS_UPDATED);

  /**
   * LE témoin du lot. Le fil porte un message PLUS RÉCENT que celui qu'on
   * livre — exactement ce que produit un deuxième envoi dans la même fenêtre.
   */
  it('nomme le message remis, pas le DERNIER du fil', async () => {
    await autoDeliverToOnlineRecipients(
      harness.deps,
      { id: DELIVERED, senderId: SENDER_PART },
      CONV,
    );

    const summaries = receipts().map((e) => e.payload?.summary?.messageId);
    expect(summaries.length).toBeGreaterThan(0);
    expect(new Set(summaries)).toEqual(new Set([DELIVERED]));
    expect(summaries).not.toContain(NEWER);
  });

  /** Le résumé se résout PAR message, sur l'id livré, et jamais par l'agrégat. */
  it('résout le résumé par message sur l’id livré', async () => {
    await autoDeliverToOnlineRecipients(
      harness.deps,
      { id: DELIVERED, senderId: SENDER_PART },
      CONV,
    );

    expect(harness.perMessageCalls).toHaveLength(1);
    expect(harness.perMessageCalls[0][0]).toBe(CONV);
    expect(harness.perMessageCalls[0][1]).toEqual([DELIVERED]);
    expect(harness.aggregateCalls).toBe(0);
  });

  /**
   * L'identité de l'accusé ne change pas en passant par l'unité partagée :
   * `participantId` est la ligne du premier destinataire qui partage ses
   * accusés, `userId` son compte — nul pour un participant sans ligne `User`.
   */
  it('garde les DEUX identités de l’acteur', async () => {
    await autoDeliverToOnlineRecipients(
      harness.deps,
      { id: DELIVERED, senderId: SENDER_PART },
      CONV,
    );

    const payload = receipts()[0]?.payload;
    expect(payload?.participantId).toBe(RECIP_PART);
    expect(payload?.userId).toBe(RECIP_USER);
    expect(payload?.type).toBe('received');
  });

  /**
   * La préférence tait la DIFFUSION, jamais l'ENREGISTREMENT — et le verrou est
   * désormais celui de l'unité partagée, un seul.
   */
  it('n’émet rien quand l’acteur ne partage pas ses accusés, et grave quand même', async () => {
    (harness.deps.privacyPreferencesService as any).shouldShowReadReceipts =
      jest.fn<any>().mockResolvedValue(false);

    await autoDeliverToOnlineRecipients(
      harness.deps,
      { id: DELIVERED, senderId: SENDER_PART },
      CONV,
    );

    expect(harness.deps.readStatusService.markMessagesAsReceived).toHaveBeenCalledWith(
      RECIP_PART,
      CONV,
      DELIVERED,
    );
    expect(receipts()).toEqual([]);
  });

  /**
   * L'audience que ce site a DÉJÀ lue sous `PARTICIPATION_VIVANTE` est passée à
   * l'unité : elle ne doit pas en relire une seconde. Une requête de plus sur
   * le chemin de CHAQUE envoi de message n'est pas un détail.
   */
  it('ne fait pas relire l’audience à l’unité partagée', async () => {
    await autoDeliverToOnlineRecipients(
      harness.deps,
      { id: DELIVERED, senderId: SENDER_PART },
      CONV,
    );

    expect(harness.deps.prisma.participant.findMany).toHaveBeenCalledTimes(1);
  });

  /**
   * Ce qui part À CÔTÉ de l'accusé (leçon 275, portée à une conversion) :
   * l'unité partagée émet aussi `conversation:unread-updated`, mais seulement
   * derrière `actorReadSync`, qui n'existe que pour un `read`. Sur un
   * `received`, RIEN d'autre ne doit partir.
   */
  it('n’emporte aucun autre événement avec lui', async () => {
    await autoDeliverToOnlineRecipients(
      harness.deps,
      { id: DELIVERED, senderId: SENDER_PART },
      CONV,
    );

    const others = harness.emissions.filter(
      (e) => e.event !== SERVER_EVENTS.READ_STATUS_UPDATED,
    );
    expect(others).toEqual([]);
  });
});
