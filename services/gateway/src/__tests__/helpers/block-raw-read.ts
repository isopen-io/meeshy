/**
 * `user.findRaw` pour un double de Prisma dont `user.findMany` sait déjà répondre à « qui a bloqué X ? ».
 *
 * `findBlockerIds` (un sujet) et `findBlockersOfAny` (plusieurs, `utils/blocking.ts`) posent cette question
 * en brut, parce que la forme Prisma ne passe par aucun index. Le double garde donc UNE seule table des blocages, celle de son `findMany` : la version
 * brute la relit, au lieu d'en recopier une seconde qui pourrait la contredire.
 */
type BlockerQuestion = { readonly filter?: unknown };
type RawId = { readonly $oid: string };
type BlockerAnswer = ReadonlyArray<{ readonly _id: RawId; readonly blockedUserIds?: readonly RawId[] }>;
type FindMany = (args: never) => unknown;
type BlockerFilter = { readonly blockedUserIds?: { readonly $oid?: string; readonly $in?: readonly RawId[] } };

const rawId = (id: string): RawId => ({ $oid: id });

export function findRawFromFindMany(findMany: FindMany): (question?: BlockerQuestion) => Promise<BlockerAnswer> {
  return async (question) => {
    const asked = (question?.filter as BlockerFilter | undefined)?.blockedUserIds;
    if (asked?.$in) {
      const rows = await findMany({
        where: { blockedUserIds: { hasSome: asked.$in.map(({ $oid }) => $oid) } },
        select: { id: true, blockedUserIds: true },
      } as never);
      return ((rows ?? []) as ReadonlyArray<{ id: string; blockedUserIds?: readonly string[] }>).map((row) => ({
        _id: rawId(row.id),
        ...(row.blockedUserIds ? { blockedUserIds: row.blockedUserIds.map(rawId) } : {}),
      }));
    }
    if (!asked?.$oid) throw new Error('double user.findRaw : seule la lecture des bloqueurs est supportée');
    const rows = await findMany({ where: { blockedUserIds: { has: asked.$oid } }, select: { id: true } } as never);
    return ((rows ?? []) as ReadonlyArray<{ id: string }>).map(({ id }) => ({ _id: rawId(id) }));
  };
}

/** Le même double, `findRaw` en plus. Il relit `findMany` à chaque appel : un double réécrit en cours de test compte. */
export function withBlockRawRead<T>(user: T): T & { findRaw: ReturnType<typeof findRawFromFindMany> } {
  const double: T & { findRaw: ReturnType<typeof findRawFromFindMany> } = Object.assign(user, {
    findRaw: findRawFromFindMany((args) => (double as unknown as { findMany: FindMany }).findMany(args)),
  });
  return double;
}
