/**
 * Distributed Rate Limiter
 *
 * Implements rate limiting with Redis (distributed) or in-memory fallback
 * Prevents abuse and DOS attacks on notification endpoints
 *
 * Features:
 * - Per-user rate limiting (100 req/min)
 * - Per-IP rate limiting (1000 req/min global)
 * - Redis-backed for distributed systems
 * - In-memory fallback when Redis unavailable
 * - **Fenêtre FIXE**, pas glissante : `increment` pose la durée de vie une
 *   SEULE fois (au premier jeton, ou si la clé n'en avait pas), et ne la
 *   repousse jamais — un débit refusé ne prolonge donc rien. Conséquence à
 *   connaître : en consommant son quota à la FIN d'une fenêtre puis à nouveau
 *   au DÉBUT de la suivante, un appelant obtient 2·`max` dans un intervalle
 *   bien plus court que la fenêtre. Ce fichier annonçait « Sliding window
 *   algorithm » depuis l'origine — faux des DEUX magasins, et une annonce
 *   fausse sur une borne d'abus coûte plus qu'une annonce absente.
 * - X-RateLimit-* headers in responses
 *
 * @module rate-limiter
 */

import type { FastifyRequest, FastifyReply } from 'fastify';
import type { Redis } from 'ioredis';
import { createHash } from 'crypto';
import { enhancedLogger } from './logger-enhanced.js';

const logger = enhancedLogger.child({ module: 'RateLimiter' });

/**
 * Vrai si l'adresse appartient au loopback ou à une plage privée.
 *
 * ATTENTION — cette fonction est juste ; c'est son USAGE comme exemption de
 * limitation qui ne l'était pas. Le gateway tourne derrière Traefik sur un
 * réseau Docker bridge : `request.ip` vaut une adresse `172.16.0.0/12` pour
 * TOUS les appelants, un attaquant compris. Exempter « les adresses locales »
 * y désactive donc la limitation pour tout le monde — c'est exactement ce qui
 * s'était produit (cf. `middleware()` ci-dessous et #4137).
 *
 * Ne JAMAIS s'en servir pour accorder une faveur de sécurité. Une exemption
 * de développement se déclare explicitement (`RATE_LIMIT_DISABLED`), jamais
 * par la forme d'une adresse — sinon la production hérite en silence d'une
 * commodité de poste de travail.
 */
export function isLocalIp(ip: string): boolean {
  if (!ip) return false;
  const normalized = ip.replace(/^::ffff:/, '');
  return (
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized === 'localhost' ||
    normalized.startsWith('192.168.') ||
    normalized.startsWith('10.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(normalized)
  );
}

/**
 * Unique échappatoire à la limitation de débit : une DÉCLARATION explicite,
 * lue à chaque appel (et non figée au chargement du module, pour rester
 * pilotable en test sans réimporter).
 *
 * Elle est volontairement pénible à activer par accident : il faut poser
 * `RATE_LIMIT_DISABLED=true`, et jamais en production — le témoin ci-dessous
 * refuse la combinaison. Aucune adresse IP, aucun en-tête, aucune forme de
 * requête ne doit plus ouvrir cette porte.
 */
export function rateLimitDisabled(): boolean {
  if (process.env.RATE_LIMIT_DISABLED !== 'true') return false;
  if (process.env.NODE_ENV === 'production') {
    logger.error(
      'RATE_LIMIT_DISABLED est posé en production — ignoré. La limitation reste active.'
    );
    return false;
  }
  return true;
}

export interface RateLimiterConfig {
  /**
   * Maximum requests allowed in the window
   */
  max: number;

  /**
   * Time window in milliseconds
   */
  windowMs: number;

  /**
   * Unique identifier for this rate limiter
   */
  keyPrefix: string;

  /**
   * Error message when limit exceeded
   */
  message?: string;

  /**
   * Skip rate limiting for certain conditions
   */
  skip?: (request: FastifyRequest) => boolean | Promise<boolean>;

  /**
   * Custom key generator
   */
  keyGenerator?: (request: FastifyRequest) => string;
}

export interface RateLimitInfo {
  limit: number;
  remaining: number;
  reset: number; // Timestamp when window resets
  retryAfter?: number; // Seconds until next allowed request
}

/**
 * In-memory store for rate limiting (fallback when Redis unavailable)
 */
class MemoryStore {
  private store = new Map<string, { count: number; resetAt: number }>();

  async increment(key: string, windowMs: number, amount = 1): Promise<{ count: number; resetAt: number }> {
    const now = Date.now();
    const existing = this.store.get(key);

    // Un INSTANTANÉ, comme le rend Redis : rendre l'objet vivant laissait un
    // appelant lire le compte d'un débit concurrent posé après le sien (#14105).
    if (existing && existing.resetAt > now) {
      existing.count += amount;
      return { ...existing };
    }

    const resetAt = now + windowMs;
    const record = { count: amount, resetAt };
    this.store.set(key, record);

    // Cleanup old entries periodically (prevent memory leak)
    this.cleanup();

    return { ...record };
  }

  /**
   * Le compte COURANT, sans rien débiter (#21078).
   *
   * `increment(key, …, 0)` n'en est pas un substitut : sur une clé absente,
   * `INCRBY key 0` la CRÉE à zéro, et `RedisStore` lui pose alors une durée de
   * vie — une question qui ouvre une fenêtre. Une entrée périmée vaut zéro,
   * jamais le compte mort qu'elle porte encore.
   */
  async peek(key: string): Promise<{ count: number; resetAt: number }> {
    const now = Date.now();
    const existing = this.store.get(key);
    if (existing && existing.resetAt > now) return { ...existing };
    return { count: 0, resetAt: now };
  }

  private cleanup() {
    const now = Date.now();
    for (const [key, value] of this.store.entries()) {
      if (value.resetAt < now) {
        this.store.delete(key);
      }
    }
  }

  async reset(key: string): Promise<void> {
    this.store.delete(key);
  }

  /**
   * Rend une tentative — jamais sous zéro, et jamais sur une fenêtre EXPIRÉE.
   *
   * Rembourser une fenêtre morte reviendrait à en ouvrir une neuve à -1, donc
   * à offrir une tentative de plus au tour suivant : un remboursement doit
   * annuler un décompte, pas en créditer un.
   */
  async decrement(key: string, amount = 1): Promise<void> {
    const existing = this.store.get(key);
    if (!existing || existing.resetAt <= Date.now()) return;
    existing.count = Math.max(0, existing.count - amount);
  }
}

/**
 * Redis store for distributed rate limiting
 */
class RedisStore {
  constructor(private redis: Redis) {}

  async increment(key: string, windowMs: number, amount = 1): Promise<{ count: number; resetAt: number }> {
    const now = Date.now();
    const windowKey = `ratelimit:${key}`;

    const pipeline = this.redis.pipeline();
    if (amount === 1) pipeline.incr(windowKey);
    else pipeline.incrby(windowKey, amount);
    pipeline.pttl(windowKey);

    const results = await pipeline.exec();

    if (!results) {
      throw new Error('Redis pipeline failed');
    }

    // Audit du delta de #19080, D3 — un Redis joignable répond une erreur PAR
    // COMMANDE (LOADING, READONLY, OOM) sans faire lever `exec()`. Un compte
    // absent n'est pas « sous le plafond » : c'est une panne du magasin.
    const replyError = results.find(([error]) => error)?.[0];
    if (replyError) throw replyError;
    const count = results[0]?.[1];
    const ttl = results[1]?.[1];
    if (typeof count !== 'number' || typeof ttl !== 'number') {
      throw new Error('Redis pipeline returned no count');
    }

    // LA DURÉE DE VIE SE POSE SUR UNE CLÉ QUI N'EN A PAS — ET SUR RIEN D'AUTRE (#22204).
    //
    // La condition portait `count === amount || ttl === -1`, et sa première
    // moitié voulait dire « premier jeton, donc fenêtre neuve ». Elle est FAUSSE
    // dès qu'un rendu existe : `decrement` ramène le compte à zéro en GARDANT la
    // durée de vie (`KEEPTTL`, et c'est voulu), donc l'`INCR` suivant rend
    // `count === 1` sur une clé dont la fenêtre COURT ENCORE. Les deux branches
    // étaient alors vraies à la fois, et le défaut était double (mesuré sous un
    // vrai `redis-server`) :
    //
    // 1. `pexpire` RALLONGEAIT la fenêtre (58 796 ms restants → 60 000), ce que
    //    l'en-tête de ce fichier déclare impossible. Une fenêtre fixe qui se
    //    repousse à chaque retour au montant du débit est une fenêtre GLISSANTE
    //    par accident — et elle l'est dans le sens le plus coûteux : le quota se
    //    régénère PLUS TARD qu'annoncé. Sur `POST /auth/register`, dont un 400
    //    rend la tentative (#5216), chaque correction de saisie repoussait donc
    //    la fenêtre de cinq minutes : la punition de l'hésitation que #5216 a
    //    retirée, réintroduite une couche plus bas.
    // 2. `resetAt` restait calculé sur l'ANCIEN `ttl`, donc l'identité rendue à
    //    l'appelant ne décrivait pas la fenêtre qui venait d'être armée. Tout
    //    appelant qui la compare pour décider d'un rendu concluait « la fenêtre a
    //    roulé » et se taisait, perdant le jeton.
    //
    // `ttl < 0` est le seul discriminant honnête : `-1` dit « la clé existe sans
    // durée de vie » (ce que l'`INCR` d'une clé neuve vient de produire) et `-2`
    // « elle n'existe pas » — impossible après l'`INCR` du même pipeline, mais
    // l'armer plutôt que laisser une clé éternelle est le repli sûr.
    if (ttl < 0) {
      await this.redis.pexpire(windowKey, windowMs);
    }

    const resetAt = ttl > 0 ? now + ttl : now + windowMs;

    return { count, resetAt };
  }

  /**
   * Le compte COURANT, sans rien débiter (#21078). Cf. `MemoryStore.peek` pour
   * la raison de ne pas s'en remettre à un `increment` de coût nul.
   *
   * Une clé absente (`GET` nul) ou sans durée de vie vaut zéro : on ne rend
   * jamais un compte qu'on ne saurait pas situer dans une fenêtre.
   */
  async peek(key: string): Promise<{ count: number; resetAt: number }> {
    const now = Date.now();
    const windowKey = `ratelimit:${key}`;
    const [brut, ttl] = await Promise.all([this.redis.get(windowKey), this.redis.pttl(windowKey)]);
    const count = brut === null || brut === undefined ? 0 : Number(brut);
    if (!Number.isFinite(count) || ttl <= 0) return { count: 0, resetAt: now };
    return { count, resetAt: now + ttl };
  }

  async reset(key: string): Promise<void> {
    await this.redis.del(`ratelimit:${key}`);
  }

  /**
   * Rend une tentative — jamais sous zéro.
   *
   * `DECR` sur une clé ABSENTE la crée à -1 avec une durée de vie infinie :
   * la fenêtre suivante démarrerait sous zéro et n'expirerait jamais. On ne
   * décrémente donc que si la clé existe, et on remonte à zéro si un
   * remboursement en trop l'a fait passer sous la barre.
   */
  async decrement(key: string, amount = 1): Promise<void> {
    const windowKey = `ratelimit:${key}`;
    const existe = await this.redis.exists(windowKey);
    if (!existe) return;

    const restant = amount === 1 ? await this.redis.decr(windowKey) : await this.redis.decrby(windowKey, amount);
    if (restant < 0) await this.redis.set(windowKey, '0', 'KEEPTTL');
  }
}

/**
 * Rate Limiter class
 */
export class RateLimiter {
  private store: MemoryStore | RedisStore;
  private config: Required<RateLimiterConfig>;

  constructor(config: RateLimiterConfig, redis?: Redis) {
    this.store = redis ? new RedisStore(redis) : new MemoryStore();

    this.config = {
      message: 'Too many requests, please try again later',
      skip: () => false,
      keyGenerator: this.defaultKeyGenerator,
      ...config
    };
  }

  /**
   * Default key generator: uses userId or IP address
   */
  private defaultKeyGenerator(request: FastifyRequest): string {
    const user = request.user;
    const userId = user?.userId;

    if (userId) {
      return `user:${userId}`;
    }

    // Fallback to IP address
    const ip = request.ip || 'unknown';
    return `ip:${ip}`;
  }

  /**
   * Get rate limit info for a key
   */
  private async getRateLimitInfo(key: string, cost = 1): Promise<RateLimitInfo> {
    const fullKey = `${this.config.keyPrefix}:${key}`;
    const result = await this.store.increment(fullKey, this.config.windowMs, cost);

    const remaining = Math.max(0, this.config.max - result.count);
    const reset = Math.ceil(result.resetAt / 1000); // Convert to seconds

    const info: RateLimitInfo = {
      limit: this.config.max,
      remaining,
      reset
    };

    if (result.count > this.config.max) {
      info.retryAfter = Math.ceil((result.resetAt - Date.now()) / 1000);
    }

    return info;
  }

  /**
   * Fastify middleware for rate limiting
   */
  middleware() {
    return async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        if (rateLimitDisabled()) return;

        const shouldSkip = await this.config.skip(request);
        if (shouldSkip) {
          return;
        }

        // Generate key for this request
        const key = this.config.keyGenerator(request);
        const info = await this.getRateLimitInfo(key);

        // Add rate limit headers
        reply.header('X-RateLimit-Limit', info.limit.toString());
        reply.header('X-RateLimit-Remaining', info.remaining.toString());
        reply.header('X-RateLimit-Reset', info.reset.toString());

        // Check if limit exceeded
        if (info.retryAfter !== undefined) {
          reply.header('Retry-After', info.retryAfter.toString());

          return reply.status(429).send({
            success: false,
            message: this.config.message,
            error: 'RATE_LIMIT_EXCEEDED',
            retryAfter: info.retryAfter,
            limit: info.limit
          });
        }
      } catch (error) {
        // Log error but don't block request if rate limiter fails
        logger.error('Rate limiter error', error as Error);
        // Continue request processing
      }
    };
  }

  /**
   * Décompte PONDÉRÉ, hors middleware (#8104).
   *
   * Le middleware compte des REQUÊTES ; certaines portes doivent compter ce
   * qu'une requête TRANSPORTE. Une recherche de contacts par lot porte jusqu'à
   * des dizaines de milliers d'identifiants : la compter pour « une requête »
   * laissait un oracle d'énumération à grande échelle derrière un plafond
   * nominalement bas. L'appelant, qui seul connaît le coût après avoir lu le
   * corps, le passe ici.
   *
   * `null` quand la limitation est désactivée ou que le magasin est en panne —
   * même repli que `middleware()`, qui laisse passer sur une panne du magasin.
   */
  async consume(key: string, cost: number): Promise<RateLimitInfo | null> {
    if (rateLimitDisabled()) return null;
    try {
      return await this.getRateLimitInfo(key, Math.max(0, Math.floor(cost)));
    } catch (error) {
      logger.error('Rate limiter consume error', error as Error);
      return null;
    }
  }

  /**
   * « Reste-t-il un jeton ? », sans en prendre un (#21078).
   *
   * Le discriminant est `remaining`, PAS `retryAfter` : ce dernier ne se pose
   * qu'au-dessus du plafond (`count > max`), donc une lecture faite à
   * `count === max` — le seau exactement plein — répondrait « ça passe » alors
   * qu'un débit serait refusé. Une question et un débit doivent rendre le même
   * verdict sur le même état, sinon le filtre qui précède un créateur ne filtre
   * rien.
   *
   * Rend `null` quand le magasin n'a rien pu dire : l'appelant décide, et le
   * dépôt décide FAIL-OPEN sur un débit (cf. `pair-notification-budget.ts`).
   */
  async peek(key: string): Promise<RateLimitInfo | null> {
    if (rateLimitDisabled()) return null;
    try {
      const result = await this.store.peek(`${this.config.keyPrefix}:${key}`);
      return {
        limit: this.config.max,
        remaining: Math.max(0, this.config.max - result.count),
        reset: Math.ceil(result.resetAt / 1000),
      };
    } catch (error) {
      logger.error('Rate limiter peek error', error as Error);
      return null;
    }
  }

  /**
   * Reset rate limit for a specific key (admin use)
   */
  async reset(key: string): Promise<void> {
    const fullKey = `${this.config.keyPrefix}:${key}`;
    await this.store.reset(fullKey);
  }

  /**
   * REND la tentative que `middleware()` vient de compter (#5216).
   *
   * ## Ce qu'un limiteur compte, et ce qu'il devrait compter
   *
   * `POST /auth/register` tolère trois tentatives par cinq minutes. Le
   * `preHandler` compte AVANT de savoir ce qu'il compte : une faute de frappe
   * dans une adresse consomme donc le même quota qu'une création de compte, et
   * trois corrections successives ferment la porte pendant cinq minutes à
   * quelqu'un qui n'a encore rien créé. C'est un limiteur qui punit l'hésitation
   * plutôt que l'abus.
   *
   * La règle retenue : **un 400 rend la tentative ; un 409, un 200 et un 429 la
   * gardent.** Un 400 dit « ta saisie est mal formée » — aucun état n'a été
   * touché, aucune information sur autrui n'a été rendue. Un 409, lui, apprend
   * qu'un pseudo ou une adresse EXISTE : c'est un oracle, et un oracle
   * remboursable est un oracle gratuit.
   *
   * Le remboursement est BEST-EFFORT : une panne du magasin ne doit jamais
   * empêcher une réponse de partir. Il se contente de journaliser, comme
   * `middleware()` le fait déjà de ses propres pannes.
   */
  async refund(key: string): Promise<void> {
    if (rateLimitDisabled()) return;

    try {
      await this.store.decrement(`${this.config.keyPrefix}:${key}`);
    } catch (error) {
      logger.error('Rate limiter refund error', error as Error);
    }
  }

  /**
   * REND un décompte PONDÉRÉ que `consume` vient de prendre (#14105) : un lot
   * refusé ou une écriture échouée en aval ne doit rien coûter. Même garde que
   * `refund` — jamais sous zéro, jamais sur une fenêtre expirée, best-effort.
   */
  async release(key: string, cost: number): Promise<void> {
    const amount = Math.max(0, Math.floor(cost));
    if (rateLimitDisabled() || amount === 0) return;
    try {
      await this.store.decrement(`${this.config.keyPrefix}:${key}`, amount);
    } catch (error) {
      logger.error('Rate limiter release error', error as Error);
    }
  }

  /** La clé que `middleware()` a comptée pour cette requête — celle à rembourser. */
  keyFor(request: FastifyRequest): string {
    return this.config.keyGenerator(request);
  }
}

// ============================================
// PREDEFINED RATE LIMITERS
// ============================================

/**
 * Rate limiter for notification endpoints (per user)
 * 100 requests per minute per user
 */
export function createNotificationRateLimiter(redis?: Redis): RateLimiter {
  return new RateLimiter(
    {
      max: 100,
      windowMs: 60 * 1000, // 1 minute
      keyPrefix: 'notifications',
      message: 'Too many notification requests. Please wait before trying again.',
      keyGenerator: (request) => {
        const user = request.user;
        return `user:${user?.userId || 'anonymous'}`;
      }
    },
    redis
  );
}

/**
 * Rate limiter for global IP-based limiting
 * 1000 requests per minute per IP
 */
export function createGlobalRateLimiter(redis?: Redis): RateLimiter {
  return new RateLimiter(
    {
      max: 1000,
      windowMs: 60 * 1000, // 1 minute
      keyPrefix: 'global',
      message: 'Too many requests from this IP address',
      keyGenerator: (request) => {
        return `ip:${request.ip || 'unknown'}`;
      }
    },
    redis
  );
}

/**
 * Strict rate limiter for sensitive operations (e.g., mark all as read)
 * 10 requests per minute per user
 */
export function createStrictRateLimiter(redis?: Redis): RateLimiter {
  return new RateLimiter(
    {
      max: 10,
      windowMs: 60 * 1000, // 1 minute
      keyPrefix: 'strict',
      message: 'Too many requests for this operation. Please slow down.',
      keyGenerator: (request) => {
        const user = request.user;
        return `user:${user?.userId || 'anonymous'}`;
      }
    },
    redis
  );
}

/**
 * Rate limiter for batch operations
 * 5 requests per minute per user
 */
export function createBatchRateLimiter(redis?: Redis): RateLimiter {
  return new RateLimiter(
    {
      max: 5,
      windowMs: 60 * 1000, // 1 minute
      keyPrefix: 'batch',
      message: 'Too many batch operations. Please wait before trying again.',
      keyGenerator: (request) => {
        const user = request.user;
        return `user:${user?.userId || 'anonymous'}`;
      }
    },
    redis
  );
}

/**
 * Factory to create custom rate limiter
 */
export function createCustomRateLimiter(
  config: RateLimiterConfig,
  redis?: Redis
): RateLimiter {
  return new RateLimiter(config, redis);
}

// ============================================
// AUTHENTICATION RATE LIMITERS
// ============================================

/**
 * Rate limiter for login attempts
 * 5 attempts per 15 minutes per IP to prevent brute force
 */
export function createLoginRateLimiter(redis?: Redis): RateLimiter {
  return new RateLimiter(
    {
      max: 5,
      windowMs: 15 * 60 * 1000, // 15 minutes
      keyPrefix: 'auth:login',
      message: 'Trop de tentatives de connexion. Veuillez réessayer dans 15 minutes.',
      keyGenerator: (request) => {
        // Use IP + partial email hash to prevent distributed attacks
        const ip = request.ip || 'unknown';
        const body = request.body as any;
        const identifier = body?.username || body?.email || '';
        return `ip:${ip}:${identifier.substring(0, 3)}`;
      }
    },
    redis
  );
}

/**
 * Rate limiter for registration attempts
 * 3 attempts per 5 minutes per IP to prevent mass account creation
 */
export function createRegisterRateLimiter(redis?: Redis): RateLimiter {
  return new RateLimiter(
    {
      max: 3,
      windowMs: 5 * 60 * 1000, // 5 minutes
      keyPrefix: 'auth:register',
      message: 'Trop de tentatives d\'inscription (limite: 3/5min). Veuillez réessayer dans 5 minutes.',
      keyGenerator: (request) => {
        const ip = request.ip || 'unknown';
        return `ip:${ip}`;
      }
    },
    redis
  );
}

/**
 * Rate limiter for password reset requests (short-term)
 * 3 attempts per 30 minutes per IP/email to prevent rapid spam
 */
export function createPasswordResetRateLimiter(redis?: Redis): RateLimiter {
  return new RateLimiter(
    {
      max: 3,
      windowMs: 30 * 60 * 1000, // 30 minutes
      keyPrefix: 'auth:password-reset',
      message: 'Trop de demandes de réinitialisation. Veuillez réessayer dans 30 minutes.',
      keyGenerator: (request) => {
        const ip = request.ip || 'unknown';
        const body = request.body as any;
        const email = body?.email || '';
        // Combine IP and email to limit both
        return `ip:${ip}:email:${email.toLowerCase()}`;
      }
    },
    redis
  );
}

/**
 * Rate limiter for password reset email resend (daily limit)
 * 3 resends per 24 hours per email to prevent email abuse
 */
export function createPasswordResetDailyRateLimiter(redis?: Redis): RateLimiter {
  return new RateLimiter(
    {
      max: 3,
      windowMs: 24 * 60 * 60 * 1000, // 24 hours
      keyPrefix: 'auth:password-reset-daily',
      message: 'Vous avez atteint la limite de 3 demandes de réinitialisation par jour. Veuillez réessayer demain.',
      keyGenerator: (request) => {
        const body = request.body as any;
        const email = (body?.email || '').toLowerCase().trim();
        // Key by email only to track daily limit per user
        return `email:${email}`;
      }
    },
    redis
  );
}

/**
 * Global auth rate limiter for all auth endpoints
 * 20 requests per minute per IP
 */
export function createAuthGlobalRateLimiter(redis?: Redis): RateLimiter {
  return new RateLimiter(
    {
      max: 20,
      windowMs: 60 * 1000, // 1 minute
      keyPrefix: 'auth:global',
      message: 'Trop de requêtes d\'authentification. Veuillez patienter.',
      keyGenerator: (request) => {
        return `ip:${request.ip || 'unknown'}`;
      }
    },
    redis
  );
}

// ============================================
// PHONE PASSWORD RESET RATE LIMITERS
// ============================================

/**
 * Rate limiter for phone reset lookup
 * 3 lookups per hour per IP to prevent phone number enumeration
 */
export function createPhoneResetLookupRateLimiter(redis?: Redis): RateLimiter {
  return new RateLimiter(
    {
      max: 3,
      windowMs: 60 * 60 * 1000, // 1 hour
      keyPrefix: 'auth:phone-reset-lookup',
      message: 'Trop de tentatives de recherche par téléphone. Veuillez réessayer dans une heure.',
      keyGenerator: (request) => {
        return `ip:${request.ip || 'unknown'}`;
      }
    },
    redis
  );
}

/**
 * Rate limiter for phone reset identity verification
 * 3 attempts per 15 minutes per token
 */
export function createPhoneResetIdentityRateLimiter(redis?: Redis): RateLimiter {
  return new RateLimiter(
    {
      max: 3,
      windowMs: 15 * 60 * 1000, // 15 minutes
      keyPrefix: 'auth:phone-reset-identity',
      message: 'Trop de tentatives de vérification d\'identité. Veuillez réessayer dans 15 minutes.',
      keyGenerator: (request) => {
        const body = request.body as any;
        const tokenId = body?.tokenId || '';
        return `token:${tokenId}`;
      }
    },
    redis
  );
}

/**
 * Le second facteur à la connexion — clé par COMPTE CIBLE, pas par IP.
 *
 * `twoFactorToken` est le jeton temporaire émis à ce compte-là par l'étape
 * précédente : le prendre pour clé fait converger toutes les tentatives d'une
 * attaque DISTRIBUÉE dans un seul seau. Une clé par IP les répartirait au
 * contraire dans autant de seaux qu'il y a de machines, ce qui ne protège
 * personne (#4138).
 *
 * Ce limiteur ne remplace PAS le compteur en base : rejouer `/login` rend un
 * jeton neuf, donc une clé neuve. C'est `LoginAttemptService` qui borne
 * réellement, en comptant sur le compte lui-même.
 */
export function createTwoFactorLoginRateLimiter(redis?: Redis): RateLimiter {
  return new RateLimiter(
    {
      max: 5,
      windowMs: 10 * 60 * 1000,
      keyPrefix: 'auth:2fa-login',
      message: 'Trop de tentatives de code à deux facteurs. Veuillez réessayer dans 10 minutes.',
      keyGenerator: (request) => {
        const body = request.body as { twoFactorToken?: string } | undefined;
        return `token:${body?.twoFactorToken ?? ''}`;
      }
    },
    redis
  );
}

/**
 * Le second facteur sur une route AUTHENTIFIÉE (`/2fa/verify`,
 * `/2fa/backup-codes`) — clé par compte connecté.
 */
export function createTwoFactorAccountRateLimiter(redis?: Redis): RateLimiter {
  return new RateLimiter(
    {
      max: 10,
      windowMs: 10 * 60 * 1000,
      keyPrefix: 'auth:2fa-account',
      message: 'Trop de tentatives de code à deux facteurs. Veuillez réessayer dans 10 minutes.',
      keyGenerator: (request) => {
        const user = (request as { user?: { userId?: string } }).user;
        return `user:${user?.userId ?? request.ip}`;
      }
    },
    redis
  );
}

/**
 * Rate limiter for phone reset code verification
 * 5 attempts per 10 minutes per token
 */
export function createPhoneResetCodeRateLimiter(redis?: Redis): RateLimiter {
  return new RateLimiter(
    {
      max: 5,
      windowMs: 10 * 60 * 1000, // 10 minutes
      keyPrefix: 'auth:phone-reset-code',
      message: 'Trop de tentatives de code SMS. Veuillez réessayer dans 10 minutes.',
      keyGenerator: (request) => {
        const body = request.body as any;
        const tokenId = body?.tokenId || '';
        return `token:${tokenId}`;
      }
    },
    redis
  );
}

/**
 * Rate limiter for SMS code resend
 * 1 resend per minute per token
 */
export function createPhoneResetResendRateLimiter(redis?: Redis): RateLimiter {
  return new RateLimiter(
    {
      max: 1,
      windowMs: 60 * 1000, // 1 minute
      keyPrefix: 'auth:phone-reset-resend',
      message: 'Veuillez attendre avant de renvoyer un nouveau code SMS.',
      keyGenerator: (request) => {
        const body = request.body as any;
        const tokenId = body?.tokenId || '';
        return `token:${tokenId}`;
      }
    },
    redis
  );
}

// ============================================================================
// Phone Transfer Rate Limiters (for registration phone transfer)
// ============================================================================

/**
 * Rate limiter for phone transfer initiation
 * Limit: 3 requests per hour per IP
 */
export function createPhoneTransferRateLimiter(redis?: Redis): RateLimiter {
  return new RateLimiter(
    {
      max: 3,
      windowMs: 60 * 60 * 1000, // 1 hour
      keyPrefix: 'auth:phone-transfer',
      message: 'Trop de demandes de transfert de numéro. Veuillez réessayer plus tard.'
    },
    redis
  );
}

/**
 * Rate limiter for phone transfer code verification
 * 5 attempts per 10 minutes per IP
 */
export function createPhoneTransferCodeRateLimiter(redis?: Redis): RateLimiter {
  return new RateLimiter(
    {
      max: 5,
      windowMs: 10 * 60 * 1000, // 10 minutes
      keyPrefix: 'auth:phone-transfer-code',
      message: 'Trop de tentatives de vérification. Veuillez réessayer dans 10 minutes.'
    },
    redis
  );
}

/**
 * Rate limiter for phone transfer SMS resend
 * 1 request per minute per IP
 */
export function createPhoneTransferResendRateLimiter(redis?: Redis): RateLimiter {
  return new RateLimiter(
    {
      max: 1,
      windowMs: 60 * 1000, // 1 minute
      keyPrefix: 'auth:phone-transfer-resend',
      message: 'Veuillez attendre avant de renvoyer un nouveau code.'
    },
    redis
  );
}

/**
 * `POST /auth/verify-email` par ADRESSE IP (#8033) — depuis que la preuve y
 * ouvre une session, cette route est une porte de connexion. 20 essais par
 * quart d'heure et par IP.
 */
export function createVerifyEmailIpRateLimiter(redis?: Redis): RateLimiter {
  return new RateLimiter(
    {
      max: 20,
      windowMs: 15 * 60 * 1000,
      keyPrefix: 'auth:verify-email:ip',
      message: 'Trop de tentatives de vérification. Veuillez réessayer dans 15 minutes.',
      keyGenerator: (request) => `ip:${request.ip || 'unknown'}`
    },
    redis
  );
}

/**
 * `POST /auth/verify-email` par ADRESSE E-MAIL (#8033) — la borne qui compte
 * contre un code à six chiffres : 5 essais par quart d'heure et par adresse,
 * quelle que soit l'IP. Même sur la durée de vie la plus longue d'un code
 * (24 h), cela laisse moins d'une chance sur deux mille de le deviner.
 */
export function createVerifyEmailAddressRateLimiter(redis?: Redis): RateLimiter {
  return new RateLimiter(
    {
      max: 5,
      windowMs: 15 * 60 * 1000,
      keyPrefix: 'auth:verify-email:email',
      message: 'Trop de tentatives de vérification pour cette adresse. Veuillez réessayer dans 15 minutes.',
      keyGenerator: (request) => {
        const body = request.body as { email?: unknown } | undefined;
        const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : 'none';
        return `email:${email}`;
      }
    },
    redis
  );
}

/**
 * `GET|POST /auth/reset-password/verify-token` par ADRESSE IP (#10864) — la
 * route dit d'un jeton s'il est valide sans le consommer : c'est un oracle, et
 * une machine qui y énumère des jetons se borne ici. 20 essais par quart
 * d'heure et par IP, GET et POST dans le même seau.
 */
export function createResetTokenVerifyIpRateLimiter(redis?: Redis): RateLimiter {
  return new RateLimiter(
    {
      max: 20,
      windowMs: 15 * 60 * 1000,
      keyPrefix: 'auth:reset-verify:ip',
      message: 'Trop de vérifications de lien de réinitialisation. Veuillez réessayer dans 15 minutes.',
      keyGenerator: (request) => `ip:${request.ip || 'unknown'}`
    },
    redis
  );
}

function resetTokenOf(request: FastifyRequest): string {
  const body = request.body as { token?: unknown } | undefined;
  const query = request.query as { token?: unknown } | undefined;
  const token = typeof body?.token === 'string' ? body.token : query?.token;
  return typeof token === 'string' ? token : '';
}

/**
 * `GET|POST /auth/reset-password/verify-token` par JETON (#10864) — un même
 * jeton sondé depuis une flotte d'adresses converge dans un seul seau : 10
 * vérifications par quart d'heure, largement assez pour la personne qui
 * recharge sa page. La clé est une EMPREINTE séparée par domaine, jamais le
 * jeton ni le `tokenHash` que la base indexe : le magasin de compteurs ne
 * garde rien qui ouvre un compte.
 */
export function createResetTokenVerifyTokenRateLimiter(redis?: Redis): RateLimiter {
  return new RateLimiter(
    {
      max: 10,
      windowMs: 15 * 60 * 1000,
      keyPrefix: 'auth:reset-verify:token',
      message: 'Trop de vérifications de ce lien de réinitialisation. Veuillez réessayer dans 15 minutes.',
      keyGenerator: (request) =>
        `token:${createHash('sha256').update(`reset-verify-rate:${resetTokenOf(request)}`).digest('hex')}`
    },
    redis
  );
}
