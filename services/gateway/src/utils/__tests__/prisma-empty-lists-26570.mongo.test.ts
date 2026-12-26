/**
 * UNE LISTE VIDE NE FAIT PLUS RELIRE LA COLLECTION (#26570).
 *
 * Prisma traduit `in: []` en `$or: []` ; MongoDB ne sait pas que c'est faux et
 * ouvre chaque document. La règle posée au client doit rendre EXACTEMENT ce que
 * Prisma rendait, pour zéro document lu.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, expect, it, jest } from '@jest/globals';
import path from 'node:path';
import { describeWithMongod, examinedBy, realPrisma, startReplicaSet, type ReplicaSet } from '../../__tests__/helpers/mongod-suite';
import { MODELS_WITHOUT_ID, skipEmptyLists, withoutEmptyLists } from '../prisma-empty-lists';

const { Prisma } = require(path.resolve(__dirname, '../../../../../packages/shared/prisma/client/index.js')) as typeof import('@meeshy/shared/prisma/client');

jest.setTimeout(120_000);

const ROWS = 300;
const idOf = (n: number, kind = 'a') => `${kind.repeat(12)}${String(n).padStart(12, '0')}`;

/** Une suite de nombres rejouable (mulberry32) : le même tirage à chaque passage. */
const drawsFrom = (seed: number) => {
  let state = seed;
  return (limit: number) => {
    state = (state + 0x6d2b79f5) | 0;
    const mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    const drawn = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return Math.floor((((drawn ^ (drawn >>> 14)) >>> 0) / 4_294_967_296) * limit);
  };
};

type Filter = Record<string, unknown>;

describeWithMongod('une liste vide dans un filtre (#26570)', () => {
  let replicaSet: ReplicaSet;
  let bare: ReturnType<typeof realPrisma>;
  let prisma: ReturnType<typeof realPrisma>;

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    bare = realPrisma(replicaSet.url('listes-vides'));
    prisma = skipEmptyLists(bare);
    await bare.postMedia.createMany({
      data: Array.from({ length: ROWS }, (_, n) => ({
        id: idOf(n),
        ...(n % 3 === 0 ? {} : { postId: idOf(n % 40, 'b') }),
        ...(n % 5 === 0 ? { commentId: idOf(n % 7, 'c') } : {}),
        fileName: `f${n}`, originalName: `f${n}`, mimeType: 'image/jpeg', fileSize: n, filePath: `p${n}`, fileUrl: `u${n}`, order: n % 4,
      })),
    });
    await bare.$runCommandRaw({ createIndexes: 'PostMedia', indexes: [{ key: { postId: 1 }, name: 'post' }, { key: { commentId: 1 }, name: 'comment' }] });
  });

  afterAll(async () => {
    await bare?.$disconnect();
    await replicaSet?.stop();
  });

  const read = async (run: () => Promise<unknown>) => (await examinedBy(bare, run)).PostMedia ?? 0;

  it('le défaut : Prisma nu relit toute la collection', async () => {
    expect(await read(() => bare.postMedia.findMany({ where: { id: { in: [] } } }))).toBe(ROWS);
    expect(await read(() => bare.postMedia.findMany({ where: { OR: [{ postId: idOf(1, 'b') }, { commentId: { in: [] } }] } }))).toBe(ROWS);
  });

  it('les huit opérations qui filtrent ne lisent plus un seul document', async () => {
    const where = { postId: { in: [] as string[] } };
    const media = prisma.postMedia;
    const operations: ReadonlyArray<readonly [() => Promise<unknown>, unknown]> = [
      [() => media.findMany({ where }), []],
      [() => media.findFirst({ where }), null],
      [() => media.count({ where }), 0],
      [() => media.aggregate({ where, _sum: { order: true }, _count: true }), { _count: 0, _sum: { order: null } }],
      [() => media.groupBy({ by: ['postId'], where, _count: true }), []],
      [() => media.updateMany({ where, data: { order: 9 } }), { count: 0 }],
      [() => media.deleteMany({ where }), { count: 0 }],
    ];
    for (const [run, expected] of operations) {
      let served: unknown;
      expect(await read(async () => { served = await run(); })).toBe(0);
      expect(served).toEqual(expected);
    }
    await expect(media.findFirstOrThrow({ where })).rejects.toMatchObject({ code: 'P2025' });
    expect(await bare.postMedia.count()).toBe(ROWS);
  });

  it('une branche vide ne fait plus perdre leur index aux autres', async () => {
    const where = { OR: [{ postId: idOf(1, 'b') }, { commentId: { in: [] as string[] } }] };
    const expected = await bare.postMedia.count({ where });
    let served: readonly unknown[] = [];
    const examined = await read(async () => { served = await prisma.postMedia.findMany({ where }); });
    expect(served).toHaveLength(expected);
    expect(examined).toBe(expected);
  });

  it('dans une transaction, en lot ou au fil de l’eau, chaque requête aboutit', async () => {
    const where = { id: { in: [] as string[] } };
    expect(await prisma.$transaction([prisma.postMedia.findMany({ where }), prisma.postMedia.count(), prisma.postMedia.count({ where })])).toEqual([[], ROWS, 0]);
    const inside = await read(() => prisma.$transaction(async (tx) => tx.postMedia.findMany({ where })));
    expect(inside).toBe(0);
  });

  it('rend ce que Prisma nu rend, sur 1 200 filtres tirés au hasard, branches sans condition comprises', async () => {
    const draw = drawsFrom(26_570);
    const leaf = (): Filter => {
      const ids = Array.from({ length: draw(3) }, () => idOf(draw(40), 'b'));
      const leaves: readonly Filter[] = [
        { postId: { in: ids } }, { postId: { in: [] } }, { commentId: { in: [] } }, { postId: { notIn: ids } }, { order: draw(4) },
        { commentId: idOf(draw(7), 'c') }, { postId: null }, { commentId: { in: [], not: null } }, { id: { not: idOf(draw(ROWS)) } },
        {}, { order: undefined }, { postId: { in: undefined } }, { fileName: { contains: undefined, mode: 'insensitive' } }, { fileName: { mode: 'insensitive' } },
        { fileName: { contains: `F${draw(9)}`, mode: 'insensitive' } }, { order: draw(4), postId: undefined }, { postId: {} }, { NOT: {} }, { AND: [] }, { OR: [] },
      ];
      return leaves[draw(leaves.length)];
    };
    const tree = (depth: number): Filter => {
      if (depth === 0) return leaf();
      const branches = Array.from({ length: draw(4) }, () => tree(depth - 1));
      return [{ AND: branches }, { OR: branches }, { OR: branches, ...leaf() }, { NOT: branches }, { NOT: tree(depth - 1) }, { AND: tree(depth - 1) }, leaf()][draw(7)];
    };
    const asked = Array.from({ length: 1_200 }, () => tree(1 + draw(3)));
    const answers = async (client: typeof bare) => Promise.all(asked.map((where) => client.postMedia.findMany({ where, select: { id: true }, orderBy: { id: 'asc' } })));
    const [before, after] = [await answers(bare), await answers(prisma)];
    expect(after).toEqual(before);
    expect(new Set(before.map((rows) => rows.length)).size).toBeGreaterThan(20);
    expect(asked.filter((where) => withoutEmptyLists('PostMedia', { where }).where !== where).length).toBeGreaterThan(100);
  });

  it('tout modèle porte un `id` texte, sauf ceux qui sont nommés', () => {
    const without = Prisma.dmmf.datamodel.models.filter(({ fields }) => !fields.some(({ name, isId, type }) => name === 'id' && isId && type === 'String'));
    expect(without.map(({ name }) => name).sort()).toEqual([...MODELS_WITHOUT_ID].sort());
  });
});
