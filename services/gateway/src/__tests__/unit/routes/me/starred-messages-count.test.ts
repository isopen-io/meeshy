/**
 * `StarredMessagesReader.count` — le compte des favoris de « Mes contenus »
 * (#19398). Une SEULE source avec la liste : le compte est le nombre de lignes
 * que `list` rendrait en la parcourant jusqu'au bout.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }), error: jest.fn() },
}));

import {
  CONV_A,
  CONV_B,
  HARNESS_NOW,
  MSG_1,
  MSG_2,
  MSG_3,
  OTHER_USER_ID,
  USER_ID,
  conversationRow,
  fromHarnessNow,
  makePrisma,
  makeStore,
  messageRow,
  participantRow,
  starRow,
  type Store,
} from './starred-messages-harness';
import { StarredMessagesReader } from '../../../../services/messaging/messageStars/StarredMessagesReader';

const reader = (store: Store) => new StarredMessagesReader(makePrisma(store) as never, () => HARNESS_NOW);

async function listedTotal(store: Store, limit: number): Promise<number> {
  const r = reader(store);
  const walk = async (cursor: string | undefined, sum: number): Promise<number> => {
    const outcome = await r.list(USER_ID, { cursor, limit });
    if (outcome.kind !== 'page') throw new Error('curseur invalide');
    const total = sum + outcome.items.length;
    return outcome.hasMore && outcome.nextCursor ? walk(outcome.nextCursor, total) : total;
  };
  return walk(undefined, 0);
}

function threeStarsStore(overrides: Partial<Store> = {}): Store {
  return makeStore({
    messages: [
      messageRow({ id: MSG_1 }),
      messageRow({ id: MSG_2 }),
      messageRow({ id: MSG_3 }),
    ],
    participants: [participantRow()],
    conversations: [conversationRow()],
    stars: [
      starRow({ id: '68c000000000000000000001', messageId: MSG_1, createdAt: fromHarnessNow(-3000) }),
      starRow({ id: '68c000000000000000000002', messageId: MSG_2, createdAt: fromHarnessNow(-2000) }),
      starRow({ id: '68c000000000000000000003', messageId: MSG_3, createdAt: fromHarnessNow(-1000) }),
    ],
    ...overrides,
  });
}

describe('StarredMessagesReader.count — la même source que la liste', () => {
  it('égale le nombre de lignes que la liste rend, pages comprises', async () => {
    const store = threeStarsStore();

    const counted = await reader(store).count(USER_ID);

    expect(counted).toBe(3);
    expect(counted).toBe(await listedTotal(store, 1));
  });

  it('un message supprimé sort du compte, comme il sort de la liste', async () => {
    const store = threeStarsStore({
      messages: [
        messageRow({ id: MSG_1 }),
        messageRow({ id: MSG_2, deletedAt: fromHarnessNow(-500) }),
        messageRow({ id: MSG_3 }),
      ],
    });

    expect(await reader(store).count(USER_ID)).toBe(2);
    expect(await listedTotal(store, 2)).toBe(2);
  });

  it('une conversation quittée sort du compte', async () => {
    const store = threeStarsStore({
      participants: [participantRow({ isActive: false })],
    });

    expect(await reader(store).count(USER_ID)).toBe(0);
  });

  it("ne compte jamais l'étoile d'un autre lecteur", async () => {
    const store = threeStarsStore({
      stars: [
        starRow({ id: '68c000000000000000000001', messageId: MSG_1 }),
        starRow({ id: '68c000000000000000000009', messageId: MSG_2, userId: OTHER_USER_ID }),
      ],
    });

    expect(await reader(store).count(USER_ID)).toBe(1);
  });

  it('une conversation sans participation du lecteur ne compte pas', async () => {
    const store = threeStarsStore({
      messages: [messageRow({ id: MSG_1, conversationId: CONV_B })],
      conversations: [conversationRow({ id: CONV_B })],
      stars: [starRow({ messageId: MSG_1, conversationId: CONV_B })],
      participants: [participantRow({ conversationId: CONV_A })],
    });

    expect(await reader(store).count(USER_ID)).toBe(0);
  });
});
