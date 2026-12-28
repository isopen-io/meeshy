import type { Redis } from 'ioredis';

/**
 * In-memory store for rate limiting (fallback when Redis unavailable)
 */
export class MemoryStore {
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
export class RedisStore {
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
