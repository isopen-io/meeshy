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
  NOTIFICATION_REVOCATION_PUSH_BATCH_SIZE,
  NOTIFICATION_REVOCATION_PUSH_DATA_BUDGET_BYTES,
  sendNotificationRevocationPushes,
} from '../notificationRevocationPush';
import { partialConversationBanners, PARTIAL_CONVERSATION_BANNERS_TIMEOUT_MS } from '../partialConversationBanners';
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
      type: { $in: ['new_message', 'message_reply', 'voicemail'] },
      isRead: false,
      'delivery.pushSent': true,
      'context.conversationId': { $in: [GROUP, DIRECT] },
      _id: { $nin: [{ $oid: N1 }, { $oid: N2 }] },
      $or: [{ expiresAt: null }, { expiresAt: { $exists: false } }, { expiresAt: { $gt: { $date: expect.any(String) } } }],
    });
  });

  it('n’exclut que les lignes de bannière retirées — une réaction ou une mention retirée ne grossit pas la commande', async () => {
    const { ledger, runCommand } = ledgerReturning([]);

    await partialConversationBanners(ledger, [
      row({ id: N1 }),
      row({ id: N2, type: 'message_reaction' }),
      row({ id: N3, type: 'user_mentioned' }),
    ]);

    expect(runCommand.mock.calls[0][0].pipeline[0].$match._id).toEqual({ $nin: [{ $oid: N1 }] });
  });

  it('rend une carte vide quand la commande tarde — la file des révocations n’attend pas un Mongo lent', async () => {
    jest.useFakeTimers();
    try {
      const ledger = { $runCommandRaw: jest.fn((): Promise<unknown> => new Promise(() => undefined)) };

      const pending = partialConversationBanners(ledger, [row({ id: N1 })]);
      jest.advanceTimersByTime(PARTIAL_CONVERSATION_BANNERS_TIMEOUT_MS);

      await expect(pending).resolves.toEqual(new Map());
    } finally {
      jest.useRealTimers();
    }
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

  it('groupe dix mille couples sans arrêter la passerelle, toutes les conversations d’une personne ensemble', async () => {
    const compte = (index: number): string => index.toString(16).padStart(24, '0');
    const pairs = Array.from({ length: 10_000 }, (_, index) => ({ userId: compte(index), conversationId: GROUP }));
    const { ledger } = ledgerReturning([...pairs, { userId: compte(0), conversationId: DIRECT }]);
    const revoked = [
      ...pairs.map((pair, index) => row({ id: `64d${compte(index).slice(3)}`, userId: pair.userId })),
      row({ id: N1, userId: compte(0), conversationId: DIRECT }),
    ];

    const debut = performance.now();
    const partial = await partialConversationBanners(ledger, revoked);
    const ms = performance.now() - debut;

    expect(partial.size).toBe(10_000);
    expect([...(partial.get(compte(0)) ?? [])]).toEqual([GROUP, DIRECT]);
    expect(ms).toBeLessThan(1_000);
  });

  it('rend une carte vide quand la commande lève — le client retire alors par conversation, comme avant', async () => {
    const ledger = { $runCommandRaw: jest.fn(async (): Promise<unknown> => { throw new Error('mongo down'); }) };

    await expect(partialConversationBanners(ledger, [row({ id: N1 })])).resolves.toEqual(new Map());
  });
});

type StoredBanner = {
  readonly id: string;
  readonly userId: string;
  readonly conversationId: string;
  readonly type?: string;
  readonly isRead?: boolean;
  readonly pushSent?: boolean;
  readonly expiresAt?: Date | null;
};

const stored = (banner: StoredBanner): Record<string, unknown> => ({
  _id: { $oid: banner.id },
  userId: { $oid: banner.userId },
  type: banner.type ?? 'new_message',
  isRead: banner.isRead ?? false,
  delivery: { pushSent: banner.pushSent ?? true },
  context: { conversationId: banner.conversationId },
  ...(banner.expiresAt === undefined
    ? {}
    : { expiresAt: banner.expiresAt === null ? null : { $date: banner.expiresAt.toISOString() } }),
});

const MISSING = Symbol('missing');

const scalar = (value: unknown): unknown => {
  if (value && typeof value === 'object') {
    const ejson = value as { $oid?: unknown; $date?: unknown };
    if (typeof ejson.$oid === 'string') return ejson.$oid;
    if (typeof ejson.$date === 'string') return Date.parse(ejson.$date);
  }
  return value;
};

const at = (doc: Record<string, unknown>, path: string): unknown =>
  path.split('.').reduce<unknown>(
    (node, key) => (node && typeof node === 'object' && key in (node as object) ? (node as Record<string, unknown>)[key] : MISSING),
    doc
  );

const OPERATORS = new Set(['$in', '$nin', '$gt', '$exists']);

const satisfies = (value: unknown, condition: unknown): boolean => {
  const isOperator =
    condition !== null && typeof condition === 'object' && Object.keys(condition as object).every((key) => OPERATORS.has(key));
  if (!isOperator) return condition === null ? value === null : scalar(value) === scalar(condition);
  const ops = condition as Record<string, unknown>;
  const actual = scalar(value);
  return Object.entries(ops).every(([op, operand]) => {
    if (op === '$exists') return (value !== MISSING) === operand;
    if (op === '$in') return (operand as unknown[]).map(scalar).includes(actual);
    if (op === '$nin') return !(operand as unknown[]).map(scalar).includes(actual);
    return value !== MISSING && value !== null && (actual as number) > (scalar(operand) as number);
  });
};

const matches = (doc: Record<string, unknown>, filter: Record<string, unknown>): boolean =>
  Object.entries(filter).every(([key, condition]) =>
    key === '$or'
      ? (condition as Record<string, unknown>[]).some((branch) => matches(doc, branch))
      : satisfies(at(doc, key), condition)
  );

/**
 * Un registre qui APPLIQUE le `$match` à des lignes stockées sous leur forme
 * Mongo (ObjectId, date) — le témoin tombe si le filtre est faux, ce qu'une
 * réponse figée ne pouvait pas dire.
 */
const ledgerHolding = (banners: readonly StoredBanner[]) => ({
  $runCommandRaw: async (command: Command): Promise<unknown> => {
    const filter = command.pipeline[0].$match as Record<string, unknown>;
    const kept = banners.map(stored).filter((doc) => matches(doc, filter));
    const groups = new Map(
      kept.map((doc) => {
        const userId = doc.userId as { $oid: string };
        const conversationId = at(doc, 'context.conversationId') as string;
        return [`${userId.$oid}:${conversationId}`, { _id: { userId, conversationId } }] as const;
      })
    );
    return { cursor: { firstBatch: [...groups.values()] } };
  },
});

describe('partialConversationBanners — ce que l’inbox montre encore', () => {
  const HOUR = 60 * 60 * 1_000;
  const C_MESSAGE = '64d0000000000000000000c1';

  it('une bannière ÉPHÉMÈRE expirée, seule restante du fil, ne rend pas le fil partiel', async () => {
    const ledger = ledgerHolding([
      { id: C_MESSAGE, userId: ALICE, conversationId: GROUP, expiresAt: new Date(Date.now() - HOUR) },
    ]);

    const partial = await partialConversationBanners(ledger, [row({ id: N1 })]);

    expect(partial.size).toBe(0);
  });

  it('la même bannière encore valide rend le fil partiel', async () => {
    const ledger = ledgerHolding([
      { id: C_MESSAGE, userId: ALICE, conversationId: GROUP, expiresAt: new Date(Date.now() + HOUR) },
    ]);

    const partial = await partialConversationBanners(ledger, [row({ id: N1 })]);

    expect(partial.get(ALICE)).toEqual(new Set([GROUP]));
  });

  it('une bannière sans échéance — colonne nulle ou absente — rend le fil partiel', async () => {
    const nulled = await partialConversationBanners(
      ledgerHolding([{ id: C_MESSAGE, userId: ALICE, conversationId: GROUP, expiresAt: null }]),
      [row({ id: N1 })]
    );
    const absent = await partialConversationBanners(
      ledgerHolding([{ id: C_MESSAGE, userId: ALICE, conversationId: GROUP }]),
      [row({ id: N1 })]
    );

    expect(nulled.get(ALICE)).toEqual(new Set([GROUP]));
    expect(absent.get(ALICE)).toEqual(new Set([GROUP]));
  });

  it('la ligne retirée elle-même, une ligne lue ou jamais poussée ne rendent rien partiel', async () => {
    const ledger = ledgerHolding([
      { id: N1, userId: ALICE, conversationId: GROUP },
      { id: '64d0000000000000000000c2', userId: ALICE, conversationId: GROUP, isRead: true },
      { id: '64d0000000000000000000c3', userId: ALICE, conversationId: GROUP, pushSent: false },
      { id: '64d0000000000000000000c4', userId: ALICE, conversationId: GROUP, type: 'message_reaction' },
    ]);

    const partial = await partialConversationBanners(ledger, [row({ id: N1 })]);

    expect(partial.size).toBe(0);
  });
});

describe('buildNotificationRevocationPushes — charge au pire cas', () => {
  it('40 lignes, 40 fils distincts, tous partiels : la charge data reste sous son plafond, la clé facultative cède', () => {
    const ids = Array.from({ length: NOTIFICATION_REVOCATION_PUSH_BATCH_SIZE }, (_, index) =>
      `64d${index.toString(16).padStart(21, '0')}`
    );
    const conversations = ids.map((_, index) => `507${index.toString(16).padStart(21, '0')}`);

    const [push] = buildNotificationRevocationPushes(
      ids.map((id, index) => row({ id, conversationId: conversations[index], type: 'message_reply' })),
      new Map([[ALICE, new Set(conversations)]])
    );

    expect(Buffer.byteLength(JSON.stringify(push.payload.data), 'utf8')).toBeLessThanOrEqual(
      NOTIFICATION_REVOCATION_PUSH_DATA_BUDGET_BYTES
    );
    expect(push.payload.data).not.toHaveProperty('partialConversationIds');
    expect(push.payload.data.conversationIds?.split(',')).toHaveLength(NOTIFICATION_REVOCATION_PUSH_BATCH_SIZE);
  });

  it('le plafond laisse la clé partielle d’un retrait ordinaire, même plein', () => {
    const ids = Array.from({ length: NOTIFICATION_REVOCATION_PUSH_BATCH_SIZE }, (_, index) =>
      `64d${index.toString(16).padStart(21, '0')}`
    );

    const [push] = buildNotificationRevocationPushes(
      ids.map((id) => row({ id, conversationId: GROUP })),
      new Map([[ALICE, new Set([GROUP])]])
    );

    expect(push.payload.data.partialConversationIds).toBe(GROUP);
  });

  it('le plafond, aps et les clés FCM compris, tient sous la limite APNs de 4 Ko', () => {
    expect(NOTIFICATION_REVOCATION_PUSH_DATA_BUDGET_BYTES + 400).toBeLessThanOrEqual(4_096);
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
