/**
 * #14405 — rattrapage de compaction des historiques hérités : `DRY_RUN`
 * ne rien écrire, rejoué deux fois sans effet, lignes déjà compactées
 * intactes. Le double honore la pagination par `id` et le `set` ; la
 * reprise sur `count = 0` relit la ligne fraîche.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { compactUserRelationTransitions } from '../../../../services/relations/compactUserRelationTransitions';

const LOW = '5f0000000000000000000001';
const HIGH = '5f0000000000000000000002';
const at = (iso: string): Date => new Date(iso);

type Passage = {
  readonly actorId: string;
  readonly from: string;
  readonly to: string;
  readonly at?: Date | null;
  readonly cause?: string | null;
};

type Row = {
  id: string;
  userLowId: string;
  userHighId: string;
  grantedByLow: string;
  grantedByHigh: string;
  origin: string;
  transitions: Passage[];
};

const passage = (actorId: string, from: string, to: string, iso: string): Passage => ({
  actorId, from, to, at: at(iso), cause: 'explicit',
});

const uncompacted: Passage[] = [
  passage(LOW, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
  passage(HIGH, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
  passage(LOW, 'FRIEND', 'PUBLIC', '2026-10-02T10:00:00Z'),
  passage(HIGH, 'FRIEND', 'PUBLIC', '2026-10-02T10:00:00Z'),
  passage(LOW, 'PUBLIC', 'CLOSE', '2026-10-03T10:00:00Z'),
  passage(HIGH, 'PUBLIC', 'CLOSE', '2026-10-03T10:00:00Z'),
  passage(LOW, 'CLOSE', 'PUBLIC', '2026-10-04T10:00:00Z'),
  passage(HIGH, 'CLOSE', 'PUBLIC', '2026-10-04T10:00:00Z'),
];

const compactedExpected: Passage[] = [
  passage(LOW, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
  passage(HIGH, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
  passage(LOW, 'PUBLIC', 'CLOSE', '2026-10-03T10:00:00Z'),
  passage(HIGH, 'PUBLIC', 'CLOSE', '2026-10-03T10:00:00Z'),
  passage(LOW, 'CLOSE', 'PUBLIC', '2026-10-04T10:00:00Z'),
  passage(HIGH, 'CLOSE', 'PUBLIC', '2026-10-04T10:00:00Z'),
];

const alreadyCompacted: Passage[] = [
  passage(LOW, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
  passage(HIGH, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
];

const row = (id: string, transitions: Passage[]): Row => ({
  id, userLowId: LOW, userHighId: HIGH, grantedByLow: 'PUBLIC', grantedByHigh: 'PUBLIC',
  origin: 'request', transitions: [...transitions],
});

function compactionDb(seed: Row[], options: { firstUpdateMiss?: Passage[]; throwOnUpdate?: boolean } = {}) {
  const rows = seed.map((r) => ({ ...r, transitions: [...r.transitions] }));
  const updateCalls: unknown[] = [];
  let missed = false;
  const db = {
    userRelation: {
      findMany: async (args: {
        orderBy?: { id: string }; take?: number; cursor?: { id: string }; skip?: number;
      } = {}) => {
        const ordered = [...rows].sort((a, b) => a.id.localeCompare(b.id));
        let from = 0;
        if (args.cursor) {
          const index = ordered.findIndex((r) => r.id === args.cursor?.id);
          from = args.skip !== undefined ? index + args.skip : index + 1;
        } else if (args.skip !== undefined) {
          from = args.skip;
        }
        const page = args.take === undefined ? ordered.slice(from) : ordered.slice(from, from + args.take);
        return page.map((r) => ({ ...r, transitions: [...r.transitions] }));
      },
      findUnique: async (args: { where: { id?: string; userLowId_userHighId?: { userLowId: string; userHighId: string } } }) => {
        const found = args.where.id
          ? rows.find((r) => r.id === args.where.id)
          : rows.find((r) => r.userLowId === args.where.userLowId_userHighId?.userLowId && r.userHighId === args.where.userLowId_userHighId?.userHighId);
        return found ? { ...found, transitions: [...found.transitions] } : null;
      },
      updateMany: async (args: { where: { id: string }; data: { transitions?: { set?: Passage[] } | Passage[] } }) => {
        updateCalls.push(args);
        if (options.throwOnUpdate) throw new Error('Prisma : set refusé sur transitions');
        const found = rows.find((r) => r.id === args.where.id);
        if (!found) return { count: 0 };
        if (!missed && options.firstUpdateMiss) {
          missed = true;
          found.transitions = [...options.firstUpdateMiss];
          return { count: 0 };
        }
        if (args.data.transitions && !Array.isArray(args.data.transitions) && args.data.transitions.set) {
          found.transitions = [...args.data.transitions.set];
        } else if (Array.isArray(args.data.transitions)) {
          found.transitions = [...args.data.transitions];
        }
        return { count: 1 };
      },
    },
  };
  return {
    db,
    updateCalls,
    rows: (): Row[] => rows.map((r) => ({ ...r, transitions: [...r.transitions] })),
  };
}

const run = (world: ReturnType<typeof compactionDb>, dryRun: boolean) =>
  compactUserRelationTransitions(world.db as never, { dryRun, batchSize: 1 });

describe('compactUserRelationTransitions — rattrapage', () => {
  it('à blanc (dryRun), compte ce qui serait compacté sans rien écrire, à travers les lots', async () => {
    const seed = [row('aa0000000000000000000001', uncompacted), row('aa0000000000000000000002', alreadyCompacted)];
    const world = compactionDb(seed);

    const report = await run(world, true);

    expect(report).toEqual({ scanned: 2, compacted: 1, alreadyCompacted: 1 });
    expect(world.updateCalls).toHaveLength(0);
    expect(world.rows()).toEqual(seed);
  });

  it('en écriture, compacte la ligne héritée par set et laisse la ligne déjà compactée intacte', async () => {
    const world = compactionDb([row('aa0000000000000000000001', uncompacted), row('aa0000000000000000000002', alreadyCompacted)]);

    const report = await run(world, false);

    expect(report).toEqual({ scanned: 2, compacted: 1, alreadyCompacted: 1 });
    expect(world.updateCalls).toHaveLength(1);
    expect(world.rows()[0].transitions).toEqual(compactedExpected);
    expect(world.rows()[1].transitions).toEqual(alreadyCompacted);
  });

  it('rejoué deux fois, la seconde passe ne change rien', async () => {
    const world = compactionDb([row('aa0000000000000000000001', uncompacted)]);

    await run(world, false);
    const afterFirst = world.rows();
    const second = await run(world, false);

    expect(second).toEqual({ scanned: 1, compacted: 0, alreadyCompacted: 1 });
    expect(world.rows()).toEqual(afterFirst);
    expect(world.updateCalls).toHaveLength(1);
  });

  it('ligne déjà compactée seule : aucun updateMany, rapport à zéro', async () => {
    const world = compactionDb([row('aa0000000000000000000001', alreadyCompacted)]);

    expect(await run(world, false)).toEqual({ scanned: 1, compacted: 0, alreadyCompacted: 1 });
    expect(world.updateCalls).toHaveLength(0);
  });

  it('ligne modifiée entre lecture et écriture (count = 0) : reprise sur lecture fraîche, jamais d’écrasement aveugle', async () => {
    // La ligne fraîche n’est pas celle qui a été lue : elle monte au SANG, pas au Proche.
    const fresh: Passage[] = [
      passage(LOW, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
      passage(HIGH, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
      passage(LOW, 'FRIEND', 'PUBLIC', '2026-10-02T10:00:00Z'),
      passage(HIGH, 'FRIEND', 'PUBLIC', '2026-10-02T10:00:00Z'),
      passage(LOW, 'PUBLIC', 'BLOOD', '2026-10-03T10:00:00Z'),
      passage(HIGH, 'PUBLIC', 'BLOOD', '2026-10-03T10:00:00Z'),
      passage(LOW, 'BLOOD', 'PUBLIC', '2026-10-04T10:00:00Z'),
      passage(HIGH, 'BLOOD', 'PUBLIC', '2026-10-04T10:00:00Z'),
    ];
    const world = compactionDb([row('aa0000000000000000000001', uncompacted)], { firstUpdateMiss: fresh });

    const report = await run(world, false);

    expect(report).toEqual({ scanned: 1, compacted: 1, alreadyCompacted: 0 });
    expect(world.rows()[0].transitions).toEqual([
      passage(LOW, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
      passage(HIGH, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
      passage(LOW, 'PUBLIC', 'BLOOD', '2026-10-03T10:00:00Z'),
      passage(HIGH, 'PUBLIC', 'BLOOD', '2026-10-03T10:00:00Z'),
      passage(LOW, 'BLOOD', 'PUBLIC', '2026-10-04T10:00:00Z'),
      passage(HIGH, 'BLOOD', 'PUBLIC', '2026-10-04T10:00:00Z'),
    ]);
  });

  it('set refusé par Prisma : le lot s’arrête et la ligne n’est pas écrite à moitié', async () => {
    const world = compactionDb([row('aa0000000000000000000001', uncompacted)], { throwOnUpdate: true });

    await expect(run(world, false)).rejects.toThrow('set refusé');
    expect(world.rows()[0].transitions).toEqual(uncompacted);
  });

  it('aucune ligne : rapport à zéro, rien à écrire', async () => {
    const world = compactionDb([]);
    expect(await run(world, false)).toEqual({ scanned: 0, compacted: 0, alreadyCompacted: 0 });
    expect(world.updateCalls).toHaveLength(0);
  });
});
