/**
 * `user.findRaw` pour un double de Prisma dont `user.findMany` sait déjà répondre à « qui a bloqué X ? ».
 *
 * `findBlockerIds` (`utils/blocking.ts`) pose cette question en brut, parce que la forme Prisma ne passe
 * par aucun index. Le double garde donc UNE seule table des blocages, celle de son `findMany` : la version
 * brute la relit, au lieu d'en recopier une seconde qui pourrait la contredire.
 */
type BlockerQuestion = { readonly filter?: unknown };
type BlockerAnswer = ReadonlyArray<{ readonly _id: { readonly $oid: string } }>;
type FindMany = (args: never) => unknown;

export function findRawFromFindMany(findMany: FindMany): (question?: BlockerQuestion) => Promise<BlockerAnswer> {
  return async (question) => {
    const target = (question?.filter as { blockedUserIds?: { $oid?: string } } | undefined)?.blockedUserIds?.$oid;
    if (!target) throw new Error('double user.findRaw : seule la lecture des bloqueurs est supportée');
    const rows = await findMany({ where: { blockedUserIds: { has: target } }, select: { id: true } } as never);
    return ((rows ?? []) as ReadonlyArray<{ id: string }>).map(({ id }) => ({ _id: { $oid: id } }));
  };
}

/** Le même double, `findRaw` en plus. Il relit `findMany` à chaque appel : un double réécrit en cours de test compte. */
export function withBlockRawRead<T>(user: T): T & { findRaw: ReturnType<typeof findRawFromFindMany> } {
  const double: T & { findRaw: ReturnType<typeof findRawFromFindMany> } = Object.assign(user, {
    findRaw: findRawFromFindMany((args) => (double as unknown as { findMany: FindMany }).findMany(args)),
  });
  return double;
}
