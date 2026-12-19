/**
 * #21946 — ce que le limiteur fait quand Redis NE RÉPOND PAS.
 *
 * L'issue prescrivait le fail-open du budget jumeau (#21078). Ce lot ne le
 * suit pas, et le gèle ici pour que la divergence se relise comme une
 * décision :
 *
 * | magasin partagé | ce que le geste rencontre |
 * |---|---|
 * | répond | le plafond de la GRAPPE (il majore toujours le local) |
 * | muet (panne, pas d'hôte, `RATE_LIMIT_DISABLED`) | le plafond du PROCESSUS — l'état d'avant ce lot |
 *
 * La raison est la nature du seau. Un budget de notification borne du SPAM :
 * laisser passer coûte une bannière de trop. Celui-ci borne l'ÉPUISEMENT DE
 * RESSOURCE (CVE-002) : laisser passer coûte un processus. Un fail-open pur
 * échangerait donc « 20·N par minute » contre « aucun plafond », ce qui est
 * strictement PIRE que le défaut qu'on vient corriger — et il le ferait au
 * moment précis où la passerelle est déjà fragile.
 *
 * Et la dégradation n'ouvre AUCUNE fenêtre de grâce : la couche locale compte
 * à chaque geste, Redis répondant ou non. Son compteur est donc déjà chaud à
 * l'instant de la panne.
 */
import { describe, it, expect, afterEach, beforeEach, jest } from '@jest/globals';
import { SocketRateLimiter, type RateLimitConfig } from '../socket-rate-limiter';
import {
  setSocketRateLimitRedis,
  resetSocketRateLimitCluster,
} from '../socket-rate-limit-cluster';

const CONFIG: RateLimitConfig = {
  maxRequests: 2,
  windowMs: 10_000,
  keyPrefix: 'test:degradation',
};

/**
 * Un Redis qui JETTE sur chaque commande — la panne telle que `RedisStore` la
 * voit (`pipeline.exec()` qui lève, ou une erreur par commande : LOADING,
 * READONLY, OOM).
 */
function redisEnPanne() {
  const jette = () => {
    throw new Error('redis indisponible');
  };
  return {
    pipeline: () => ({ incr: jette, incrby: jette, pttl: jette, exec: jette }),
    get: jette,
    pttl: jette,
    exists: jette,
    decr: jette,
    decrby: jette,
    set: jette,
    del: jette,
    pexpire: jette,
  } as never;
}

/**
 * Un début de fenêtre ALIGNÉ sur l'époque peut rouler PENDANT le témoin : si
 * le premier geste tombe à 9,9 s d'une fenêtre de 10 s, le troisième compte
 * dans la fenêtre suivante et le témoin devient instable.
 *
 * On ne FIGE pas l'horloge (ioredis et les minuteries en dépendent) : on la
 * DÉCALE d'une constante qui place l'instant courant au MILIEU de sa fenêtre.
 * Le temps continue de couler, avec une demi-fenêtre de marge garantie.
 *
 * Et c'est la propriété assumée du lot vue depuis le banc : la frontière d'une
 * fenêtre fixe donne 2·plafond sur un intervalle court. Elle existait déjà —
 * une fenêtre qui démarre au premier geste est parfaitement prévisible pour
 * celui qui le fait — l'alignement ne la rend prévisible que pour les AUTRES.
 */
const vraiNow = Date.now.bind(Date);

function recentrerLHorloge(windowMs: number): () => void {
  const maintenant = vraiNow();
  const milieu = Math.floor(maintenant / windowMs) * windowMs + Math.floor(windowMs / 2);
  const decalage = milieu - maintenant;
  const espion = jest.spyOn(Date, 'now').mockImplementation(() => vraiNow() + decalage);
  return () => espion.mockRestore();
}

describe('Redis muet ⇒ la fenêtre LOCALE tient la garde', () => {
  let limiteur: SocketRateLimiter | null = null;
  let rendreLHorloge: (() => void) | null = null;

  beforeEach(() => {
    rendreLHorloge = recentrerLHorloge(CONFIG.windowMs);
  });

  afterEach(() => {
    rendreLHorloge?.();
    rendreLHorloge = null;
    limiteur?.destroy();
    limiteur = null;
    resetSocketRateLimitCluster();
    jest.restoreAllMocks();
  });

  it('sans hôte posé, le plafond du processus s’applique — comme avant ce lot', async () => {
    resetSocketRateLimitCluster();
    limiteur = new SocketRateLimiter();

    expect(await limiteur.checkLimit('u1', CONFIG)).toBe(true);
    expect(await limiteur.checkLimit('u1', CONFIG)).toBe(true);
    expect(await limiteur.checkLimit('u1', CONFIG)).toBe(false);
  });

  /**
   * Le témoin qui distingue ce lot d'un fail-open : sous un magasin qui JETTE,
   * un fail-open rendrait `true` indéfiniment.
   */
  it('sous un magasin EN PANNE, le geste au-delà du plafond est refusé quand même', async () => {
    setSocketRateLimitRedis(redisEnPanne());
    limiteur = new SocketRateLimiter();

    expect(await limiteur.checkLimit('u2', CONFIG)).toBe(true);
    expect(await limiteur.checkLimit('u2', CONFIG)).toBe(true);
    expect(await limiteur.checkLimit('u2', CONFIG)).toBe(false);
    expect(await limiteur.checkLimit('u2', CONFIG)).toBe(false);
  });

  /**
   * `RATE_LIMIT_DISABLED=true` fait taire `RateLimiter.consume` (il rend
   * `null`). L'issue anticipait que le portage rendrait le limiteur socket
   * sensible à ce drapeau, auquel il est immune aujourd'hui. La couche locale
   * ferme cette surface : le drapeau ne retire que le plafond de GRAPPE.
   */
  it('`RATE_LIMIT_DISABLED` ne retire pas le plafond du processus', async () => {
    const avant = process.env.RATE_LIMIT_DISABLED;
    const avantEnv = process.env.NODE_ENV;
    process.env.RATE_LIMIT_DISABLED = 'true';
    process.env.NODE_ENV = 'test';
    try {
      setSocketRateLimitRedis(redisEnPanne());
      limiteur = new SocketRateLimiter();

      expect(await limiteur.checkLimit('u3', CONFIG)).toBe(true);
      expect(await limiteur.checkLimit('u3', CONFIG)).toBe(true);
      expect(await limiteur.checkLimit('u3', CONFIG)).toBe(false);
    } finally {
      if (avant === undefined) delete process.env.RATE_LIMIT_DISABLED;
      else process.env.RATE_LIMIT_DISABLED = avant;
      if (avantEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = avantEnv;
    }
  });

  /**
   * L'AUDIT ADVERSARIAL DU LOT : la dégradation ne couvrait que les ERREURS.
   *
   * Un Redis MORT rejette tout de suite et le `catch` rend `null`. Un Redis
   * VIVANT MAIS NON RÉACTIF — fsync d'AOF, réécriture, `KEYS` de voisin, swap —
   * ne rejette RIEN : la connexion reste écrivable, la commande part, et rien
   * ne la rappelle. Mesuré avant la correction : **2 852 ms sur un seul
   * `spend`**, sur des chemins qui en font quinze à vingt-cinq d'affilée.
   *
   * C'est la régression la plus coûteuse que le lot ait introduite, et au pire
   * moment : il argumente sa propre non-fail-open par « au moment précis où la
   * passerelle est déjà fragile », et un Redis lent EST ce moment.
   */
  it('un magasin qui ne RÉPOND PAS est abandonné, il ne suspend pas le geste', async () => {
    const jamais = () => new Promise(() => undefined);
    setSocketRateLimitRedis({
      pipeline: () => ({ incr: jamais, incrby: jamais, pttl: jamais, exec: jamais }),
      get: jamais,
      pttl: jamais,
      exists: jamais,
      decr: jamais,
      decrby: jamais,
      set: jamais,
      del: jamais,
      pexpire: jamais,
    } as never);
    limiteur = new SocketRateLimiter();

    const depart = Date.now();
    expect(await limiteur.checkLimit('u-lent', CONFIG)).toBe(true);
    const ecoule = Date.now() - depart;

    // Le plafond du processus tient (le local a compté), et le geste n'a pas
    // attendu le magasin : l'échéance est à 50 ms, on laisse large pour un banc.
    expect(ecoule).toBeLessThan(2_000);
    expect(await limiteur.checkLimit('u-lent', CONFIG)).toBe(true);
    expect(await limiteur.checkLimit('u-lent', CONFIG)).toBe(false);
  }, 20_000);

  /**
   * Et un débit que la grappe n'a PAS compté ne se rend pas à la grappe
   * (#20795, doctrine que ce fichier cite déjà) : `clusterCounted` le dit.
   */
  it('un débit non compté par la grappe se déclare tel, pour que le rendu la saute', async () => {
    setSocketRateLimitRedis(redisEnPanne());
    limiteur = new SocketRateLimiter();

    const depense = await limiteur.spend('u-non-compte', CONFIG);
    expect(depense.allowed).toBe(true);
    expect(depense.clusterCounted).toBe(false);

    resetSocketRateLimitCluster();
    const sansHote = new SocketRateLimiter();
    try {
      expect((await sansHote.spend('u-sans-hote', CONFIG)).clusterCounted).toBe(false);
    } finally {
      sansHote.destroy();
    }
  });

  /**
   * Une panne ne doit pas se transformer en promesse REJETÉE qui remonte
   * jusqu'au handler : c'est la leçon que `pair-notification-budget.ts` a
   * écrite pour sa propre construction (« une unité qui annonce une
   * dégradation doit l'être sur TOUS ses chemins d'échec »).
   */
  it('une panne du magasin ne REJETTE jamais', async () => {
    setSocketRateLimitRedis(redisEnPanne());
    limiteur = new SocketRateLimiter();

    await expect(limiteur.checkLimit('u4', CONFIG)).resolves.toBe(true);
    await expect(limiteur.getRateLimitInfo('u4', CONFIG)).resolves.toMatchObject({ count: 1 });
    const depense = await limiteur.spend('u4', CONFIG);
    await expect(limiteur.giveBack('u4', CONFIG, depense)).resolves.toBeUndefined();
    await expect(limiteur.reset('u4', CONFIG)).resolves.toBeUndefined();
  });
});
