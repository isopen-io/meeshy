/**
 * L'AGRÉGAT PAR PAIRE ET PAR JOUR (#13932) — ce que l'enregistreur compte, et ce
 * qu'il refuse de compter. Les témoins lisent l'ÉTAT de la collection après coup.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import {
  PAIR_INTERACTION_RETENTION_DAYS,
  flushPendingPairInteractions,
  notePairInteraction,
  recordPairInteraction,
  type PairInteractionDb,
} from '../../../../services/relations/pairInteractionRecorder';
import { pairInteractionStore } from '../../../helpers/pair-interaction-store';

const LOW = '5f0000000000000000000001';
const HIGH = '5f0000000000000000000002';
const THIRD = '5f0000000000000000000003';
const NOW = new Date('2026-10-31T10:30:00Z');
const MIDNIGHT = new Date('2026-10-31T00:00:00Z');

type Store = ReturnType<typeof pairInteractionStore>;

type WriteCall = {
  readonly kind: 'update' | 'create';
  readonly args: { readonly data: Record<string, unknown> };
};

/** Délègue au double en comptant chaque écriture : ce que le tampon doit coalescer. */
const countingDb = (store: Store) => {
  const calls: WriteCall[] = [];
  const db: PairInteractionDb = {
    pairInteractionDay: {
      update: (args) => {
        calls.push({ kind: 'update', args: args as WriteCall['args'] });
        return store.prisma.pairInteractionDay.update(args as never);
      },
      create: (args) => {
        calls.push({ kind: 'create', args: args as WriteCall['args'] });
        return store.prisma.pairInteractionDay.create(args as never);
      },
    },
  };
  return { db, calls };
};

/** Les premiers `updates` / `creates` échouent (sans code Prisma), puis la base répond. */
const flakyDb = (store: Store, failures: { readonly updates?: number; readonly creates?: number }) => {
  let updatesLeft = failures.updates ?? 0;
  let createsLeft = failures.creates ?? 0;
  const attempts = { updates: 0, creates: 0 };
  const db: PairInteractionDb = {
    pairInteractionDay: {
      update: (args) => {
        attempts.updates += 1;
        if (updatesLeft > 0) {
          updatesLeft -= 1;
          return Promise.reject(new Error('mongo down'));
        }
        return store.prisma.pairInteractionDay.update(args as never);
      },
      create: (args) => {
        attempts.creates += 1;
        if (createsLeft > 0) {
          createsLeft -= 1;
          return Promise.reject(new Error('mongo down'));
        }
        return store.prisma.pairInteractionDay.create(args as never);
      },
    },
  };
  return { db, attempts };
};

describe('recordPairInteraction — un compteur par paire, par jour UTC et par sens', () => {
  it('crée la ligne du jour et compte du côté de L’AUTEUR, quel que soit l’ordre low/high', async () => {
    const store = pairInteractionStore();

    const outcome = await recordPairInteraction(store.prisma, { actorId: HIGH, otherId: LOW, nature: 'message', at: NOW });

    expect(outcome).toBe('recorded');
    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ userLowId: LOW, userHighId: HIGH, day: MIDNIGHT, byHighMessage: 1 });
    expect(store.days()[0].byLowMessage).toBeUndefined();
  });

  it('incrémente la même ligne dans la journée : deux messages, une ligne, un compteur à deux', async () => {
    const store = pairInteractionStore();
    await recordPairInteraction(store.prisma, { actorId: LOW, otherId: HIGH, nature: 'message', at: NOW });
    await recordPairInteraction(store.prisma, { actorId: LOW, otherId: HIGH, nature: 'message', at: new Date('2026-10-31T23:59:00Z') });

    expect(store.days()).toHaveLength(1);
    expect(store.days()[0].byLowMessage).toBe(2);
  });

  it('sépare les natures et les sens sur la même ligne', async () => {
    const store = pairInteractionStore();
    await recordPairInteraction(store.prisma, { actorId: LOW, otherId: HIGH, nature: 'audio', at: NOW });
    await recordPairInteraction(store.prisma, { actorId: HIGH, otherId: LOW, nature: 'postView', at: NOW });
    await recordPairInteraction(store.prisma, { actorId: HIGH, otherId: LOW, nature: 'storyReply', at: NOW });

    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ byLowAudio: 1, byHighPostView: 1, byHighStoryReply: 1 });
  });

  it('ouvre une ligne par jour UTC : 23 h 59 et 00 h 00 ne se mélangent pas', async () => {
    const store = pairInteractionStore();
    await recordPairInteraction(store.prisma, { actorId: LOW, otherId: HIGH, nature: 'reaction', at: new Date('2026-10-31T23:59:59Z') });
    await recordPairInteraction(store.prisma, { actorId: LOW, otherId: HIGH, nature: 'reaction', at: new Date('2026-11-01T00:00:00Z') });

    expect(store.days().map((d) => d.day)).toEqual([MIDNIGHT, new Date('2026-11-01T00:00:00Z')]);
  });

  it('date l’expiration (index TTL) à la conservation après la fin du jour', async () => {
    const store = pairInteractionStore();
    await recordPairInteraction(store.prisma, { actorId: LOW, otherId: HIGH, nature: 'call', at: NOW });

    const expected = new Date(MIDNIGHT.getTime() + PAIR_INTERACTION_RETENTION_DAYS * 86_400_000);
    expect(store.days()[0].expiresAt).toEqual(expected);
    expect(PAIR_INTERACTION_RETENTION_DAYS).toBeGreaterThanOrEqual(98);
  });

  it('ne perd aucun compte quand un écrivain concurrent crée la ligne juste avant : reprise en incrément', async () => {
    const store = pairInteractionStore({ racesOnFirstCreate: true });

    const outcome = await recordPairInteraction(store.prisma, { actorId: LOW, otherId: HIGH, nature: 'message', at: NOW });

    expect(outcome).toBe('recorded');
    expect(store.days()).toHaveLength(1);
    expect(store.days()[0].byLowMessage).toBe(1);
  });

  it('ignore soi-même, un identifiant vide et une nature inconnue : rien n’est écrit', async () => {
    const store = pairInteractionStore();

    expect(await recordPairInteraction(store.prisma, { actorId: LOW, otherId: LOW, nature: 'message', at: NOW })).toBe('ignored');
    expect(await recordPairInteraction(store.prisma, { actorId: '', otherId: HIGH, nature: 'message', at: NOW })).toBe('ignored');
    expect(
      await recordPairInteraction(store.prisma, { actorId: LOW, otherId: HIGH, nature: 'clair' as never, at: NOW }),
    ).toBe('ignored');
    expect(store.days()).toHaveLength(0);
  });

  it('ne reçoit AUCUN contenu : la signature ne porte que l’auteur, l’autre, la nature et l’instant', async () => {
    const store = pairInteractionStore();
    await recordPairInteraction(store.prisma, {
      actorId: LOW, otherId: HIGH, nature: 'message', at: NOW, content: 'secret', text: 'secret',
    } as never);

    expect(JSON.stringify(store.days())).not.toContain('secret');
  });
});

describe('notePairInteraction — fire-and-forget, jamais sur le chemin critique', () => {
  it('tamponne sans rien rendre à attendre, et n’écrit qu’au vidage', async () => {
    const store = pairInteractionStore();
    const result = notePairInteraction(store.prisma, { actorId: LOW, otherId: HIGH, nature: 'mention', at: NOW });
    await new Promise((resolve) => setImmediate(resolve));

    expect(result).toBeUndefined();
    expect(store.days()).toHaveLength(0);
    await flushPendingPairInteractions(store.prisma);
    expect(store.days()[0]).toMatchObject({ byLowMention: 1 });
  });

  it('ne fait jamais échouer l’envoi : l’échec n’apparaît qu’au vidage, sans rien écrire', async () => {
    const store = pairInteractionStore({ failCreate: new Error('mongo down') });

    expect(() => notePairInteraction(store.prisma, { actorId: LOW, otherId: HIGH, nature: 'message', at: NOW })).not.toThrow();
    await new Promise((resolve) => setImmediate(resolve));
    expect(store.days()).toHaveLength(0);
    await flushPendingPairInteractions(store.prisma).catch(() => undefined);
    expect(store.days()).toHaveLength(0);
  });

  it('compte plusieurs destinataires d’une même action (mentions de groupe)', async () => {
    const store = pairInteractionStore();
    notePairInteraction(store.prisma, { actorId: LOW, otherId: HIGH, nature: 'mention', at: NOW });
    notePairInteraction(store.prisma, { actorId: LOW, otherId: THIRD, nature: 'mention', at: NOW });
    await new Promise((resolve) => setImmediate(resolve));

    expect(store.days()).toHaveLength(0);
    await flushPendingPairInteractions(store.prisma);
    expect(store.days()).toHaveLength(2);
  });
});

describe('notePairInteraction — tampon coalescé par (paire, jour) (#14035)', () => {
  it('trois gestes identiques dans l’intervalle : rien avant le vidage, une seule écriture, compteur à 3', async () => {
    const store = pairInteractionStore();
    const { db, calls } = countingDb(store);
    notePairInteraction(db, { actorId: LOW, otherId: HIGH, nature: 'message', at: NOW });
    notePairInteraction(db, { actorId: LOW, otherId: HIGH, nature: 'message', at: NOW });
    notePairInteraction(db, { actorId: LOW, otherId: HIGH, nature: 'message', at: new Date('2026-10-31T23:59:00Z') });
    await new Promise((resolve) => setImmediate(resolve));

    expect(calls).toHaveLength(0);
    expect(store.days()).toHaveLength(0);
    await flushPendingPairInteractions(db);

    expect(calls).toHaveLength(1);
    expect(calls[0].kind).toBe('create');
    expect(calls[0].args.data.byLowMessage).toBe(3);
    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ userLowId: LOW, userHighId: HIGH, day: MIDNIGHT, byLowMessage: 3 });
    expect(store.days()[0].expiresAt).toEqual(new Date(MIDNIGHT.getTime() + PAIR_INTERACTION_RETENTION_DAYS * 86_400_000));
  });

  it('deux colonnes et les deux sens sur une ligne existante : un seul update multi-colonnes', async () => {
    const store = pairInteractionStore({
      days: [{
        id: 'dd0000000000000000000001',
        userLowId: LOW,
        userHighId: HIGH,
        day: MIDNIGHT,
        expiresAt: new Date(MIDNIGHT.getTime() + PAIR_INTERACTION_RETENTION_DAYS * 86_400_000),
        byLowMessage: 5,
        byHighMessage: 7,
      }],
    });
    const { db, calls } = countingDb(store);
    notePairInteraction(db, { actorId: LOW, otherId: HIGH, nature: 'message', at: NOW });
    notePairInteraction(db, { actorId: LOW, otherId: HIGH, nature: 'message', at: NOW });
    notePairInteraction(db, { actorId: HIGH, otherId: LOW, nature: 'reaction', at: NOW });
    await new Promise((resolve) => setImmediate(resolve));

    expect(calls).toHaveLength(0);
    await flushPendingPairInteractions(db);

    expect(calls).toHaveLength(1);
    expect(calls[0].kind).toBe('update');
    expect(calls[0].args.data).toEqual({
      byLowMessage: { increment: 2 },
      byHighReaction: { increment: 1 },
    });
    expect(store.days()[0]).toMatchObject({ byLowMessage: 7, byHighMessage: 7, byHighReaction: 1 });
  });

  it('ne mélange ni les jours UTC ni les paires : chaque clé se vide en sa propre ligne', async () => {
    const store = pairInteractionStore();
    const { db, calls } = countingDb(store);
    notePairInteraction(db, { actorId: LOW, otherId: HIGH, nature: 'message', at: new Date('2026-10-31T23:59:59Z') });
    notePairInteraction(db, { actorId: LOW, otherId: HIGH, nature: 'message', at: new Date('2026-11-01T00:00:00Z') });
    notePairInteraction(db, { actorId: LOW, otherId: THIRD, nature: 'message', at: NOW });

    await flushPendingPairInteractions(db);

    expect(calls).toHaveLength(3);
    expect(store.days()).toEqual(expect.arrayContaining([
      expect.objectContaining({ userLowId: LOW, userHighId: HIGH, day: MIDNIGHT, byLowMessage: 1 }),
      expect.objectContaining({ userLowId: LOW, userHighId: HIGH, day: new Date('2026-11-01T00:00:00Z'), byLowMessage: 1 }),
      expect.objectContaining({ userLowId: LOW, userHighId: THIRD, day: MIDNIGHT, byLowMessage: 1 }),
    ]));
  });

  it('ignore soi-même, un identifiant vide et une nature inconnue : rien n’est tamponné, rien n’est écrit', async () => {
    const store = pairInteractionStore();
    const { db, calls } = countingDb(store);
    notePairInteraction(db, { actorId: LOW, otherId: LOW, nature: 'message', at: NOW });
    notePairInteraction(db, { actorId: '', otherId: HIGH, nature: 'message', at: NOW });
    notePairInteraction(db, { actorId: LOW, otherId: HIGH, nature: 'clair' as never, at: NOW });

    await flushPendingPairInteractions(db);

    expect(calls).toHaveLength(0);
    expect(store.days()).toHaveLength(0);
  });

  it('ne reçoit AUCUN contenu dans le tampon : la signature ne porte que l’auteur, l’autre, la nature et l’instant', async () => {
    const store = pairInteractionStore();
    notePairInteraction(store.prisma, {
      actorId: LOW, otherId: HIGH, nature: 'message', at: NOW, content: 'secret', text: 'secret',
    } as never);
    await flushPendingPairInteractions(store.prisma);

    expect(store.days()[0]).toMatchObject({ byLowMessage: 1 });
    expect(JSON.stringify(store.days())).not.toContain('secret');
  });

  it('un vidage vide ne fait aucune écriture, et un second vidage ne recompte rien', async () => {
    const store = pairInteractionStore();
    const { db, calls } = countingDb(store);

    await expect(flushPendingPairInteractions(db)).resolves.toBeUndefined();
    notePairInteraction(db, { actorId: LOW, otherId: HIGH, nature: 'message', at: NOW });
    await flushPendingPairInteractions(db);
    await flushPendingPairInteractions(db);

    expect(calls).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ byLowMessage: 1 });
  });

  it('deux vidages concurrents ne comptent qu’une fois', async () => {
    const store = pairInteractionStore();
    const { db, calls } = countingDb(store);
    notePairInteraction(db, { actorId: LOW, otherId: HIGH, nature: 'message', at: NOW });
    notePairInteraction(db, { actorId: LOW, otherId: HIGH, nature: 'message', at: NOW });

    await Promise.all([flushPendingPairInteractions(db), flushPendingPairInteractions(db)]);

    expect(calls).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ byLowMessage: 2 });
  });

  it('le tampon est par base : vider une autre base ne vide pas le premier', async () => {
    const first = pairInteractionStore();
    const second = pairInteractionStore();
    notePairInteraction(first.prisma, { actorId: LOW, otherId: HIGH, nature: 'message', at: NOW });

    await flushPendingPairInteractions(second.prisma);

    expect(first.days()).toHaveLength(0);
    expect(second.days()).toHaveLength(0);
    await flushPendingPairInteractions(first.prisma);
    expect(first.days()[0]).toMatchObject({ byLowMessage: 1 });
  });

  it('échec d’update au vidage : entrée conservée, retentée sans double compte', async () => {
    const store = pairInteractionStore({
      days: [{
        id: 'dd0000000000000000000001',
        userLowId: LOW,
        userHighId: HIGH,
        day: MIDNIGHT,
        expiresAt: new Date(MIDNIGHT.getTime() + PAIR_INTERACTION_RETENTION_DAYS * 86_400_000),
        byLowMessage: 5,
      }],
    });
    const { db, attempts } = flakyDb(store, { updates: 1 });
    notePairInteraction(db, { actorId: LOW, otherId: HIGH, nature: 'message', at: NOW });
    notePairInteraction(db, { actorId: LOW, otherId: HIGH, nature: 'message', at: NOW });

    await flushPendingPairInteractions(db).catch(() => undefined);

    expect(store.days()[0].byLowMessage).toBe(5);
    await flushPendingPairInteractions(db);

    expect(attempts.updates).toBe(2);
    expect(store.days()[0].byLowMessage).toBe(7);
  });

  it('échec de création au vidage : entrée conservée, retentée sans double compte', async () => {
    const store = pairInteractionStore();
    const { db, attempts } = flakyDb(store, { creates: 1 });
    notePairInteraction(db, { actorId: LOW, otherId: HIGH, nature: 'message', at: NOW });

    await flushPendingPairInteractions(db).catch(() => undefined);

    expect(store.days()).toHaveLength(0);
    await flushPendingPairInteractions(db);

    expect(attempts.creates).toBe(2);
    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ byLowMessage: 1 });
  });

  it('le battement périodique vide sans appel manuel, au bout de ~5 s', async () => {
    jest.useFakeTimers();
    try {
      const store = pairInteractionStore();
      notePairInteraction(store.prisma, { actorId: LOW, otherId: HIGH, nature: 'message', at: NOW });

      await jest.advanceTimersByTimeAsync(4_999);
      expect(store.days()).toHaveLength(0);
      await jest.advanceTimersByTimeAsync(1);
      expect(store.days()[0]).toMatchObject({ byLowMessage: 1 });
    } finally {
      jest.useRealTimers();
    }
  });

  it('un tampon plein se vide avant tout appel manuel, sans perdre de geste', async () => {
    const store = pairInteractionStore();
    const OTHER = '5fffffffffffffffffffff';
    const TOTAL = 2_001;
    for (let i = 1; i <= TOTAL; i += 1) {
      notePairInteraction(store.prisma, {
        actorId: `5f${String(i).padStart(22, '0')}`,
        otherId: OTHER,
        nature: 'message',
        at: NOW,
      });
    }
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));

    expect(store.days().length).toBeGreaterThan(0);
    expect(store.days().length).toBeLessThan(TOTAL);
    await flushPendingPairInteractions(store.prisma);

    expect(store.days()).toHaveLength(TOTAL);
    expect(store.days().every((day) => (day.byLowMessage ?? 0) === 1)).toBe(true);
  });
});
