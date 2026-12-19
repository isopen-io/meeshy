/**
 * #21946 — la couche de GRAPPE du limiteur socket, et sa dégradation.
 *
 * Ce module porte la fenêtre partagée ; `SocketRateLimiter` la compose avec sa
 * fenêtre LOCALE. Les deux couches comptent toujours, et un geste est refusé
 * dès que l'une des deux est pleine.
 *
 * ## Pourquoi pas le FAIL-OPEN que son budget jumeau applique
 *
 * `pair-notification-budget.ts` (#21078) laisse passer quand Redis se tait :
 * son seau borne du SPAM de notification, et un silence de notification ne se
 * rattrape pas. Celui-ci borne l'ÉPUISEMENT DE RESSOURCE (CVE-002). Un
 * fail-open pur y échangerait « le plafond est celui du processus » contre
 * « il n'y a plus aucun plafond » à chaque clignement de Redis — c'est-à-dire
 * une régression de ce que le dépôt tient AUJOURD'HUI.
 *
 * D'où la règle de ce lot : **Redis muet dégrade vers la fenêtre locale**, qui
 * est déjà chaude puisqu'elle a toujours compté. Jamais plus faible
 * qu'aujourd'hui, strictement plus fort quand Redis répond.
 */
import { describe, it, expect, afterEach } from '@jest/globals';
import {
  socketRateWindowStart,
  socketRateWindowKey,
  setSocketRateLimitRedis,
  resetSocketRateLimitCluster,
  spendClusterWindow,
  peekClusterWindow,
} from '../socket-rate-limit-cluster';
import type { RateLimitConfig } from '../socket-rate-limiter';

const CONFIG: RateLimitConfig = {
  maxRequests: 2,
  windowMs: 10_000,
  keyPrefix: 'test:cluster',
};

afterEach(() => {
  resetSocketRateLimitCluster();
});

describe('la fenêtre est FIXE et alignée sur l’époque', () => {
  it('deux instants de la même fenêtre rendent le même début', () => {
    expect(socketRateWindowStart(10_000, 10_000)).toBe(10_000);
    expect(socketRateWindowStart(19_999, 10_000)).toBe(10_000);
  });

  it('l’instant suivant ouvre la fenêtre suivante', () => {
    expect(socketRateWindowStart(20_000, 10_000)).toBe(20_000);
  });

  /**
   * C'est la propriété SANS LAQUELLE le port ne vaut rien : deux processus ne
   * s'accordent sur une clé Redis que si le début de fenêtre ne dépend pas de
   * leur première requête. Une fenêtre qui démarre au premier geste — ce que
   * faisait la `Map` d'instance — donne N clés pour une même fenêtre logique.
   */
  it('ne dépend QUE de l’horloge, jamais du premier geste du processus', () => {
    const premierGesteDeA = 12_345;
    const premierGesteDeB = 17_890;
    expect(socketRateWindowStart(premierGesteDeA, 10_000)).toBe(
      socketRateWindowStart(premierGesteDeB, 10_000)
    );
  });

  /**
   * La clé porte la fenêtre, et c'est ce qui donne gratuitement l'identité que
   * `giveBack` exige : une fenêtre qui a roulé n'a plus de clé à créditer.
   */
  it('la clé porte le début de fenêtre', () => {
    expect(socketRateWindowKey('u1', 10_000)).toContain('10000');
    expect(socketRateWindowKey('u1', 10_000)).not.toBe(socketRateWindowKey('u1', 20_000));
  });

  /**
   * `callSignalBudgetId` (#17952) fabrique des identifiants qui CONTIENNENT le
   * séparateur (`${userId}:${socketId}`) — la famille d'ambiguïté que
   * `cleDePaire` (#21078) a dû clore. Ici le second membre est un NOMBRE, donc
   * aucune découpe ne confond deux paires ; le témoin le gèle plutôt que de
   * laisser la propriété se déduire.
   */
  it('un identifiant qui contient le séparateur ne collisionne pas', () => {
    expect(socketRateWindowKey('a:b', 10_000)).not.toBe(socketRateWindowKey('a', 10_000));
    expect(socketRateWindowKey('a:b', 10_000)).not.toBe(socketRateWindowKey('b', 10_000));
  });
});

describe('sans hôte Redis, la couche de grappe se TAIT', () => {
  it('ne rend aucun verdict quand aucun hôte n’est posé', async () => {
    resetSocketRateLimitCluster();
    const windowStart = socketRateWindowStart(Date.now(), CONFIG.windowMs);
    expect(await spendClusterWindow(CONFIG, 'u1', windowStart)).toBeNull();
    expect(await peekClusterWindow(CONFIG, 'u1', windowStart)).toBeNull();
  });

  it('se tait aussi quand l’hôte est retiré', async () => {
    setSocketRateLimitRedis(null);
    const windowStart = socketRateWindowStart(Date.now(), CONFIG.windowMs);
    expect(await spendClusterWindow(CONFIG, 'u1', windowStart)).toBeNull();
  });
});
