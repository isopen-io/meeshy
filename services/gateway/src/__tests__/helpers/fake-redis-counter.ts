/**
 * Un Redis de test qui compte VRAIMENT, pour les seaux de débit.
 *
 * Les doubles habituels du dépôt rendent `null` ou `undefined` sur
 * `pipeline().exec()`, ce qui fait LEVER `RedisStore.increment` — donc
 * `consume` rend `null`, donc le seau laisse tout passer. Un témoin de
 * PLAFOND écrit sur un tel double ne peut pas tomber : il mesure le
 * repli de panne, pas la règle.
 *
 * Celui-ci implémente les seules commandes que `RedisStore` emploie, avec
 * une horloge injectable pour franchir une fenêtre sans attendre.
 */

type Entree = { valeur: number; expireA: number | null };

export class FakeRedisCounter {
  private readonly cles = new Map<string, Entree>();

  /**
   * Une horloge ENTIÈREMENT virtuelle, et c'est nécessaire, pas élégant.
   *
   * Elle s'ancrait d'abord sur `Date.now()` à chaque `avancer`, si bien que les
   * quelques millisecondes RÉELLES écoulées depuis le premier débit s'ajoutaient
   * au saut demandé : `avancer(59_999)` franchissait la frontière des 60 000 ms
   * et le témoin de rafale mesurait l'inverse de ce qu'il affirmait. Un témoin
   * posé à un millième près d'une frontière ne peut pas partager son horloge
   * avec le monde réel.
   */
  private maintenant = 1_700_000_000_000;

  private horloge(): number {
    return this.maintenant;
  }

  /** Avance l'horloge du faux Redis, pour sortir d'une fenêtre. */
  avancer(ms: number): void {
    this.maintenant += ms;
  }

  private vivante(cle: string): Entree | undefined {
    const entree = this.cles.get(cle);
    if (!entree) return undefined;
    if (entree.expireA !== null && entree.expireA <= this.horloge()) {
      this.cles.delete(cle);
      return undefined;
    }
    return entree;
  }

  private ajouter(cle: string, delta: number): number {
    const entree = this.vivante(cle);
    if (!entree) {
      this.cles.set(cle, { valeur: delta, expireA: null });
      return delta;
    }
    entree.valeur += delta;
    return entree.valeur;
  }

  private ttl(cle: string): number {
    const entree = this.vivante(cle);
    if (!entree) return -2;
    if (entree.expireA === null) return -1;
    return entree.expireA - this.horloge();
  }

  pipeline(): {
    incr: (cle: string) => void;
    incrby: (cle: string, n: number) => void;
    pttl: (cle: string) => void;
    exec: () => Promise<Array<[Error | null, unknown]>>;
  } {
    const operations: Array<() => unknown> = [];
    return {
      incr: (cle) => { operations.push(() => this.ajouter(cle, 1)); },
      incrby: (cle, n) => { operations.push(() => this.ajouter(cle, n)); },
      pttl: (cle) => { operations.push(() => this.ttl(cle)); },
      exec: async () => operations.map((operation) => [null, operation()] as [Error | null, unknown]),
    };
  }

  /**
   * `GET` et `PTTL` — ce que `RateLimiter.peek` interroge, et ce que ce double
   * n'implémentait pas d'abord. Sans eux, `peek` LEVAIT, donc rendait `null`,
   * donc laissait tout passer : le témoin de « la question ne consomme pas »
   * passait au vert parce que la question ne s'était pas POSÉE. Un double
   * incomplet ne rend pas un témoin faux, il le rend VACUEUX.
   */
  async get(cle: string): Promise<string | null> {
    const entree = this.vivante(cle);
    return entree ? String(entree.valeur) : null;
  }

  async pttl(cle: string): Promise<number> {
    return this.ttl(cle);
  }

  /** `MULTI … EXEC` : l'incrément et l'échéance d'un budget, dans l'ordre d'envoi. */
  multi() {
    const operations: Array<() => unknown> = [];
    const chaine = {
      incrby: (cle: string, n: number) => { operations.push(() => this.ajouter(cle, n)); return chaine; },
      expire: (cle: string, secondes: number, mode?: 'NX') => { operations.push(() => this.echeance(cle, secondes * 1000, mode)); return chaine; },
      exec: async () => operations.map((operation) => [null, operation()] as [Error | null, unknown]),
    };
    return chaine;
  }

  async incr(cle: string): Promise<number> {
    return this.ajouter(cle, 1);
  }

  async incrby(cle: string, n: number): Promise<number> {
    return this.ajouter(cle, n);
  }

  async expire(cle: string, secondes: number, mode?: 'NX'): Promise<number> {
    return this.echeance(cle, secondes * 1000, mode);
  }

  async pexpire(cle: string, ms: number, mode?: 'NX'): Promise<number> {
    return this.echeance(cle, ms, mode);
  }

  private echeance(cle: string, ms: number, mode?: 'NX'): number {
    const entree = this.vivante(cle);
    if (!entree || (mode === 'NX' && entree.expireA !== null)) return 0;
    entree.expireA = this.horloge() + ms;
    return 1;
  }

  async exists(cle: string): Promise<number> {
    return this.vivante(cle) ? 1 : 0;
  }

  async del(cle: string): Promise<number> {
    return this.cles.delete(cle) ? 1 : 0;
  }

  async decr(cle: string): Promise<number> {
    return this.ajouter(cle, -1);
  }

  async decrby(cle: string, n: number): Promise<number> {
    return this.ajouter(cle, -n);
  }

  async set(cle: string, valeur: string): Promise<'OK'> {
    const entree = this.vivante(cle);
    const expireA = entree ? entree.expireA : null;
    this.cles.set(cle, { valeur: Number(valeur), expireA });
    return 'OK';
  }

  /** Ce que le seau a compté, pour distinguer « refusé » de « jamais compté ». */
  compte(cle: string): number {
    return this.vivante(`ratelimit:${cle}`)?.valeur ?? 0;
  }
}
