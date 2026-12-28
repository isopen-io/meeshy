/**
 * UNE RÉPONSE, PLUSIEURS ROUTES (#26659, #26646) — composer en une lecture ce que des routes unitaires
 * servent déjà, sans qu'aucune de leurs règles ne se perde en route.
 *
 * Un bloc est DÉCLARÉ par sa route unitaire : sa lecture, son schéma de réponse, son compteur de débit et,
 * s'il en a une, sa porte. La réponse groupée n'y ajoute rien. Trois propriétés en découlent :
 *
 * - un bloc ne sort jamais ici ce que sa route ne sortirait pas : c'est la même fonction, sous le même schéma ;
 * - un bloc fermé, limité ou en panne est ABSENT et ne fait pas échouer les autres. Absent se lit « pas de
 *   réponse », jamais « rien à montrer » : le client garde ce qu'il a et relit la route unitaire ;
 * - chaque bloc prend un jeton au compteur de SA route : la réponse groupée n'ouvre pas un second quota.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { RateLimiter } from './rate-limiter';
import { parseFieldList, parseTokenList } from './sparse-fieldset';

export type AggregateBlock<Params> = {
  /** Le schéma du `data` de la route unitaire. */
  readonly schema: Readonly<Record<string, unknown>>;
  /** Le compteur de la route unitaire. Absent quand elle n'en a pas à elle : celui de la réponse groupée le borne seul. */
  readonly limiter?: RateLimiter;
  readonly read: (params: Params) => Promise<unknown>;
  /** La porte que la route unitaire a de plus que l'authentification. */
  readonly open?: (request: FastifyRequest) => boolean;
};

/** Un bloc dont la route unitaire a TOUJOURS son compteur : elle le lit pour se borner elle-même. */
export type CountedAggregateBlock<Params> = AggregateBlock<Params> & { readonly limiter: RateLimiter };

export type AggregateBlocks<Name extends string, Params> = Readonly<Record<Name, AggregateBlock<Params>>>;

/**
 * Le bloc d'une route montée AILLEURS que la réponse groupée : le même objet pour tout le serveur, donc un
 * seul compteur, même quand le magasin de secours d'un limiteur vit en mémoire.
 */
export const oncePerServer = <Block>(build: (fastify: FastifyInstance) => Block): ((fastify: FastifyInstance) => Block) => {
  const built = new WeakMap<object, Block>();
  return (fastify) => {
    const known = built.get(fastify.server);
    if (known !== undefined) return known;
    const block = build(fastify);
    built.set(fastify.server, block);
    return block;
  };
};

/** Les blocs demandés : tous sans paramètre (ou sur une liste vide), et un nom inconnu est ignoré. */
export const requestedBlocks = <Name extends string>(raw: unknown, known: readonly Name[]): readonly Name[] =>
  parseFieldList(raw) === null ? known : parseTokenList(raw, known);

/** Le schéma de l'objet qui porte les blocs : chaque propriété est le schéma de sa route. */
export const blocksSchema = <Name extends string, Params>(blocks: AggregateBlocks<Name, Params>) => ({
  type: 'object',
  properties: Object.fromEntries((Object.keys(blocks) as Name[]).map((name) => [name, blocks[name].schema])),
});

export async function composeBlocks<Name extends string, Params>(options: {
  readonly blocks: AggregateBlocks<Name, Params>;
  readonly requested: readonly Name[];
  readonly params: Params;
  readonly request: FastifyRequest;
  readonly onFailure: (name: Name, error: unknown) => void;
}): Promise<Partial<Record<Name, unknown>>> {
  const { blocks, requested, params, request, onFailure } = options;

  const admitted = await Promise.all(requested.map(async (name) => {
    const { limiter, open } = blocks[name];
    if (open?.(request) === false) return [];
    if (!limiter) return [name];
    const verdict = await limiter.consume(limiter.keyFor(request), 1);
    return verdict?.retryAfter === undefined ? [name] : [];
  }));

  // Les lectures partent dans le MÊME tour de boucle : c'est ce qui leur fait partager la base (`sharedReads`).
  const served = await Promise.all(admitted.flat().map(async (name) => {
    try {
      return [[name, await blocks[name].read(params)] as const];
    } catch (error) {
      onFailure(name, error);
      return [];
    }
  }));
  return Object.fromEntries(served.flat()) as Partial<Record<Name, unknown>>;
}
