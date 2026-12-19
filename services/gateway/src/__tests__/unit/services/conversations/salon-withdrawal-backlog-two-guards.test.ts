/**
 * #23755 — deux fermetures manquées d'une même ligne `Participant` coexistent
 * au registre de rattrapage.
 *
 * Depuis #23697 le registre porte deux gardes : le salon de communauté
 * (#20950) et la conversation close. Clé par la seule ligne, la seconde
 * écrasait la première : une réouverture du fil soldait l'entrée, et la garde
 * de communauté n'était plus jamais rejouée (et l'inverse). Chaque garde a
 * désormais son champ ; le salon garde le champ d'avant, et une entrée close
 * écrite avant ce lot sous la ligne nue se relit et se solde là où elle est.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }) },
}));

import {
  createSalonWithdrawalBacklog,
  serializeMissedSalonWithdrawal,
  CONVERSATION_CLOSED_GUARD,
  SALON_WITHDRAWAL_BACKLOG_KEY,
  SALON_WITHDRAWAL_ATTEMPTS_KEY,
  type MissedSalonWithdrawal,
} from '../../../../services/conversations/salonWithdrawalBacklog';

const PARTICIPANT = '507f1f77bcf86cd799439055';
const SALON = '507f1f77bcf86cd7994390a1';
const ENTRANT = '507f1f77bcf86cd799439033';
const NOW = new Date('2026-12-14T00:00:00Z');
const LATER = new Date('2026-12-14T01:00:00Z');

function fakeRedis() {
  const tables = new Map<string, Map<string, string>>();
  const table = (key: string) => tables.get(key) ?? tables.set(key, new Map()).get(key)!;
  const redis = {
    hset: jest.fn(async (key: string, field: string, value: string) => { table(key).set(field, value); return 1; }),
    hget: jest.fn(async (key: string, field: string) => table(key).get(field) ?? null),
    hgetall: jest.fn(async (key: string) => Object.fromEntries(table(key))),
    hdel: jest.fn(async (key: string, ...fields: string[]) => fields.filter((f) => table(key).delete(f)).length),
    hincrby: jest.fn(async (key: string, field: string, by: number) => {
      const next = Number(table(key).get(field) ?? '0') + by;
      table(key).set(field, String(next));
      return next;
    }),
    persist: jest.fn(async () => 0),
    set: jest.fn(async () => 'OK'),
  };
  return { redis, table };
}

const salonEntry = (): MissedSalonWithdrawal => ({
  participantId: PARTICIPANT,
  conversationId: SALON,
  userId: ENTRANT,
  communityId: '507f1f77bcf86cd799439044',
  createdBy: '507f1f77bcf86cd799439011',
  now: NOW,
});

const closedEntry = (): MissedSalonWithdrawal => ({
  guard: CONVERSATION_CLOSED_GUARD,
  participantId: PARTICIPANT,
  conversationId: SALON,
  userId: ENTRANT,
  closure: { closedAt: NOW },
  now: NOW,
});

const guardsOf = (entries: readonly MissedSalonWithdrawal[]) =>
  entries.map((entry) => entry.guard ?? 'community-salon').sort();

describe('deux gardes sur une même ligne de participant', () => {
  it('une fermeture close inscrite après une fermeture de salon ne l’efface pas', async () => {
    const { redis } = fakeRedis();
    const backlog = createSalonWithdrawalBacklog(() => redis as never);

    await backlog.record(salonEntry());
    await backlog.record(closedEntry());

    expect(guardsOf(await backlog.pending(10, LATER))).toEqual(['community-salon', CONVERSATION_CLOSED_GUARD]);
  });

  it('l’inverse aussi : la fermeture de salon n’efface pas la fermeture close', async () => {
    const { redis } = fakeRedis();
    const backlog = createSalonWithdrawalBacklog(() => redis as never);

    await backlog.record(closedEntry());
    await backlog.record(salonEntry());

    expect(guardsOf(await backlog.pending(10, LATER))).toEqual(['community-salon', CONVERSATION_CLOSED_GUARD]);
  });

  it('solder la garde close laisse la garde de salon à rejouer', async () => {
    const { redis } = fakeRedis();
    const backlog = createSalonWithdrawalBacklog(() => redis as never);
    await backlog.record(salonEntry());
    await backlog.record(closedEntry());

    const closed = (await backlog.pending(10, LATER)).find((entry) => entry.guard === CONVERSATION_CLOSED_GUARD)!;
    await backlog.settle(closed);

    expect(guardsOf(await backlog.pending(10, LATER))).toEqual(['community-salon']);
  });

  it('solder la garde de salon laisse la garde close à rejouer', async () => {
    const { redis } = fakeRedis();
    const backlog = createSalonWithdrawalBacklog(() => redis as never);
    await backlog.record(salonEntry());
    await backlog.record(closedEntry());

    const salon = (await backlog.pending(10, LATER)).find((entry) => entry.guard !== CONVERSATION_CLOSED_GUARD)!;
    await backlog.settle(salon);

    expect(guardsOf(await backlog.pending(10, LATER))).toEqual([CONVERSATION_CLOSED_GUARD]);
  });

  it('Redis absent : les deux gardes tiennent aussi en mémoire', async () => {
    const backlog = createSalonWithdrawalBacklog(() => null);
    await backlog.record(salonEntry());
    await backlog.record(closedEntry());

    const pending = await backlog.pending(10, LATER);
    expect(guardsOf(pending)).toEqual(['community-salon', CONVERSATION_CLOSED_GUARD]);

    await backlog.settle(pending.find((entry) => entry.guard === CONVERSATION_CLOSED_GUARD)!);
    expect(guardsOf(await backlog.pending(10, LATER))).toEqual(['community-salon']);
  });

  it('les tentatives se comptent par garde, pas par ligne', async () => {
    const { redis } = fakeRedis();
    const backlog = createSalonWithdrawalBacklog(() => redis as never);
    await backlog.record(salonEntry());
    await backlog.record(closedEntry());
    const pending = await backlog.pending(10, LATER);
    const salon = pending.find((entry) => entry.guard !== CONVERSATION_CLOSED_GUARD)!;
    const closed = pending.find((entry) => entry.guard === CONVERSATION_CLOSED_GUARD)!;

    await backlog.noteKept(salon);
    await backlog.noteKept(salon);

    expect(await backlog.noteKept(closed)).toBe(1);
    expect(await backlog.noteKept(salon)).toBe(3);
  });

  it('la garde de salon reste sous le champ d’avant (la ligne nue), lisible par une passerelle antérieure', async () => {
    const { redis, table } = fakeRedis();
    const backlog = createSalonWithdrawalBacklog(() => redis as never);

    await backlog.record(salonEntry());

    expect([...table(SALON_WITHDRAWAL_BACKLOG_KEY).keys()]).toEqual([PARTICIPANT]);
  });

  it('une entrée close écrite avant ce lot sous la ligne nue se relit et se solde là où elle est', async () => {
    const { redis, table } = fakeRedis();
    const legacy = serializeMissedSalonWithdrawal(closedEntry());
    table(SALON_WITHDRAWAL_BACKLOG_KEY).set(PARTICIPANT, legacy);
    table(SALON_WITHDRAWAL_ATTEMPTS_KEY).set(PARTICIPANT, '2');
    const backlog = createSalonWithdrawalBacklog(() => redis as never);

    const [entry] = await backlog.pending(10, LATER);
    expect(entry.guard).toBe(CONVERSATION_CLOSED_GUARD);
    expect(await backlog.noteKept(entry)).toBe(3);

    await backlog.settle(entry);
    expect(table(SALON_WITHDRAWAL_BACKLOG_KEY).size).toBe(0);
    expect(table(SALON_WITHDRAWAL_ATTEMPTS_KEY).size).toBe(0);
  });
});
