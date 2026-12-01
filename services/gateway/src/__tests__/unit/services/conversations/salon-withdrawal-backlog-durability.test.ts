/**
 * #21054 — une fermeture de salon manquée ne se perd ni par éviction Redis, ni
 * par famine.
 *
 * La production tourne Redis en `volatile-lru` : une clé AVEC expiration est
 * évincible sous pression mémoire. Le registre ne porte donc plus d'expiration ;
 * la rétention de sept jours est tenue entrée par entrée par le rejeu. Une
 * entrée gardée passe après passe se compte, alerte au-delà d'un jour de
 * passes, et cède sa place aux entrées neuves quand le lot est plein.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';

const logged = { error: jest.fn(), warn: jest.fn() };
jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: () => ({ info: jest.fn(), debug: jest.fn(), warn: (...a: unknown[]) => logged.warn(...a), error: (...a: unknown[]) => logged.error(...a) }),
  },
}));
jest.mock('../../../../utils/participant-lookup-cache', () => ({ invalidateParticipantLookup: jest.fn() }));
jest.mock('../../../../socketio/endConversationMembership', () => ({ endConversationMembership: jest.fn(async () => undefined) }));

import {
  createSalonWithdrawalBacklog,
  SALON_WITHDRAWAL_BACKLOG_KEY,
  SALON_WITHDRAWAL_ATTEMPTS_KEY,
  SALON_WITHDRAWAL_STARVING_PASSES,
} from '../../../../services/conversations/salonWithdrawalBacklog';
import { replayMissedSalonWithdrawals } from '../../../../services/conversations/salonWithdrawalReplay';

const COMMUNITY = '507f1f77bcf86cd799439044';
const CREATOR = '507f1f77bcf86cd799439011';
const ENTRANT = '507f1f77bcf86cd799439033';
const SALON = '507f1f77bcf86cd7994390a1';
const NOW = new Date('2026-11-29T00:00:00Z');
const LATER = new Date('2026-11-29T01:00:00Z');

/** Un Redis en mémoire, une table par clé, qui sait ce qui porte une expiration. */
function fakeRedis() {
  const tables = new Map<string, Map<string, string>>();
  const ttl = new Map<string, number>();
  const state = { fails: false };
  const table = (key: string) => tables.get(key) ?? tables.set(key, new Map()).get(key)!;
  const guard = () => {
    if (state.fails) throw new Error('redis down');
  };
  const redis = {
    hset: jest.fn(async (key: string, field: string, value: string) => { guard(); table(key).set(field, value); return 1; }),
    hget: jest.fn(async (key: string, field: string) => { guard(); return table(key).get(field) ?? null; }),
    hgetall: jest.fn(async (key: string) => { guard(); return Object.fromEntries(table(key)); }),
    hdel: jest.fn(async (key: string, ...fields: string[]) => { guard(); return fields.filter((f) => table(key).delete(f)).length; }),
    hincrby: jest.fn(async (key: string, field: string, by: number) => {
      guard();
      const next = Number(table(key).get(field) ?? '0') + by;
      table(key).set(field, String(next));
      return next;
    }),
    expire: jest.fn(async (key: string, seconds: number) => { ttl.set(key, seconds); return 1; }),
    persist: jest.fn(async (key: string) => (ttl.delete(key) ? 1 : 0)),
    set: jest.fn(async () => 'OK'),
  };
  return { redis, tables, ttl, state };
}

const missed = (participantId: string, now: Date = NOW) => ({
  participantId, conversationId: SALON, userId: ENTRANT, communityId: COMMUNITY, createdBy: CREATOR, now,
});

/** Une base dont la relecture de la garde lève toujours : chaque passe GARDE l'entrée. */
const unreadable = {
  prisma: {
    conversation: { findFirst: jest.fn(async () => { throw new Error('mongo down'); }) },
    participant: { findFirst: jest.fn(), updateMany: jest.fn() },
    communityMember: { findFirst: jest.fn() },
    community: { findFirst: jest.fn() },
  } as never,
};

describe('#21054 — le registre ne s’évince pas', () => {
  beforeEach(() => {
    logged.error.mockClear();
    logged.warn.mockClear();
  });

  it('inscrire ne pose aucune expiration sur le hachage (volatile-lru ne peut pas l’évincer)', async () => {
    const fake = fakeRedis();
    const backlog = createSalonWithdrawalBacklog(() => fake.redis as never);

    await backlog.record(missed('p1'));

    expect(fake.redis.expire).not.toHaveBeenCalled();
    expect(fake.ttl.has(SALON_WITHDRAWAL_BACKLOG_KEY)).toBe(false);
  });

  it('un hachage hérité qui porte encore l’expiration d’avant la perd à la prochaine inscription', async () => {
    const fake = fakeRedis();
    fake.ttl.set(SALON_WITHDRAWAL_BACKLOG_KEY, 3600);
    const backlog = createSalonWithdrawalBacklog(() => fake.redis as never);

    await backlog.record(missed('p1'));

    expect(fake.ttl.has(SALON_WITHDRAWAL_BACKLOG_KEY)).toBe(false);
  });

  it('une entrée de plus de sept jours sort du registre au rejeu, et le dit en erreur', async () => {
    const fake = fakeRedis();
    const backlog = createSalonWithdrawalBacklog(() => fake.redis as never);
    await backlog.record(missed('p1'));

    const weekLater = new Date(NOW.getTime() + 8 * 24 * 60 * 60 * 1000);
    expect(await backlog.pending(10, weekLater)).toEqual([]);

    expect(fake.tables.get(SALON_WITHDRAWAL_BACKLOG_KEY)?.size ?? 0).toBe(0);
    expect(logged.error).toHaveBeenCalledWith(expect.stringMatching(/abandoned/), expect.objectContaining({ participantId: 'p1' }));
  });
});

describe('#21054 — une entrée gardée ne s’affame pas, et ne fait pas affamer les autres', () => {
  beforeEach(() => {
    logged.error.mockClear();
  });

  it('chaque passe qui garde l’entrée la compte ; au-delà d’un jour de passes, une alerte part à chaque passe', async () => {
    const fake = fakeRedis();
    const backlog = createSalonWithdrawalBacklog(() => fake.redis as never);
    await backlog.record(missed('p1'));

    for (let pass = 1; pass < SALON_WITHDRAWAL_STARVING_PASSES; pass += 1) {
      await replayMissedSalonWithdrawals(unreadable, { now: LATER, backlog });
    }
    expect(fake.tables.get(SALON_WITHDRAWAL_ATTEMPTS_KEY)?.get('p1')).toBe(String(SALON_WITHDRAWAL_STARVING_PASSES - 1));
    expect(logged.error).not.toHaveBeenCalledWith(expect.stringMatching(/starving/), expect.anything());

    await replayMissedSalonWithdrawals(unreadable, { now: LATER, backlog });
    expect(logged.error).toHaveBeenCalledWith(
      expect.stringMatching(/starving/),
      expect.objectContaining({ participantId: 'p1', conversationId: SALON, attempts: SALON_WITHDRAWAL_STARVING_PASSES }),
    );
  });

  it('un lot plein d’entrées gardées laisse passer l’entrée neuve d’abord', async () => {
    const fake = fakeRedis();
    const backlog = createSalonWithdrawalBacklog(() => fake.redis as never);
    await backlog.record(missed('stuck', NOW));
    await replayMissedSalonWithdrawals(unreadable, { now: LATER, backlog, take: 1 });
    await backlog.record(missed('fresh', LATER));

    const [first] = await backlog.pending(1, LATER);

    expect(first.participantId).toBe('fresh');
  });

  it('solder l’entrée efface son compteur ; une nouvelle décision sur la même ligne repart de zéro', async () => {
    const fake = fakeRedis();
    const backlog = createSalonWithdrawalBacklog(() => fake.redis as never);
    await backlog.record(missed('p1'));
    await replayMissedSalonWithdrawals(unreadable, { now: LATER, backlog });
    expect(fake.tables.get(SALON_WITHDRAWAL_ATTEMPTS_KEY)?.get('p1')).toBe('1');

    await backlog.record(missed('p1', LATER));
    expect(fake.tables.get(SALON_WITHDRAWAL_ATTEMPTS_KEY)?.has('p1')).toBe(false);

    await replayMissedSalonWithdrawals(unreadable, { now: LATER, backlog });
    const [read] = await backlog.pending(10, LATER);
    await backlog.settle(read);
    expect(fake.tables.get(SALON_WITHDRAWAL_ATTEMPTS_KEY)?.has('p1')).toBe(false);
  });

  it('le compteur ne porte pas d’expiration non plus, et ne garde que l’identifiant de la ligne', async () => {
    const fake = fakeRedis();
    const backlog = createSalonWithdrawalBacklog(() => fake.redis as never);
    await backlog.record(missed('p1'));
    await replayMissedSalonWithdrawals(unreadable, { now: LATER, backlog });

    expect(fake.ttl.has(SALON_WITHDRAWAL_ATTEMPTS_KEY)).toBe(false);
    expect([...(fake.tables.get(SALON_WITHDRAWAL_ATTEMPTS_KEY)?.entries() ?? [])]).toEqual([['p1', '1']]);
  });

  it('Redis absent : le compteur tient en mémoire et l’alerte part quand même', async () => {
    const backlog = createSalonWithdrawalBacklog(() => null);
    await backlog.record(missed('p1'));

    for (let pass = 0; pass < SALON_WITHDRAWAL_STARVING_PASSES; pass += 1) {
      await replayMissedSalonWithdrawals(unreadable, { now: LATER, backlog });
    }

    expect(logged.error).toHaveBeenCalledWith(expect.stringMatching(/starving/), expect.objectContaining({ participantId: 'p1' }));
  });

  it('un compteur qui lève ne rend pas la passe fausse : l’entrée reste gardée', async () => {
    const fake = fakeRedis();
    const backlog = createSalonWithdrawalBacklog(() => fake.redis as never);
    await backlog.record(missed('p1'));
    fake.redis.hincrby.mockImplementationOnce(async () => { throw new Error('redis down'); });

    const replayed = await replayMissedSalonWithdrawals(unreadable, { now: LATER, backlog });

    expect(replayed).toEqual({ closed: 0, kept: 1, dropped: 0 });
    expect(await backlog.pending(10, LATER)).toHaveLength(1);
  });
  it('une entrée soldée pendant la passe ne recrée pas de compteur orphelin (audit 1-B)', async () => {
    const fake = fakeRedis();
    const backlog = createSalonWithdrawalBacklog(() => fake.redis as never);
    await backlog.record(missed('p1'));
    const [read] = await backlog.pending(10, LATER);

    await backlog.settle(read);
    await backlog.noteKept(read);

    expect(fake.tables.get(SALON_WITHDRAWAL_ATTEMPTS_KEY)?.has('p1') ?? false).toBe(false);
  });

  it('une réinscription pendant la passe n’hérite d’aucune tentative (audit 2)', async () => {
    const fake = fakeRedis();
    const backlog = createSalonWithdrawalBacklog(() => fake.redis as never);
    await backlog.record(missed('p1'));
    const [read] = await backlog.pending(10, LATER);

    await backlog.record(missed('p1', LATER));
    await backlog.noteKept(read);

    expect(fake.tables.get(SALON_WITHDRAWAL_ATTEMPTS_KEY)?.has('p1') ?? false).toBe(false);
  });

  it('un compteur dont l’entrée a disparu est retiré à la lecture suivante (audit 1-A)', async () => {
    const fake = fakeRedis();
    fake.tables.set(SALON_WITHDRAWAL_ATTEMPTS_KEY, new Map([['gone', '7']]));
    const backlog = createSalonWithdrawalBacklog(() => fake.redis as never);
    await backlog.record(missed('p1'));

    await backlog.pending(10, LATER);

    expect([...(fake.tables.get(SALON_WITHDRAWAL_ATTEMPTS_KEY)?.keys() ?? [])]).toEqual([]);
  });

  it('un hachage hérité perd son expiration dès la première passe, sans attendre une inscription (audit 3)', async () => {
    const fake = fakeRedis();
    const backlog = createSalonWithdrawalBacklog(() => fake.redis as never);
    await backlog.record(missed('p1'));
    fake.ttl.set(SALON_WITHDRAWAL_BACKLOG_KEY, 3600);

    await backlog.pending(10, LATER);

    expect(fake.ttl.has(SALON_WITHDRAWAL_BACKLOG_KEY)).toBe(false);
  });
});
