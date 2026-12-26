/**
 * Un double de `prisma.user.aggregateRaw` pour `userIdsByHandle` : comme la base sous une collation de force 2,
 * il rapproche les pseudos sans égard à la casse, et sans elle il les compare tels quels.
 */
type Account = { readonly id: string; readonly username: string };
type HandleQuery = {
  readonly pipeline: readonly [{ readonly $match: { readonly username: { readonly $in: readonly string[] } } }, ...unknown[]];
  readonly options?: { readonly collation?: { readonly strength?: number } };
};

export const accountsByHandle = (accounts: () => readonly Account[]) => async ({ pipeline, options }: HandleQuery) => {
  const folded = (text: string) => (options?.collation?.strength === 2 ? text.toLowerCase() : text);
  const wanted = new Set(pipeline[0].$match.username.$in.map(folded));
  return accounts().filter(({ username }) => wanted.has(folded(username))).map(({ id, username }) => ({ _id: { $oid: id }, username }));
};
