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
 * ## Deux portées : le compte, et l'adresse (#23290)
 *
 * La route n'exige qu'un compte authentifié, pas une adresse prouvée, et
 * l'inscription laisse 3 comptes toutes les 5 minutes par adresse : jusqu'à
 * 864 budgets par jour depuis une seule machine. Un second ensemble, PAR
 * ADRESSE, borne ces comptes ensemble à 25 000 distincts par 24 heures. Les
 * deux s'admettent ATOMIQUEMENT : la plus courte refuse le lot, aucune ne
 * consomme.
 *
 * Le dimensionnement tient au NAT des opérateurs mobiles, qui met des milliers
 * d'abonnés derrière une adresse : 25 000, c'est cinq caches entiers
 * réappris dans la journée, et une personne demandée par plusieurs comptes de
 * la même adresse ne s'y compte qu'une fois. Et l'épuisement ne coûte rien à
 * ce qui s'affiche : la liste lit le reste des DEUX portées et sert les
 * personnes entières à un lecteur qui ne pourrait plus les résoudre (#23289).
 * Une IPv6 se compte sur son /64, ce qu'un abonné reçoit entier.
 *
 * ## Les fiches puisent dans le même budget (#23295)
 *
 * `GET /users/:id`, `/users/id/:id`, `/u/:username` et
 * `/directory/people/:handle` servent la même identité par identifiant ou par
 * pseudo : elles admettent ici l'identifiant RÉSOLU (une personne lue par son
 * identifiant puis par son pseudo ne coûte qu'une fois), ou le pseudo inconnu
 * tel quel (le 404 n'est pas un oracle gratuit). Sa propre fiche ne coûte
 * rien ; celle d'un ami reste servie quand le budget refuse
 * (`routes/users/profile-identity-budget.ts`). Depuis #23298, les chiffres d'un
 * compte, ses stories à la une, le fil d'un auteur et la carte `og` d'une fiche
 * puisent par le même site ; la carte `og` sert le générique au refus.
 *
 * ## Un ensemble effacé avant sa fenêtre REFUSE (#23292)
 *
 * La production borne Redis en `volatile-lru` : toute clé à durée de vie est
 * évinçable, et un ensemble évincé reviendrait à zéro en silence. Chaque
 * fenêtre ouverte s'inscrit donc dans un TÉMOIN sans durée de vie (un ensemble
 * trié `portée → échéance`, purgé de ses échéances passées à chaque admission,
 * borné par les portées actives du jour), que `volatile-*` n'évince jamais.
 * Une portée absente dont le témoin dit la fenêtre vivante a été évincée : le
 * lot est refusé jusqu'à l'échéance, et la liste sert entier. Un `DEL` À LA
 * MAIN d'un ensemble se lit donc comme une éviction : l'accompagner d'un
 * `ZREM identities:distinct:windows <clé>`. Une politique
 * `allkeys-*` évincerait le témoin aussi : `redis-eviction-policy-23292.test.ts`
 * l'interdit dans `infrastructure/`.
 *
 * ## Redis muet : la route REFUSE (fail-closed)
 *
 * Contrairement à `contact-identifier-budget.ts`, ce budget est la seule borne
 * d'une lecture d'annuaire : une panne ne doit pas l'effacer. Une erreur du
 * magasin partagé lève `IdentityLookupBudgetUnavailable`, que la route rend en
 * 503. Sans Redis CONFIGURÉ (tests, scripts, poste local), le magasin est la
 * mémoire du processus.
 */

import { isIP } from 'node:net';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { logWarn } from './logger';
import { sendError } from './response';

export const IDENTITY_LOOKUP_BUDGET = {
  distinctPerDay: 5_000,
  distinctPerAddressPerDay: 25_000,
  /** Ce que la liste garde en réserve au-delà de sa page : une page pleine de plus (50 lignes × 6 personnes). */
  listReserve: 300,
} as const;

export const IDENTITY_LOOKUP_BUDGET_CODE = 'IDENTITY_LOOKUP_BUDGET_EXCEEDED';
export const IDENTITY_LOOKUP_UNAVAILABLE_CODE = 'IDENTITY_LOOKUP_BUDGET_UNAVAILABLE';

const WINDOW_MS = 24 * 60 * 60 * 1000;
const ACCOUNT_PREFIX = 'identities:distinct:d:';
const ADDRESS_PREFIX = 'identities:distinct:ip:';
/** Les lecteurs SANS compte d'une adresse ont leur propre ensemble : les vider ne ferme rien aux inscrits derrière le même NAT (#23295). */
const ANONYMOUS_ADDRESS_PREFIX = 'identities:distinct:anon:';
const WITNESS_KEY = 'identities:distinct:windows';

export type IdentityBudgetVerdict = { readonly allowed: boolean; readonly retryAfterMs: number; readonly evicted: boolean };

export type BudgetScope = { readonly key: string; readonly max: number };

/** `viewerId` absent : un lecteur sans compte (une fiche lue sans session, #23295) ne puise que dans le budget de son adresse. */
export type IdentityLookupCaller = { readonly viewerId: string | undefined; readonly ip: string | undefined };

export class IdentityLookupBudgetUnavailable extends Error {
  constructor(cause: unknown) {
    super(`Identity lookup budget store unavailable: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = 'IdentityLookupBudgetUnavailable';
  }
}

type BudgetStore = {
  admit(scopes: readonly BudgetScope[], ids: readonly string[], windowMs: number): Promise<IdentityBudgetVerdict>;
  remaining(scopes: readonly BudgetScope[]): Promise<number>;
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

const expandIpv6 = (ip: string): string[] | null => {
  const [head, tail = ''] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = ip.includes('::') && tail ? tail.split(':') : [];
  const missing = 8 - left.length - right.length;
  if (!ip.includes('::') && left.length !== 8) return null;
  return [...left, ...Array.from({ length: Math.max(0, missing) }, () => '0'), ...right];
};

/** La portée d'une adresse : une IPv4 seule, une IPv6 par son /64 (ce qu'un abonné reçoit entier). */
export function addressBucket(ip: string | undefined): string {
  const raw = (ip ?? '').trim();
  if (!raw) return 'unknown';
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(raw);
  const unmapped = mappedHex
    ? [mappedHex[1], mappedHex[2]].flatMap((group) => { const n = parseInt(group, 16); return [n >> 8, n & 255]; }).join('.')
    : raw.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '');
  if (isIP(unmapped) === 4) return unmapped;
  if (isIP(unmapped) !== 6) return raw;
  const groups = expandIpv6(unmapped);
  if (!groups) return raw;
  return `${groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

export function identityLookupScopes(caller: IdentityLookupCaller): readonly BudgetScope[] {
  const bucket = addressBucket(caller.ip);
  const max = IDENTITY_LOOKUP_BUDGET.distinctPerAddressPerDay;
  return caller.viewerId
    ? [{ key: `${ACCOUNT_PREFIX}${caller.viewerId}`, max: IDENTITY_LOOKUP_BUDGET.distinctPerDay }, { key: `${ADDRESS_PREFIX}${bucket}`, max }]
    : [{ key: `${ANONYMOUS_ADDRESS_PREFIX}${bucket}`, max }];
}

/**
 * Atomique, sur toutes les portées à la fois. KEYS[1] est le témoin des
 * fenêtres (sans durée de vie), KEYS[2..] les ensembles ; ARGV[1] la fenêtre,
 * ARGV[2..n+1] les plafonds, le reste les identifiants. L'horloge est celle de
 * Redis : l'échéance du témoin et celle de l'ensemble sont le même instant.
 * Réponse : `{ admis, attente, évincé }`.
 */
const ADMIT_DISTINCT_LUA = `
local witness = KEYS[1]
local window = tonumber(ARGV[1])
local n = #KEYS - 1
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
redis.call('ZREMRANGEBYSCORE', witness, '-inf', now)
local wait = 0
for k = 1, n do
  local key = KEYS[k + 1]
  local deadline = redis.call('ZSCORE', witness, key)
  if redis.call('EXISTS', key) == 0 then
    if deadline then return {0, tonumber(deadline) - now, 1} end
  elseif not deadline then
    local ttl = redis.call('PTTL', key)
    if ttl > 0 then redis.call('ZADD', witness, now + ttl, key) end
  end
end
local fresh = {}
for k = 1, n do
  local key = KEYS[k + 1]
  local max = tonumber(ARGV[k + 1])
  local list = {}
  for i = n + 2, #ARGV do
    if redis.call('SISMEMBER', key, ARGV[i]) == 0 then list[#list + 1] = ARGV[i] end
  end
  fresh[k] = list
  if #list > 0 and redis.call('SCARD', key) + #list > max then
    local ttl = redis.call('PTTL', key)
    if ttl < 0 then ttl = window end
    if ttl > wait then wait = ttl end
  end
end
if wait > 0 then return {0, wait, 0} end
for k = 1, n do
  local key = KEYS[k + 1]
  if #fresh[k] > 0 then
    local created = redis.call('EXISTS', key) == 0
    redis.call('SADD', key, unpack(fresh[k]))
    if created then
      redis.call('PEXPIREAT', key, now + window)
      redis.call('ZADD', witness, now + window, key)
    end
  end
end
return {1, 0, 0}
`;

/** Lecture seule : le plus petit reste des portées, 0 pour une portée évincée avant son échéance. */
const REMAINING_LUA = `
local witness = KEYS[1]
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local least = nil
for k = 2, #KEYS do
  local max = tonumber(ARGV[k - 1])
  local left
  if redis.call('EXISTS', KEYS[k]) == 1 then
    left = max - redis.call('SCARD', KEYS[k])
  else
    local deadline = redis.call('ZSCORE', witness, KEYS[k])
    if deadline and tonumber(deadline) > now then left = 0 else left = max end
  end
  if left < 0 then left = 0 end
  if least == nil or left < least then least = left end
end
return least or 0
`;

export function redisDistinctStore(redis: EvalCapable, options: { readonly witnessKey?: string } = {}): BudgetStore {
  const witness = options.witnessKey ?? WITNESS_KEY;
  const call = (script: string, keys: readonly string[], args: readonly (string | number | Buffer)[]) =>
    redis.eval(script, keys.length, ...keys, ...args).catch((error: unknown) => {
      throw new IdentityLookupBudgetUnavailable(error);
    });
  return {
    async admit(scopes, ids, windowMs) {
      const members = [...new Set(ids)].map(member);
      const reply = await call(ADMIT_DISTINCT_LUA, [witness, ...scopes.map((scope) => scope.key)], [windowMs, ...scopes.map((scope) => scope.max), ...members]);
      if (!Array.isArray(reply) || reply.length !== 3) throw new IdentityLookupBudgetUnavailable('malformed reply');
      return { allowed: Number(reply[0]) === 1, retryAfterMs: Number(reply[1]), evicted: Number(reply[2]) === 1 };
    },
    async remaining(scopes) {
      const reply = await call(REMAINING_LUA, [witness, ...scopes.map((scope) => scope.key)], scopes.map((scope) => scope.max));
      const left = Number(reply);
      if (!Number.isFinite(left)) throw new IdentityLookupBudgetUnavailable('malformed reply');
      return left;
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
    async admit(scopes, ids, windowMs) {
      sweep();
      const distinct = [...new Set(ids)];
      const plans = scopes.map((scope) => {
        const entry = live(scope.key);
        const fresh = distinct.filter((id) => !entry?.ids.has(id));
        const overflows = fresh.length > 0 && (entry?.ids.size ?? 0) + fresh.length > scope.max;
        return { scope, entry, fresh, overflows };
      });
      const refused = plans.filter((plan) => plan.overflows);
      if (refused.length > 0) {
        const wait = Math.max(...refused.map((plan) => (plan.entry ? plan.entry.expiresAt - now() : windowMs)));
        return { allowed: false, retryAfterMs: wait, evicted: false };
      }
      plans.filter((plan) => plan.fresh.length > 0).forEach(({ scope, entry, fresh }) => {
        const target = entry ?? { ids: new Set<string>(), expiresAt: now() + windowMs };
        fresh.forEach((id) => target.ids.add(id));
        entries.set(scope.key, target);
      });
      return { allowed: true, retryAfterMs: 0, evicted: false };
    },
    async remaining(scopes) {
      return Math.min(...scopes.map((scope) => Math.max(0, scope.max - (live(scope.key)?.ids.size ?? 0))));
    },
  };
}

/** UN magasin mémoire par serveur (même raison que `contact-identifier-budget.ts`). */
const MEMORY_STORES = new WeakMap<object, BudgetStore>();

function storeFor(fastify: FastifyInstance): BudgetStore {
  const redis = (fastify as FastifyInstance & { redis?: EvalCapable | null }).redis;
  if (redis) return redisDistinctStore(redis);
  const owner: object = (fastify as { server?: object }).server ?? fastify;
  const existing = MEMORY_STORES.get(owner);
  if (existing) return existing;
  const created = memoryDistinctStore();
  MEMORY_STORES.set(owner, created);
  if (process.env.NODE_ENV !== 'test') {
    logWarn(fastify.log, '[identity-lookup-budget] No Redis client: the distinct-identity budget is per process (#23280)');
  }
  return created;
}

/** Admet le lot contre le budget du compte ET de l'adresse. Lève `IdentityLookupBudgetUnavailable` si le magasin partagé ne répond pas. */
export function admitIdentityLookup(
  fastify: FastifyInstance,
  caller: IdentityLookupCaller,
  ids: readonly string[]
): Promise<IdentityBudgetVerdict> {
  return storeFor(fastify).admit(identityLookupScopes(caller), ids, WINDOW_MS);
}

/**
 * Combien d'identifiants NEUFS ce lecteur peut encore résoudre (le plus petit
 * reste de ses deux portées) — une lecture, aucune écriture (#23289). Lève
 * `IdentityLookupBudgetUnavailable` si le magasin partagé ne répond pas.
 */
export function identityLookupRemaining(fastify: FastifyInstance, caller: IdentityLookupCaller): Promise<number> {
  return storeFor(fastify).remaining(identityLookupScopes(caller));
}

export function refuseIdentityLookupBudget(reply: FastifyReply, retryAfterMs: number): void {
  reply.header('Retry-After', String(Math.max(1, Math.ceil(retryAfterMs / 1000))));
  sendError(reply, 429, 'Too many distinct identities requested today', { code: IDENTITY_LOOKUP_BUDGET_CODE });
}

export function refuseIdentityLookupUnavailable(reply: FastifyReply): void {
  sendError(reply, 503, 'Identity lookups are temporarily unavailable', { code: IDENTITY_LOOKUP_UNAVAILABLE_CODE });
}
