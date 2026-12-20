/**
 * LE MAGASIN DU PARTAGE TEMPORAIRE DE POSITION (#16980) — Redis, STRICT, atomique.
 *
 * `CacheStore` se replie en mémoire locale quand Redis échoue : pour ce partage, ce repli
 * mentirait. Un arrêt rangé dans la seule mémoire d'une instance laisserait, au retour de
 * Redis, le partage servi par toutes les autres (audit avant fusion de #16986). Ce magasin
 * parle donc au client natif, sans repli : une panne LÈVE, le geste rend `UNAVAILABLE` et
 * le client réessaie.
 *
 * Les trois gestes qui décident de ce qui est courant sont atomiques (scripts Lua) :
 * prendre le pointeur sous condition de génération en rendant la session remplacée,
 * écrire une position sous condition que sa session soit courante, et arrêter en avançant
 * la génération. Les clés d'un compte partagent une étiquette de hachage `{<id>}`.
 *
 * Une session que la prise remplace ou que l'arrêt éteint entre, dans le MÊME script, dans
 * l'ensemble « à retirer » : si le retrait échoue ensuite, un nouvel essai le retrouve, et
 * ceux qui la voyaient reçoivent quand même leur fin. Chaque session tient aussi l'ensemble
 * de ceux qu'elle a servis (empreintes, jamais d'identifiant en clair) : la fin ne part
 * que vers eux.
 */
import type Redis from 'ioredis';

type PointerKeys = { readonly generation: string; readonly pointer: string; readonly retiring: string };

export type SharedLocationKv = {
  get(key: string): Promise<string | null>;
  /** Une lecture groupée, dans l'ordre des clés. */
  mget(keys: readonly string[]): Promise<readonly (string | null)[]>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  del(key: string): Promise<void>;
  /** Pose un terme à une clé existante, sans toucher sa valeur. */
  expire(key: string, ttlSeconds: number): Promise<void>;
  /**
   * Pose `session` comme pointeur si la génération vaut `generation` — et, quand `expected` est donné, si le pointeur
   * désigne encore `expected` (`null` : aucun pointeur) ; rend la session REMPLACÉE (aussi rangée « à retirer »).
   * `moved` : la génération tenait, c'est le pointeur qui avait bougé.
   * Avec `expectedState` (#19288), l'état rangé de la session `expected` doit aussi valoir exactement `value` :
   * une position écrite sur elle entre la lecture et la prise rend `moved`, et rien n'est pris.
   */
  claim(
    keys: PointerKeys,
    args: {
      readonly generation: string;
      readonly session: string;
      readonly ttlSeconds: number;
      readonly expected?: string | null;
      readonly expectedState?: { readonly key: string; readonly value: string };
    },
  ): Promise<{ readonly claimed: boolean; readonly displaced: string | null; readonly moved?: boolean }>;
  /** Écrit `value` sous `state` si le pointeur désigne encore `session`. */
  setIfCurrent(keys: { readonly pointer: string; readonly state: string }, args: { readonly session: string; readonly value: string; readonly ttlSeconds: number }): Promise<boolean>;
  /** Avance la génération, efface le pointeur, et rend la session qu'il désignait (aussi rangée « à retirer »). */
  advance(keys: PointerKeys): Promise<string | null>;
  /** Les sessions à retirer, puis le retrait d'une session de cet ensemble. */
  retiring(key: string): Promise<readonly string[]>;
  retired(key: string, session: string): Promise<void>;
  /** L'ensemble de ceux qu'une session a servis. */
  markSeen(key: string, members: readonly string[], ttlSeconds: number): Promise<void>;
  seenAmong(key: string, members: readonly string[]): Promise<readonly boolean[]>;
  unmarkSeen(key: string, members: readonly string[]): Promise<void>;
  /** Tous les membres d'un ensemble. */
  members(key: string): Promise<readonly string[]>;
  /**
   * Un ensemble TRIÉ par instant : chaque membre prend son `at` pour note s'il dépasse la sienne,
   * ceux notés avant `keptFrom` sortent, et la clé prend `ttlSeconds` — tout en un bloc.
   */
  hold(key: string, entries: readonly { readonly member: string; readonly at: number }[], args: { readonly keptFrom: number; readonly ttlSeconds: number }): Promise<void>;
  /** La note de chaque membre, `null` pour un absent. */
  heldAt(key: string, members: readonly string[]): Promise<readonly (number | null)[]>;
  /** Retire des membres d'un ensemble trié. */
  unhold(key: string, members: readonly string[]): Promise<void>;
  /**
   * La COMPARAISON-ÉCRITURE (#25016) : si la valeur rangée vaut exactement `expected` (`null` : clé absente),
   * range `next` (ou efface la clé si `next` vaut `null`) et rend `true` ; sinon ne touche à rien et rend `false`.
   * Avec `barredBy` (#25076), une clé du même créneau dont la seule PRÉSENCE refuse l'écriture : la pierre tombale
   * qu'une purge pose avant d'effacer.
   */
  swap(
    key: string,
    expected: string | null,
    next: { readonly value: string; readonly ttlSeconds: number } | null,
    options?: { readonly barredBy?: string },
  ): Promise<boolean>;
};

const CLAIM = `
local current = redis.call('GET', KEYS[1]) or '0'
if current ~= ARGV[1] then return {0, ''} end
local displaced = redis.call('GET', KEYS[2]) or ''
if ARGV[5] == '1' and displaced ~= ARGV[6] then return {0, '', 1} end
if ARGV[7] == '1' and (redis.call('GET', KEYS[4]) or '') ~= ARGV[8] then return {0, '', 1} end
redis.call('SET', KEYS[2], ARGV[2], 'EX', ARGV[3])
if displaced ~= '' then
  redis.call('SADD', KEYS[3], displaced)
  redis.call('EXPIRE', KEYS[3], ARGV[4])
end
return {1, displaced}`;

const SET_IF_CURRENT = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[2], ARGV[2], 'EX', ARGV[3])
return 1`;

const ADVANCE = `
redis.call('INCR', KEYS[1])
local previous = redis.call('GET', KEYS[2]) or ''
redis.call('DEL', KEYS[2])
if previous ~= '' then
  redis.call('SADD', KEYS[3], previous)
  redis.call('EXPIRE', KEYS[3], ARGV[1])
end
return previous`;

const SWAP = `
if KEYS[2] and redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
local current = redis.call('GET', KEYS[1])
if ARGV[1] == '1' then
  if current ~= ARGV[2] then return 0 end
elseif current then
  return 0
end
if ARGV[3] == '1' then
  redis.call('SET', KEYS[1], ARGV[4], 'EX', ARGV[5])
else
  redis.call('DEL', KEYS[1])
end
return 1`;

/** Le plus long partage (8 h) : une session à retirer n'a plus rien à dire au-delà. */
export const RETIRING_TTL_SECONDS = 8 * 3600;

const orNull = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null);

export function redisSharedLocationKv(redis: Redis): SharedLocationKv {
  return {
    get: (key) => redis.get(key),
    mget: async (keys) => (keys.length === 0 ? [] : redis.mget(...keys)),
    set: async (key, value, ttlSeconds) => {
      await redis.set(key, value, 'EX', ttlSeconds);
    },
    del: async (key) => {
      await redis.del(key);
    },
    expire: async (key, ttlSeconds) => {
      await redis.expire(key, ttlSeconds);
    },
    claim: async (keys, args) => {
      const expecting = args.expected === undefined ? ['0', ''] : ['1', args.expected ?? ''];
      const state = args.expectedState;
      const stateKeys = state ? [state.key] : [];
      const stateArgs = state ? ['1', state.value] : ['0', ''];
      const [claimed, displaced, moved] = (await redis.eval(CLAIM, 3 + stateKeys.length, keys.generation, keys.pointer, keys.retiring, ...stateKeys, args.generation, args.session, String(args.ttlSeconds), String(RETIRING_TTL_SECONDS), ...expecting, ...stateArgs)) as [number, string, number?];
      return { claimed: claimed === 1, displaced: orNull(displaced), ...(moved === 1 ? { moved: true } : {}) };
    },
    setIfCurrent: async (keys, args) =>
      (await redis.eval(SET_IF_CURRENT, 2, keys.pointer, keys.state, args.session, args.value, String(args.ttlSeconds))) === 1,
    advance: async (keys) => orNull(await redis.eval(ADVANCE, 3, keys.generation, keys.pointer, keys.retiring, String(RETIRING_TTL_SECONDS))),
    retiring: (key) => redis.smembers(key),
    retired: async (key, session) => {
      await redis.srem(key, session);
    },
    markSeen: async (key, members, ttlSeconds) => {
      if (members.length === 0) return;
      const result = await redis.multi().sadd(key, ...members).expire(key, ttlSeconds).exec();
      const failure = result?.find(([error]) => error !== null)?.[0];
      if (!result || failure) throw failure ?? new Error('shared location seen set not written');
    },
    seenAmong: async (key, members) => {
      if (members.length === 0) return [];
      const flags = await redis.smismember(key, ...members);
      return flags.map((flag) => flag === 1);
    },
    unmarkSeen: async (key, members) => {
      if (members.length > 0) await redis.srem(key, ...members);
    },
    members: (key) => redis.smembers(key),
    hold: async (key, entries, args) => {
      if (entries.length === 0) return;
      const scored = entries.flatMap((entry) => [entry.at, entry.member]);
      const result = await redis.multi().zadd(key, 'GT', ...scored).zremrangebyscore(key, '-inf', `(${args.keptFrom}`).expire(key, args.ttlSeconds).exec();
      const failure = result?.find(([error]) => error !== null)?.[0];
      if (!result || failure) throw failure ?? new Error('shared location held set not written');
    },
    heldAt: async (key, members) => {
      if (members.length === 0) return [];
      const scores = await redis.zmscore(key, ...members);
      return scores.map((score) => (score === null ? null : Number(score)));
    },
    unhold: async (key, members) => {
      if (members.length > 0) await redis.zrem(key, ...members);
    },
    swap: async (key, expected, next, options) => {
      const expecting = expected === null ? ['0', ''] : ['1', expected];
      const writing = next === null ? ['0', '', '0'] : ['1', next.value, String(next.ttlSeconds)];
      const keys = options?.barredBy === undefined ? [key] : [key, options.barredBy];
      return (await redis.eval(SWAP, keys.length, ...keys, ...expecting, ...writing)) === 1;
    },
  };
}

/** Sans Redis, le partage est indisponible : aucune donnée ne se range ailleurs. */
export const UNAVAILABLE_SHARED_LOCATION_KV: SharedLocationKv = {
  get: () => Promise.reject(new Error('shared location store unavailable')),
  mget: () => Promise.reject(new Error('shared location store unavailable')),
  set: () => Promise.reject(new Error('shared location store unavailable')),
  del: () => Promise.reject(new Error('shared location store unavailable')),
  expire: () => Promise.reject(new Error('shared location store unavailable')),
  claim: () => Promise.reject(new Error('shared location store unavailable')),
  setIfCurrent: () => Promise.reject(new Error('shared location store unavailable')),
  advance: () => Promise.reject(new Error('shared location store unavailable')),
  retiring: () => Promise.reject(new Error('shared location store unavailable')),
  retired: () => Promise.reject(new Error('shared location store unavailable')),
  markSeen: () => Promise.reject(new Error('shared location store unavailable')),
  seenAmong: () => Promise.reject(new Error('shared location store unavailable')),
  unmarkSeen: () => Promise.reject(new Error('shared location store unavailable')),
  members: () => Promise.reject(new Error('shared location store unavailable')),
  hold: () => Promise.reject(new Error('shared location store unavailable')),
  heldAt: () => Promise.reject(new Error('shared location store unavailable')),
  unhold: () => Promise.reject(new Error('shared location store unavailable')),
  swap: () => Promise.reject(new Error('shared location store unavailable')),
};
