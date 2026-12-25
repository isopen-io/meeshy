/**
 * Relit les commandes de `services/reactions/reactionCounters.ts` dans les mots
 * du geste : « +1 ❤️ sur tel post ». L'effet du pipeline lui-même est prouvé sur
 * un MongoDB réel (`reaction-counters-mongo.test.ts`), jamais ici.
 */
export type ReactionCounterWrite = {
  readonly collection: string;
  readonly id: string;
  readonly emoji: string;
  readonly by: number;
  /** `updatedAt` avance avec cette écriture. */
  readonly stamped: boolean;
};

type CounterCommand = {
  readonly findAndModify?: string;
  readonly query: { readonly _id: { readonly $oid: string } };
  readonly update: readonly [{
    readonly $set: {
      readonly reactionSummary: {
        readonly $let: {
          readonly vars: { readonly count: { readonly $add: readonly [unknown, number] } };
          readonly in: { readonly $setField: { readonly field: { readonly $literal: string } } };
        };
      };
      readonly updatedAt?: unknown;
    };
  }];
};

const decode = (command: unknown): ReactionCounterWrite | null => {
  const { findAndModify, query, update } = command as CounterCommand;
  const { reactionSummary, updatedAt } = update?.[0]?.$set ?? {};
  if (!findAndModify || !reactionSummary) return null;
  return {
    collection: findAndModify,
    id: query._id.$oid,
    emoji: reactionSummary.$let.in.$setField.field.$literal,
    by: reactionSummary.$let.vars.count.$add[1],
    stamped: updatedAt !== undefined,
  };
};

export const reactionCounterWritesOf = (fn: { mock: { calls: readonly (readonly unknown[])[] } }): readonly ReactionCounterWrite[] =>
  fn.mock.calls.map(([command]) => decode(command)).filter((write): write is ReactionCounterWrite => write !== null);
