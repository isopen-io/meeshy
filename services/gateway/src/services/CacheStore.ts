import Redis from 'ioredis';
import { enhancedLogger } from '../utils/logger-enhanced';
import { CircuitBreakerFactory, circuitBreakerManager, CircuitState } from '../utils/circuitBreaker';
import { readEventLoopLag, startEventLoopLagMonitor } from '../utils/eventLoopLag';
import { guardedInterval } from '../utils/guarded-timer';

const logger = enhancedLogger.child({ module: 'CacheStore' });

interface MemoryCacheEntry {
  value: string;
  expiresAt: number;
  lock: boolean;
}

export type CacheStore = {
  get(key: string): Promise<string | null>;
  /**
   * La lecture d'une clé qui DÉCIDE (un verrou, #21064) : la valeur de Redis, sinon un VERROU que la mémoire du
   * processus a pris par `setnx` pendant une panne et qui vit encore (#21504) — jamais une valeur posée par `set`,
   * que Redis revenu ne connaît pas ; LÈVE quand Redis est configuré et n'a pas répondu — échec, délai ou
   * disjoncteur OUVERT, dont le repli rend `null` sans rien demander —, là où `get` répondrait « absent ».
   */
  getStrict(key: string): Promise<string | null>;
  /**
   * La lecture d'une clé PARTAGÉE (une coupure, #14491) : la valeur de Redis, sinon — Redis ayant RÉPONDU
   * absent — la copie mémoire du processus, une coupure écrite en strict pendant une panne (#18033) ; LÈVE
   * quand Redis est configuré et n'a pas répondu — échec, délai ou disjoncteur OUVERT —, là où `get` se
   * replierait en mémoire sur l'échec et `getStrict` ne rendrait en mémoire que les verrous. Sans Redis
   * configuré, la mémoire fait foi.
   */
  getShared(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  /**
   * L'écriture d'une clé que les AUTRES passerelles doivent lire (une coupure, #18033) : écrite dans Redis, ou
   * REJETÉE quand Redis est configuré et ne l'a pas prise — échec, délai ou disjoncteur ouvert —, là où `set` se
   * replierait en silence sur la mémoire de ce seul processus. La copie mémoire est gardée malgré le rejet : ce
   * processus voit la clé, et le retour de Redis la recopie (#21670). Sans Redis configuré, la mémoire fait foi.
   */
  setStrict(key: string, value: string, ttlSeconds?: number): Promise<void>;
  del(key: string): Promise<void>;
  /**
   * L'effacement d'une clé que les AUTRES passerelles doivent voir disparaître (l'état d'un Bring, #14470) :
   * effacée dans Redis, ou REJETÉE quand Redis est configuré et ne l'a pas prise — échec, délai ou disjoncteur
   * ouvert —, là où `del` avalerait l'échec et effacerait la copie locale. La copie mémoire n'est effacée qu'après
   * un effacement prouvé dans Redis : en échec, elle est conservée. Sans Redis configuré, la mémoire fait foi.
   */
  delStrict(key: string): Promise<void>;
  keys(pattern: string): Promise<string[]>;
  setnx(key: string, value: string, ttlSeconds?: number): Promise<boolean>;
  /**
   * Un `SET NX` que REDIS seul arbitre (#14469) : vrai si Redis a pris la clé, faux s'il la tenait déjà ; LÈVE
   * quand Redis est configuré et n'a pas répondu, là où `setnx` se replierait sur la mémoire de ce seul
   * processus et rendrait « pris » — deux passerelles croiraient alors, chacune, avoir gagné. Aucune copie
   * mémoire n'est posée. Sans Redis configuré, la mémoire fait foi (un seul processus).
   */
  setnxStrict(key: string, value: string, ttlSeconds: number): Promise<boolean>;
  /**
   * Pose `value` et rend l'ANCIENNE valeur d'un seul geste (`SET … GET`, #23346) : deux écrivains concurrents ne
   * lisent jamais la même ancienne valeur. LÈVE quand Redis est configuré et n'a pas répondu ; aucune copie mémoire.
   */
  swapStrict(key: string, value: string, ttlSeconds: number): Promise<string | null>;
  /**
   * Fait passer la clé de `from` à `to` si et seulement si elle vaut `from` (#23346) : vrai si le passage a eu lieu.
   * Atomique sur Redis ; LÈVE quand Redis est configuré et n'a pas répondu ; aucune copie mémoire.
   */
  advanceStrict(key: string, from: string, to: string, ttlSeconds: number): Promise<boolean>;
  /**
   * Supprime la clé si et seulement si elle vaut `value` (#26845) : vrai si elle a été supprimée. Qui rend un verrou
   * expiré ne retire pas celui du suivant. Atomique sur Redis ; LÈVE quand Redis est configuré et n'a pas répondu.
   */
  delIfStrict(key: string, value: string): Promise<boolean>;
  /**
   * Comme `swapStrict`, sauf si l'ancienne valeur est l'une de `keep` (#24876) : elle reste alors écrite, et c'est elle
   * qui est rendue. Une décision déjà prise sur la clé n'est jamais réécrite par qui la perd. Atomique sur Redis ; LÈVE
   * quand Redis est configuré et n'a pas répondu ; aucune copie mémoire.
   */
  swapUnlessStrict(key: string, value: string, keep: readonly string[], ttlSeconds: number): Promise<string | null>;
  expire(key: string, seconds: number): Promise<boolean>;
  publish(channel: string, message: string): Promise<number>;
  info(section?: string): Promise<string>;
  isAvailable(): boolean;
  close(): Promise<void>;
  getNativeClient(): Redis | null;
};

const SWAP_UNLESS_LUA = "local old = redis.call('GET', KEYS[1]) for i = 3, #ARGV do if old == ARGV[i] then return old end end redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2]) return old";
const DEL_IF_LUA = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0";
const ADVANCE_LUA = "if redis.call('GET', KEYS[1]) == ARGV[1] then redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3]) return 1 end return 0";

const REDIS_RECONNECT_STEP_MS = 250;
const REDIS_RECONNECT_CAP_MS = 5000;
const REDIS_RECONNECT_WARN_AFTER = 4;

/**
 * L'attente avant la tentative `times` de reconnexion à Redis (#21442) : elle s'allonge puis se plafonne, et ne rend
 * jamais `null`. Un `null` fait abandonner ioredis pour de bon : la passerelle restait sur sa mémoire jusqu'au
 * redémarrage, sans verrous, registres ni budgets partagés, même une fois Redis revenu.
 */
export function redisReconnectDelay(times: number): number {
  return Math.min(Math.max(times, 1) * REDIS_RECONNECT_STEP_MS, REDIS_RECONNECT_CAP_MS);
}

const REDIS_CONNECTION_ERROR_CODES = ['ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH'];

/**
 * Une erreur que la reconnexion de `redisReconnectDelay` traite déjà (#21442, #21503) : la journaliser à chaque
 * tentative noierait les journaux pendant toute la coupure.
 */
export function isRedisConnectionError(error: Error): boolean {
  return REDIS_CONNECTION_ERROR_CODES.some((code) => error.message.includes(code));
}

export class RedisCacheStore implements CacheStore {
  private redis: Redis | null = null;
  private memoryCache: Map<string, MemoryCacheEntry> = new Map();
  private cleanupInterval: NodeJS.Timeout | null = null;
  private circuitBreaker = CircuitBreakerFactory.createRedisBreaker(() => this.redisDiagnostics());

  constructor(redisUrl?: string) {
    startEventLoopLagMonitor();
    const url = redisUrl ?? process.env.REDIS_URL;

    if (url) {
      this.initializeRedis(url);
    }

    this.startMemoryCacheCleanup();
    circuitBreakerManager.register('cacheStore', this.circuitBreaker);
  }

  private initializeRedis(url: string): void {
    try {
      this.redis = new Redis(url, {
        retryStrategy: (times: number) => {
          if (times === REDIS_RECONNECT_WARN_AFTER) {
            logger.warn('Redis unreachable, serving from memory cache while reconnecting');
          }
          return redisReconnectDelay(times);
        },
        maxRetriesPerRequest: 1,
        commandTimeout: 2000,
        lazyConnect: true,
        enableOfflineQueue: false,
      });

      this.redis.on('ready', () => {
        logger.info('Redis ready');
        if (this.circuitBreaker.getStats().state !== CircuitState.CLOSED) this.circuitBreaker.reset();
        this.replayMemoryIntoRedis().catch((error: Error) => logger.warn('Redis back: memory copy failed', { error: error.message }));
      });

      this.redis.on('error', (error) => {
        if (!isRedisConnectionError(error)) {
          logger.warn('Redis error', { error: error.message });
        }
      });

      this.redis.connect().catch(() => {
        logger.warn('Redis connection failed, using memory cache');
      });
    } catch {
      logger.warn('Redis initialization failed, using memory cache');
      this.redis = null;
    }
  }

  /**
   * Ce que porte une ligne d'échec Redis (#8272) : un délai dépassé avec une
   * file de commandes pleine et une boucle fluide accuse la connexion ; une
   * boucle en retard accuse le processus, pas Redis.
   */
  private redisDiagnostics(): Record<string, unknown> {
    return {
      redisStatus: this.redis?.status ?? 'absent',
      commandQueueLength: this.redis?.commandQueue.length ?? 0,
      eventLoopLag: readEventLoopLag(),
    };
  }

  private startMemoryCacheCleanup(): void {
    this.cleanupInterval = guardedInterval({ name: 'cache-store-memory-purge', everyMs: 60000, logger, run: () => {
      const now = Date.now();
      for (const [key, entry] of this.memoryCache.entries()) {
        if (entry.expiresAt < now) {
          this.memoryCache.delete(key);
        }
      }
    } });
    this.cleanupInterval.unref?.();
  }

  private getMemory(key: string): string | null {
    return this.liveMemory(key)?.value ?? null;
  }

  private liveMemory(key: string): MemoryCacheEntry | null {
    const entry = this.memoryCache.get(key);
    if (!entry) return null;

    if (entry.expiresAt <= Date.now()) {
      this.memoryCache.delete(key);
      return null;
    }

    return entry;
  }

  private setMemory(key: string, value: string, options: { ttlSeconds?: number; lock: boolean }): void {
    this.memoryCache.set(key, {
      value,
      expiresAt: Date.now() + (options.ttlSeconds ? options.ttlSeconds * 1000 : 3600000),
      lock: options.lock,
    });
  }

  /**
   * Au retour de Redis, ce qui a été pris en mémoire pendant la coupure repasse dans Redis (#21670) : un limiteur
   * ou un dédoublonnage pris par `setnx` sans Redis protège alors aussi l'autre passerelle, et le même processus
   * après un redémarrage, au lieu de laisser repartir le même envoi depuis un Redis revenu vide. Chaque clé part
   * avec son échéance RESTANTE et en `NX` : une clé qu'une autre passerelle a posée entre-temps n'est jamais
   * remplacée : un VERROU refusé reste alors en mémoire, si bien que le verrou local reste pris, mais une VALEUR
   * refusée est oubliée (#21504) — Redis en a une que toutes les passerelles lisent, et la copie locale
   * ressusciterait le jour où l'autre la retire. Une copie recopiée est effacée de la mémoire, Redis redevenant la
   * seule source.
   */
  private async replayMemoryIntoRedis(): Promise<void> {
    const redis = this.redis;
    if (!redis) return;
    const outcomes = await Promise.all(
      [...this.memoryCache.entries()].map(async ([key, entry]) => {
        const remainingMs = entry.expiresAt - Date.now();
        if (remainingMs <= 0) return this.forgetMemory(key, entry) && false;
        try {
          const written = await redis.set(key, entry.value, 'PX', remainingMs, 'NX');
          if (written !== 'OK' && entry.lock) return false;
          return this.forgetMemory(key, entry) && written === 'OK';
        } catch {
          return false;
        }
      }),
    );
    const replayed = outcomes.filter(Boolean).length;
    if (replayed > 0) logger.info('Redis back: memory keys copied into Redis', { replayed });
  }

  private forgetMemory(key: string, entry: MemoryCacheEntry): boolean {
    if (this.memoryCache.get(key) !== entry) return false;
    this.memoryCache.delete(key);
    return true;
  }

  /**
   * Une commande Redis sous le disjoncteur, qui LÈVE quand le disjoncteur est ouvert (#21502) : son repli rend
   * `null` sans rien demander à Redis, et chaque méthode du store, qui ne repliait sur la mémoire que dans son
   * `catch`, perdait alors ses écritures et ses verrous pour la durée de la coupure.
   */
  private async viaRedis<T>(redis: Redis, command: (client: Redis) => Promise<T>, what = 'command not sent'): Promise<T> {
    let asked = false;
    const result = await this.circuitBreaker.execute(() => {
      asked = true;
      return command(redis);
    });
    if (!asked) throw new Error(`Redis circuit open: ${what}`);
    return result;
  }

  /**
   * Redis d'abord, puis la mémoire du processus (#21502) : une clé posée pendant une coupure (un verrou, un sel)
   * se relit au retour de Redis tant qu'il ne la connaît pas, si bien que `get` et `setnx` disent la même chose et
   * qu'un verrou pris en mémoire se libère par « get === jeton puis del ». Une écriture réussie dans Redis efface
   * la copie mémoire (`set`) : la coupure suivante ne ressert jamais une valeur plus ancienne que Redis.
   */
  async get(key: string): Promise<string | null> {
    if (this.redis) {
      try {
        const value = await this.viaRedis(this.redis, (client) => client.get(key));
        return value ?? this.getMemory(key);
      } catch {
        // fall through to memory
      }
    }
    return this.getMemory(key);
  }

  async getStrict(key: string): Promise<string | null> {
    if (!this.redis) return this.getMemory(key);
    const value = await this.viaRedis(this.redis, (client) => client.get(key), `${key} not read`);
    if (value !== null) return value;
    const entry = this.liveMemory(key);
    return entry?.lock ? entry.value : null;
  }

  async getShared(key: string): Promise<string | null> {
    if (!this.redis) return this.getMemory(key);
    const value = await this.viaRedis(this.redis, (client) => client.get(key), `${key} not read`);
    return value ?? this.getMemory(key);
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (this.redis) {
      try {
        await this.viaRedis(this.redis, (client) =>
          ttlSeconds ? client.set(key, value, 'EX', ttlSeconds) : client.set(key, value),
        );
        this.memoryCache.delete(key);
        return;
      } catch {
        // fall through to memory
      }
    }
    this.setMemory(key, value, { ttlSeconds, lock: false });
  }

  async setStrict(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (!this.redis) return this.setMemory(key, value, { ttlSeconds, lock: false });
    try {
      await this.viaRedis(
        this.redis,
        (client) => (ttlSeconds ? client.set(key, value, 'EX', ttlSeconds) : client.set(key, value)),
        `${key} not written`,
      );
      this.memoryCache.delete(key);
    } catch (error) {
      this.setMemory(key, value, { ttlSeconds, lock: false });
      throw error;
    }
  }

  async del(key: string): Promise<void> {
    this.memoryCache.delete(key);
    if (this.redis) {
      try {
        await this.viaRedis(this.redis, (client) => client.del(key));
        return;
      } catch {
        // fall through to memory
      }
    }
  }

  async delStrict(key: string): Promise<void> {
    if (!this.redis) {
      this.memoryCache.delete(key);
      return;
    }
    await this.viaRedis(this.redis, (client) => client.del(key), `${key} not deleted`);
    this.memoryCache.delete(key);
  }

  async keys(pattern: string): Promise<string[]> {
    if (this.redis) {
      try {
        const result = await this.viaRedis(this.redis, (client) => client.keys(pattern));
        return result as string[];
      } catch {
        // fall through to memory
      }
    }

    const regex = new RegExp('^' + pattern.replace(/\*/g, '.*') + '$');
    const matching: string[] = [];
    for (const key of this.memoryCache.keys()) {
      if (regex.test(key)) {
        matching.push(key);
      }
    }
    return matching;
  }

  /**
   * Une clé prise en mémoire pendant une panne reste prise au retour de Redis (#21442) : sans cette garde, le même
   * processus détiendrait deux fois le verrou, une fois en mémoire et une fois dans Redis, jusqu'à l'expiration.
   */
  async setnx(key: string, value: string, ttlSeconds?: number): Promise<boolean> {
    if (this.getMemory(key) !== null) return false;
    if (this.redis) {
      try {
        if (ttlSeconds) {
          const result = await this.viaRedis(this.redis, (client) => client.set(key, value, 'EX', ttlSeconds, 'NX'));
          return result === 'OK';
        }
        const result = await this.viaRedis(this.redis, (client) => client.setnx(key, value));
        return result === 1;
      } catch {
        // fall through to memory
      }
    }

    this.setMemory(key, value, { ttlSeconds, lock: true });
    return true;
  }

  async setnxStrict(key: string, value: string, ttlSeconds: number): Promise<boolean> {
    if (!this.redis) return this.setnx(key, value, ttlSeconds);
    const result = await this.viaRedis(
      this.redis,
      (client) => client.set(key, value, 'EX', ttlSeconds, 'NX'),
      `${key} not claimed`,
    );
    return result === 'OK';
  }

  async swapStrict(key: string, value: string, ttlSeconds: number): Promise<string | null> {
    if (!this.redis) {
      const previous = this.getMemory(key);
      this.setMemory(key, value, { ttlSeconds, lock: false });
      return previous;
    }
    return this.viaRedis(
      this.redis,
      (client) => client.call('SET', key, value, 'EX', String(ttlSeconds), 'GET') as Promise<string | null>,
      `${key} not swapped`,
    );
  }

  async swapUnlessStrict(key: string, value: string, keep: readonly string[], ttlSeconds: number): Promise<string | null> {
    if (!this.redis) {
      const previous = this.getMemory(key);
      if (previous !== null && keep.includes(previous)) return previous;
      this.setMemory(key, value, { ttlSeconds, lock: false });
      return previous;
    }
    const previous = await this.viaRedis(
      this.redis,
      (client) => client.eval(SWAP_UNLESS_LUA, 1, key, value, String(ttlSeconds), ...keep) as Promise<string | null>,
      `${key} not swapped`,
    );
    return previous ?? null;
  }

  async advanceStrict(key: string, from: string, to: string, ttlSeconds: number): Promise<boolean> {
    if (!this.redis) {
      if (this.getMemory(key) !== from) return false;
      this.setMemory(key, to, { ttlSeconds, lock: false });
      return true;
    }
    const moved = await this.viaRedis(
      this.redis,
      (client) => client.eval(ADVANCE_LUA, 1, key, from, to, String(ttlSeconds)) as Promise<number>,
      `${key} not advanced`,
    );
    return moved === 1;
  }

  async delIfStrict(key: string, value: string): Promise<boolean> {
    if (!this.redis) return this.getMemory(key) === value && this.memoryCache.delete(key);
    const deleted = await this.viaRedis(
      this.redis,
      (client) => client.eval(DEL_IF_LUA, 1, key, value) as Promise<number>,
      `${key} not released`,
    );
    return deleted === 1;
  }

  async expire(key: string, seconds: number): Promise<boolean> {
    if (this.redis) {
      try {
        const result = await this.viaRedis(this.redis, (client) => client.expire(key, seconds));
        if (result === 1) return true;
      } catch {
        // fall through to memory
      }
    }

    const entry = this.memoryCache.get(key);
    if (!entry) return false;

    this.memoryCache.set(key, { ...entry, expiresAt: Date.now() + seconds * 1000 });
    return true;
  }

  async publish(channel: string, message: string): Promise<number> {
    if (this.redis) {
      try {
        return await this.viaRedis(this.redis, (client) => client.publish(channel, message));
      } catch {
        return 0;
      }
    }
    return 0;
  }

  async info(section?: string): Promise<string> {
    if (this.redis) {
      try {
        const result = await this.viaRedis(this.redis, (client) => client.info(section));
        return result as string;
      } catch {
        // fall through to simulated info
      }
    }

    return `# Memory\nused_memory_human:${(this.memoryCache.size * 100 / 1024).toFixed(2)}KB\n# Keyspace\ndb0:keys=${this.memoryCache.size}`;
  }

  isAvailable(): boolean {
    return this.redis !== null && this.circuitBreaker.getStats().state !== CircuitState.OPEN;
  }

  async close(): Promise<void> {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }

    if (this.redis) {
      try {
        this.redis.disconnect();
      } catch {
        // ignore disconnect errors
      }
      this.redis = null;
    }

    this.memoryCache.clear();
    logger.info('CacheStore closed');
  }

  getNativeClient(): Redis | null {
    return this.redis;
  }
}

let sharedInstance: CacheStore | null = null;

export function getCacheStore(): CacheStore {
  if (!sharedInstance) {
    sharedInstance = new RedisCacheStore();
  }
  return sharedInstance;
}

export function resetCacheStore(): void {
  if (sharedInstance) {
    sharedInstance.close();
    sharedInstance = null;
  }
}
