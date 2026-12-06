/**
 * #21946 — le plafond d'un budget socket est celui de la GRAPPE, pas celui d'un
 * processus.
 *
 * Deux instances INDÉPENDANTES de `SocketRateLimiter` — aucun état partagé en
 * mémoire, exactement la topologie que `socketio/redis-adapter.ts` existe pour
 * servir — attachées au MÊME Redis. Un compte qui dépense son budget d'envoi
 * sur la première doit être refusé par la seconde : c'est la propriété qu'un
 * double ne peut pas prouver, puisque c'est le MAGASIN qui est en cause.
 *
 * Le patron (redis-server jetable sur un port au hasard) est celui de
 * `socketio/__tests__/redis-adapter-cross-instance.test.ts`, et le verdict
 * d'environnement appartient à `describeWithRedisServer` (#21126) : hors CI on
 * saute en le disant, sous CI on ROUGIT — une suite sautée est verte.
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, afterAll, afterEach, beforeEach, jest } from '@jest/globals';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import Redis from 'ioredis';
import { describeWithRedisServer } from '../../__tests__/helpers/redis-server-suite';
import { SocketRateLimiter, type RateLimitConfig } from '../socket-rate-limiter';
import {
  setSocketRateLimitRedis,
  resetSocketRateLimitCluster,
} from '../socket-rate-limit-cluster';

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

const CONFIG: RateLimitConfig = {
  maxRequests: 3,
  windowMs: 60_000,
  keyPrefix: 'test:socket:cross-instance',
};

describeWithRedisServer('SocketRateLimiter — la fenêtre vit dans Redis (#21946)', () => {
  let redisProcess: ChildProcessWithoutNullStreams;
  let redis: Redis;
  let redisPort: number;
  let instanceA: SocketRateLimiter;
  let instanceB: SocketRateLimiter;
  let compte = 0;

  const utilisateur = () => `u-${++compte}-${Math.random().toString(36).slice(2)}`;

  beforeAll(async () => {
    redisPort = 20000 + Math.floor(Math.random() * 10000);
    const url = `redis://127.0.0.1:${redisPort}`;

    redisProcess = spawn(
      'redis-server',
      ['--port', String(redisPort), '--save', '', '--appendonly', 'no', '--bind', '127.0.0.1'],
      { stdio: 'pipe' }
    );

    redis = await new Promise<Redis>((resolve, reject) => {
      const client = new Redis(url, {
        retryStrategy: (times) => (times > 50 ? null : 100),
        lazyConnect: true,
      });
      const timeout = setTimeout(() => {
        client.disconnect();
        reject(new Error(`redis-server sur ${redisPort} n'est jamais devenu joignable`));
      }, 8000);
      client.on('ready', () => {
        clearTimeout(timeout);
        resolve(client);
      });
      // Avalés : `retryStrategy` réessaie en arrière-plan, seul le délai ci-dessus abandonne.
      client.on('error', () => undefined);
      client.connect().catch(() => undefined);
    });
  }, 30000);

  afterAll(async () => {
    instanceA?.destroy();
    instanceB?.destroy();
    resetSocketRateLimitCluster();
    await redis?.quit().catch(() => undefined);
    redisProcess?.kill('SIGKILL');
  });

  let rendreLHorloge: (() => void) | null = null;

  beforeEach(() => {
    rendreLHorloge = recentrerLHorloge(CONFIG.windowMs);
  });

  afterEach(() => {
    rendreLHorloge?.();
    rendreLHorloge = null;
    instanceA?.destroy();
    instanceB?.destroy();
    resetSocketRateLimitCluster();
  });

  const deuxPasserelles = () => {
    setSocketRateLimitRedis(redis);
    instanceA = new SocketRateLimiter();
    instanceB = new SocketRateLimiter();
    return { instanceA, instanceB };
  };

  it('deux passerelles PARTAGENT la fenêtre : le 4e geste est refusé chez la voisine', async () => {
    const { instanceA: a, instanceB: b } = deuxPasserelles();
    const userId = utilisateur();

    expect(await a.checkLimit(userId, CONFIG)).toBe(true);
    expect(await a.checkLimit(userId, CONFIG)).toBe(true);
    expect(await b.checkLimit(userId, CONFIG)).toBe(true);

    // Le plafond est 3. La quatrième tentative n'a jamais touché A, et A n'a
    // jamais rien dit à B : seule la fenêtre partagée peut la refuser.
    expect(await b.checkLimit(userId, CONFIG)).toBe(false);
    expect(await a.checkLimit(userId, CONFIG)).toBe(false);
  });

  it('un seau est propre à son compte — saturer l’un ne ferme pas l’autre', async () => {
    const { instanceA: a, instanceB: b } = deuxPasserelles();
    const sature = utilisateur();
    const voisin = utilisateur();

    for (let i = 0; i < CONFIG.maxRequests; i++) await a.checkLimit(sature, CONFIG);
    expect(await b.checkLimit(sature, CONFIG)).toBe(false);
    expect(await b.checkLimit(voisin, CONFIG)).toBe(true);
  });

  it('un seau est propre à son BUDGET — deux préfixes ne se partagent pas', async () => {
    const { instanceA: a, instanceB: b } = deuxPasserelles();
    const userId = utilisateur();
    const autre: RateLimitConfig = { ...CONFIG, keyPrefix: 'test:socket:cross-instance:autre' };

    for (let i = 0; i < CONFIG.maxRequests; i++) await a.checkLimit(userId, CONFIG);
    expect(await b.checkLimit(userId, CONFIG)).toBe(false);
    expect(await b.checkLimit(userId, autre)).toBe(true);
  });

  it('le jeton rendu par une passerelle est rendu POUR LA GRAPPE (#21945)', async () => {
    const { instanceA: a, instanceB: b } = deuxPasserelles();
    const userId = utilisateur();

    const premier = await a.spend(userId, CONFIG);
    await a.checkLimit(userId, CONFIG);
    await a.checkLimit(userId, CONFIG);

    // Lecture NON consommante : un geste refusé compte son jeton quand même
    // (il incrémente puis refuse, comportement d'avant ce lot), donc sonder le
    // seau plein avec un `checkLimit` falsifierait l'arithmétique du rendu.
    expect((await b.getRateLimitInfo(userId, CONFIG)).remaining).toBe(0);

    // Le rendu du jeton de A doit libérer le geste chez B — sans quoi un rejeu
    // dispensé sur une passerelle resterait payé sur toutes les autres.
    await a.giveBack(userId, CONFIG, premier.window);
    expect(await b.checkLimit(userId, CONFIG)).toBe(true);
    expect(await b.checkLimit(userId, CONFIG)).toBe(false);
  });

  it('les deux passerelles LISENT le même compte', async () => {
    const { instanceA: a, instanceB: b } = deuxPasserelles();
    const userId = utilisateur();

    await a.checkLimit(userId, CONFIG);
    await a.checkLimit(userId, CONFIG);

    const vuDepuisB = await b.getRateLimitInfo(userId, CONFIG);
    expect(vuDepuisB.count).toBe(2);
    expect(vuDepuisB.remaining).toBe(1);
  });

  it('la fenêtre VIT dans Redis : un redémarrage ne remet aucun seau à zéro', async () => {
    const { instanceA: a } = deuxPasserelles();
    const userId = utilisateur();

    for (let i = 0; i < CONFIG.maxRequests; i++) await a.checkLimit(userId, CONFIG);
    expect(await a.checkLimit(userId, CONFIG)).toBe(false);

    // Un redéploiement : le processus est neuf, sa `Map` est vide. Le plafond
    // doit survivre — c'est la seconde moitié du défaut de #21946.
    a.destroy();
    const apresRedemarrage = new SocketRateLimiter();
    try {
      expect(await apresRedemarrage.checkLimit(userId, CONFIG)).toBe(false);
    } finally {
      apresRedemarrage.destroy();
    }
  });
});
