/**
 * Le push de révocation dit, par conversation, si le retrait couvre TOUTES les
 * bannières de message du fil ou seulement CERTAINES (#19138).
 *
 * Android pose une bannière groupée par conversation pour `new_message` et
 * `message_reply`, et ne savait retirer qu'à cette maille. Bloquer B dans un
 * groupe partagé avec C retirait donc chez A la bannière de tout le groupe,
 * le message non lu de C compris. Le push porte désormais
 * `partialConversationIds` : les conversations où, après ce retrait, une
 * AUTRE bannière de message reste non lue chez ce destinataire. Le client y
 * recompose la bannière au lieu de l'annuler.
 *
 * Additif (#9223) : la clé est absente quand rien n'est partiel, quand le
 * calcul a échoué ou quand aucun registre n'est câblé, et un client antérieur
 * qui l'ignore garde son retrait par conversation.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

import {
  buildNotificationRevocationPushes,
  sendNotificationRevocationPushes,
} from '../notificationRevocationPush';
import { partialConversationBanners } from '../partialConversationBanners';
import type { RetractedNotification } from '../retractedNotifications';

const ALICE = '64a000000000000000000001';
const BOB = '64a000000000000000000002';
const GROUP = '507f1f77bcf86cd799439021';
const DIRECT = '507f1f77bcf86cd799439022';
const N1 = '64d000000000000000000001';
const N2 = '64d000000000000000000002';
const N3 = '64d000000000000000000003';

const row = (overrides: Partial<RetractedNotification> & Pick<RetractedNotification, 'id'>): RetractedNotification => ({
  userId: ALICE,
  conversationId: GROUP,
  type: 'new_message',
  pushSent: true,
  ...overrides,
});

type Command = Record<string, any>;

const ledgerReturning = (pairs: ReadonlyArray<{ userId: string; conversationId: string }>) => {
  const runCommand = jest.fn(async (_command: Command): Promise<unknown> => ({
    cursor: {
      firstBatch: pairs.map((pair) => ({ _id: { userId: { $oid: pair.userId }, conversationId: pair.conversationId } })),
    },
  }));
  return { ledger: { $runCommandRaw: runCommand }, runCommand };
};

describe('buildNotificationRevocationPushes — maille partielle', () => {
  it('nomme les conversations PARTIELLES du destinataire, et seulement celles que le push porte', () => {
    const [push] = buildNotificationRevocationPushes(
      [row({ id: N1, conversationId: GROUP }), row({ id: N2, conversationId: DIRECT })],
      new Map([[ALICE, new Set([GROUP, '507f1f77bcf86cd799439099'])]])
    );

    expect(push.payload.data).toEqual({
      type: 'notification_revoked',
      notificationIds: `${N1},${N2}`,
      conversationIds: `${GROUP},${DIRECT}`,
      types: 'new_message,new_message',
      partialConversationIds: GROUP,
    });
  });

  it('omet la clé quand aucune conversation du push n’est partielle — le retrait par conversation reste juste', () => {
    const [push] = buildNotificationRevocationPushes([row({ id: N1 })], new Map([[BOB, new Set([GROUP])]]));

    expect(push.payload.data).not.toHaveProperty('partialConversationIds');
  });

  it('ne dit chaque conversation qu’une fois, même portée par plusieurs lignes', () => {
    const [push] = buildNotificationRevocationPushes(
      [row({ id: N1 }), row({ id: N2 })],
      new Map([[ALICE, new Set([GROUP])]])
    );

    expect(push.payload.data.partialConversationIds).toBe(GROUP);
  });
});

describe('partialConversationBanners', () => {
  it('cherche, en UNE commande, les bannières de message encore non lues des fils touchés, hors lignes retirées', async () => {
    const { ledger, runCommand } = ledgerReturning([{ userId: ALICE, conversationId: GROUP }]);

    const partial = await partialConversationBanners(ledger, [
      row({ id: N1, conversationId: GROUP }),
      row({ id: N2, userId: BOB, conversationId: DIRECT, type: 'message_reply' }),
    ]);

    expect(partial.get(ALICE)).toEqual(new Set([GROUP]));
    expect(partial.has(BOB)).toBe(false);
    expect(runCommand).toHaveBeenCalledTimes(1);
    const [command] = runCommand.mock.calls[0];
    expect(command.aggregate).toBe('Notification');
    expect(command.pipeline[0].$match).toEqual({
      userId: { $in: [{ $oid: ALICE }, { $oid: BOB }] },
      type: { $in: ['new_message', 'message_reply'] },
      isRead: false,
      'delivery.pushSent': true,
      'context.conversationId': { $in: [GROUP, DIRECT] },
      _id: { $nin: [{ $oid: N1 }, { $oid: N2 }] },
    });
  });

  it('ignore un couple que le destinataire n’a pas vu retirer — une bannière d’un autre fil ne rend rien partiel', async () => {
    const { ledger } = ledgerReturning([
      { userId: ALICE, conversationId: DIRECT },
      { userId: BOB, conversationId: GROUP },
    ]);

    const partial = await partialConversationBanners(ledger, [
      row({ id: N1, userId: ALICE, conversationId: GROUP }),
      row({ id: N2, userId: BOB, conversationId: DIRECT }),
    ]);

    expect(partial.size).toBe(0);
  });

  it('n’interroge rien quand aucune ligne n’a posé de bannière groupée (réaction, mention, post, ligne jamais poussée)', async () => {
    const { ledger, runCommand } = ledgerReturning([]);

    const partial = await partialConversationBanners(ledger, [
      row({ id: N1, type: 'message_reaction' }),
      row({ id: N2, type: 'user_mentioned' }),
      row({ id: N3, conversationId: null, type: null }),
      row({ id: '64d000000000000000000004', pushSent: false }),
    ]);

    expect(partial.size).toBe(0);
    expect(runCommand).not.toHaveBeenCalled();
  });

  it('rend une carte vide quand la commande lève — le client retire alors par conversation, comme avant', async () => {
    const ledger = { $runCommandRaw: jest.fn(async (): Promise<unknown> => { throw new Error('mongo down'); }) };

    await expect(partialConversationBanners(ledger, [row({ id: N1 })])).resolves.toEqual(new Map());
  });
});

describe('sendNotificationRevocationPushes — registre câblé', () => {
  it('A bloque B : la révocation des messages de B laisse la bannière du groupe, où C a écrit', async () => {
    const { ledger } = ledgerReturning([{ userId: ALICE, conversationId: GROUP }]);
    const sendToUser = jest.fn(async (_push: unknown): Promise<unknown> => []);

    await sendNotificationRevocationPushes({
      pushService: { sendToUser },
      revoked: [row({ id: N1, conversationId: GROUP }), row({ id: N2, conversationId: DIRECT })],
      bannerLedger: ledger,
    });

    expect(sendToUser).toHaveBeenCalledTimes(1);
    expect(sendToUser.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        userId: ALICE,
        payload: expect.objectContaining({
          data: expect.objectContaining({ conversationIds: `${GROUP},${DIRECT}`, partialConversationIds: GROUP }),
        }),
      })
    );
  });

  it('sans registre, la charge reste celle d’avant', async () => {
    const sendToUser = jest.fn(async (_push: unknown): Promise<unknown> => []);

    await sendNotificationRevocationPushes({ pushService: { sendToUser }, revoked: [row({ id: N1 })] });

    expect((sendToUser.mock.calls[0][0] as any).payload.data).not.toHaveProperty('partialConversationIds');
  });
});
