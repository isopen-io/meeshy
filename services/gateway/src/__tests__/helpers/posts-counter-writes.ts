/**
 * Relit les commandes `$runCommandRaw` d'incrément des compteurs de `Post`
 * (`services/posts/postCounters.ts`, #10402) dans le vocabulaire de Prisma :
 * les témoins nomment toujours « +1 impression sur tel post », seul le
 * transport a changé.
 */

export type PostCounterWrite = {
  readonly ids: readonly string[];
  readonly data: Readonly<Record<string, { readonly increment: number }>>;
  readonly liveOnly: boolean;
};

type CounterCommand = {
  update?: string;
  updates?: { q: { _id: { $in: { $oid: string }[] }; deletedAt?: null }; u: { $set: Record<string, { $add: [unknown, number] }> }[] }[];
};

type CounterUpdate = NonNullable<CounterCommand['updates']>[number];

const decodeUpdate = ({ q, u }: CounterUpdate): PostCounterWrite => ({
  ids: q._id.$in.map((entry) => entry.$oid),
  data: Object.fromEntries(Object.entries(u[0].$set).map(([field, expr]) => [field, { increment: expr.$add[1] }])),
  liveOnly: 'deletedAt' in q,
});

/** Une commande peut porter les écritures de TOUT un lot (#26475) : elles se relisent toutes. */
export function decodePostCounterWrites(command: unknown): PostCounterWrite[] {
  const cmd = command as CounterCommand;
  return cmd?.update === 'Post' ? (cmd.updates ?? []).map(decodeUpdate) : [];
}

export function postCounterWritesOf(fn: { mock: { calls: readonly (readonly unknown[])[] } }): PostCounterWrite[] {
  return fn.mock.calls.flatMap(([command]) => decodePostCounterWrites(command));
}

export const counterWrite = (
  ids: readonly string[],
  data: Record<string, { increment: number }>,
  liveOnly = false,
): PostCounterWrite => ({ ids, data, liveOnly });
