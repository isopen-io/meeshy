/**
 * Des lignes en mémoire, lues comme Prisma les lirait : filtre par égalité,
 * projection de `select`, tri sur `createdAt`, décompte. `groupBy` rend ses
 * groupes À L'ENVERS de leur apparition : MongoDB n'en promet aucun ordre.
 */
type Row = { readonly emoji: string; readonly createdAt?: Date };
type Query = {
  readonly where?: Readonly<Record<string, unknown>>;
  readonly select?: Readonly<Record<string, boolean>>;
  readonly orderBy?: { readonly createdAt?: 'asc' | 'desc' };
};

const at = (row: Row): number => row.createdAt?.getTime() ?? 0;
const matching = <T extends Row>(rows: readonly T[], where: Query['where'] = {}): readonly T[] =>
  rows.filter((row) => Object.entries(where).every(([field, value]) => row[field as keyof T] === value));

export const storedRows = <T extends Row>(rows: readonly T[]) => ({
  findMany: async ({ where, select, orderBy }: Query = {}): Promise<unknown[]> => {
    const direction = orderBy?.createdAt === 'desc' ? -1 : 1;
    const found = [...matching(rows, where)].sort((a, b) => (orderBy?.createdAt ? direction * (at(a) - at(b)) : 0));
    return select ? found.map((row) => Object.fromEntries(Object.entries(row).filter(([field]) => select[field]))) : found;
  },
  count: async ({ where }: Query = {}): Promise<number> => matching(rows, where).length,
  groupBy: async ({ where }: Query = {}) => {
    const found = matching(rows, where);
    return [...new Set(found.map(({ emoji }) => emoji))].reverse().map((emoji) => {
      const same = found.filter((row) => row.emoji === emoji);
      return { emoji, _count: { emoji: same.length }, _min: { createdAt: new Date(Math.min(...same.map(at))) } };
    });
  },
});
