/**
 * Le budget d'IDENTIFIANTS DISTINCTS de `GET /users/identities` (#23280).
 *
 * La route sert 100 identités par requête, à 60 requêtes par minute et par
 * compte : environ 6 000 identifiants par minute, comptes cachés de la
 * recherche compris. Les ObjectId étant en partie prévisibles, c'était un
 * balayage des inscriptions récentes.
 *
 * Ce module compte ce qu'un compte DEMANDE de nouveau : l'ensemble des
 * identifiants distincts qu'il a demandés sur une fenêtre de 24 heures.
 *
 * | ce qui coûte | ce qui ne coûte rien |
 * |---|---|
 * | un identifiant jamais demandé dans la fenêtre, connu ou non | redemander un identifiant déjà demandé (revalidation, version changée, cache évincé puis relu) |
 *
 * ## Le calibrage : 5 000 distincts par 24 heures
 *
 * Le client ne demande que des personnes qu'il a déjà vues réduites dans ses
 * listes (`GET /conversations` : cinq participants et l'auteur du dernier
 * message par ligne, soit au plus 300 personnes par page de 50 conversations),
 * et seulement celles que son cache ne connaît pas ou dont la version a
 * changé. Le cache iOS en garde 4 000 (`KnownPeopleCache`) : un client qui
 * réapprend son cache ENTIER dans la journée tient dans le budget. Un balayage,
 * lui, passe de ~8,6 millions d'identifiants par jour à 5 000.
 *
 * ## Tout ou rien
 *
 * Un lot qui ferait déborder est refusé EN ENTIER et ne consomme rien : servir
 * une partie du lot inviterait à le redécouper pour grappiller le reste, et ne
 * pas compter un lot refusé ne donne rien à un balayeur (il n'a rien reçu).
 *
 * ## Redis muet : la route REFUSE (fail-closed)
 *
 * Contrairement à `contact-identifier-budget.ts`, ce budget est la seule borne
 * d'une lecture d'annuaire : une panne ne doit pas l'effacer. Une erreur du
 * magasin partagé lève `IdentityLookupBudgetUnavailable`, que la route rend en
 * 503. Sans Redis CONFIGURÉ (tests, scripts, poste local), le magasin est la
 * mémoire du processus.
 */

import type { FastifyInstance, FastifyReply } from 'fastify';
import { sendError } from './response';

export const IDENTITY_LOOKUP_BUDGET = { distinctPerDay: 5_000 } as const;

export const IDENTITY_LOOKUP_BUDGET_CODE = 'IDENTITY_LOOKUP_BUDGET_EXCEEDED';
export const IDENTITY_LOOKUP_UNAVAILABLE_CODE = 'IDENTITY_LOOKUP_BUDGET_UNAVAILABLE';

const WINDOW_MS = 24 * 60 * 60 * 1000;
const KEY_PREFIX = 'identities:distinct:d:';

export type IdentityBudgetVerdict = { readonly allowed: boolean; readonly retryAfterMs: number };

export class IdentityLookupBudgetUnavailable extends Error {
  constructor(cause: unknown) {
    super(`Identity lookup budget store unavailable: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = 'IdentityLookupBudgetUnavailable';
  }
}

type BudgetStore = {
  admit(key: string, ids: readonly string[], max: number, windowMs: number): Promise<IdentityBudgetVerdict>;
};

type EvalCapable = {
  eval(script: string, numKeys: number, ...args: (string | number | Buffer)[]): Promise<unknown>;
};

const OBJECT_ID = /^[0-9a-f]{24}$/;

/**
 * Un ObjectId se range sur ses 12 octets BINAIRES, pas sur ses 24 caractères :
 * un ensemble plein pèse deux fois moins dans un Redis borné en mémoire.
 */
const member = (id: string): Buffer => (OBJECT_ID.test(id) ? Buffer.from(id, 'hex') : Buffer.from(id, 'utf8'));

/**
 * Atomique : les identifiants neufs se comptent contre l'ensemble, et ne s'y
 * ajoutent que si tout le lot tient. La durée de vie se pose à la création de
 * l'ensemble et ne se repousse pas : la fenêtre part du premier identifiant.
 */
const ADMIT_DISTINCT_LUA = `
local key = KEYS[1]
local max = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local fresh = {}
for i = 3, #ARGV do
  if redis.call('SISMEMBER', key, ARGV[i]) == 0 then fresh[#fresh + 1] = ARGV[i] end
end
if #fresh == 0 then return {1, 0} end
if redis.call('SCARD', key) + #fresh > max then
  local ttl = redis.call('PTTL', key)
  if ttl < 0 then ttl = window end
  return {0, ttl}
end
redis.call('SADD', key, unpack(fresh))
if redis.call('PTTL', key) < 0 then redis.call('PEXPIRE', key, window) end
return {1, 0}
`;

export function redisDistinctStore(redis: EvalCapable): BudgetStore {
  return {
    async admit(key, ids, max, windowMs) {
      const members = [...new Set(ids)].map(member);
      const reply = await redis.eval(ADMIT_DISTINCT_LUA, 1, key, max, windowMs, ...members).catch((error: unknown) => {
        throw new IdentityLookupBudgetUnavailable(error);
      });
      if (!Array.isArray(reply) || reply.length !== 2) throw new IdentityLookupBudgetUnavailable('malformed reply');
      return { allowed: Number(reply[0]) === 1, retryAfterMs: Number(reply[1]) };
    },
  };
}

type MemoryEntry = { readonly ids: Set<string>; readonly expiresAt: number };

const MEMORY_SWEEP_THRESHOLD = 10_000;

export function memoryDistinctStore(now: () => number = Date.now): BudgetStore {
  const entries = new Map<string, MemoryEntry>();
  const sweep = () => {
    if (entries.size < MEMORY_SWEEP_THRESHOLD) return;
    [...entries].filter(([, entry]) => entry.expiresAt <= now()).forEach(([key]) => entries.delete(key));
  };
  const live = (key: string): MemoryEntry | undefined => {
    const entry = entries.get(key);
    if (entry && entry.expiresAt > now()) return entry;
    entries.delete(key);
    return undefined;
  };
  return {
    async admit(key, ids, max, windowMs) {
      sweep();
      const entry = live(key);
      const fresh = [...new Set(ids)].filter((id) => !entry?.ids.has(id));
      if (fresh.length === 0) return { allowed: true, retryAfterMs: 0 };
      const size = entry?.ids.size ?? 0;
      if (size + fresh.length > max) return { allowed: false, retryAfterMs: entry ? entry.expiresAt - now() : windowMs };
      const target = entry ?? { ids: new Set<string>(), expiresAt: now() + windowMs };
      fresh.forEach((id) => target.ids.add(id));
      entries.set(key, target);
      return { allowed: true, retryAfterMs: 0 };
    },
  };
}

/** UN magasin mémoire par serveur (même raison que `contact-identifier-budget.ts`). */
const MEMORY_STORES = new WeakMap<object, BudgetStore>();

function storeFor(fastify: FastifyInstance): BudgetStore {
  const redis = (fastify as FastifyInstance & { redis?: EvalCapable | null }).redis;
  if (redis) return redisDistinctStore(redis);
  const existing = MEMORY_STORES.get(fastify.server);
  if (existing) return existing;
  const created = memoryDistinctStore();
  MEMORY_STORES.set(fastify.server, created);
  if (process.env.NODE_ENV !== 'test') {
    fastify.log.warn('[identity-lookup-budget] No Redis client: the distinct-identity budget is per process (#23280)');
  }
  return created;
}

/** Admet le lot contre le budget du compte. Lève `IdentityLookupBudgetUnavailable` si le magasin partagé ne répond pas. */
export function admitIdentityLookup(
  fastify: FastifyInstance,
  viewerId: string,
  ids: readonly string[]
): Promise<IdentityBudgetVerdict> {
  return storeFor(fastify).admit(`${KEY_PREFIX}${viewerId}`, ids, IDENTITY_LOOKUP_BUDGET.distinctPerDay, WINDOW_MS);
}

export function refuseIdentityLookupBudget(reply: FastifyReply, retryAfterMs: number): void {
  reply.header('Retry-After', String(Math.max(1, Math.ceil(retryAfterMs / 1000))));
  sendError(reply, 429, 'Too many distinct identities requested today', { code: IDENTITY_LOOKUP_BUDGET_CODE });
}

export function refuseIdentityLookupUnavailable(reply: FastifyReply): void {
  sendError(reply, 503, 'Identity lookups are temporarily unavailable', { code: IDENTITY_LOOKUP_UNAVAILABLE_CODE });
}
