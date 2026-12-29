import type { FastifyInstance } from 'fastify';
import type { AggregateBlock, CountedAggregateBlock } from '../../utils/aggregate-blocks';

/** Ce qu'une route d'état remet à `GET /relations/states` (#26659) : sa lecture, son schéma, son compteur. */
export type RelationStateBlock = AggregateBlock<{ readonly readerId: string }>;

export type PersonSettingsParams = {
  readonly prisma: FastifyInstance['prisma'];
  readonly ownerId: string;
  readonly otherId: string;
  readonly now: Date;
};

/** Ce qu'une route `/:userId/<domaine>/settings` remet à `GET /relations/:userId/settings?include=` (#26646). */
export type PersonSettingsBlock = CountedAggregateBlock<PersonSettingsParams>;

export type RelationBlocks = { readonly states: RelationStateBlock; readonly personSettings: PersonSettingsBlock };

/** Le `data` d'une liste d'états : `{ items }`, chaque état déclaré champ par champ par sa route. */
export const itemsOf = (state: Readonly<Record<string, unknown>>) =>
  ({ type: 'object', properties: { items: { type: 'array', items: state } } }) as const;
