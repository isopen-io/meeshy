/**
 * LE PLAFOND D'UN BUDGET SOCKET EST CELUI DE LA GRAPPE (#21946)
 *
 * `SocketRateLimiter` portait sa fenêtre dans une `Map` d'INSTANCE
 * (`private limits: Map<string, RateLimitEntry>`), si bien que « 20 envois par
 * minute » valait 20·N avec N passerelles derrière l'équilibreur — et que
 * chaque redémarrage remettait tous les seaux à zéro. L'adaptateur Redis est
 * câblé (`socketio/redis-adapter.ts`), donc la topologie que le défaut suppose
 * est celle que le dépôt déploie.
 *
 * C'est, mot pour mot, le défaut que #21078 a fermé pour le budget jumeau des
 * notifications de paire.
 *
 * ## Pourquoi DEUX registres de modules, et pas deux instances de la classe
 *
 * Le Redis hôte est posé au MODULE (`setSocketRateLimiterRedis`), comme celui
 * de `pair-notification-budget.ts` : un processus n'a qu'un hôte. Deux
 * `new SocketRateLimiter()` du même registre partageraient donc leurs seaux
 * même sans Redis, et la suite rendrait un VERT qui ne prouve rien du
 * magasin — exactement la forme que le cycle 239 a mesurée ailleurs.
 *
 * `jest.isolateModules` donne à chaque « passerelle » son propre registre,
 * donc son propre hôte et son propre cache de seaux. Ce que la suite exerce
 * est alors la seule chose qui les relie : **les clés dans Redis**.
 *
 * Deux CLIENTS `ioredis` distincts, pointés sur le même serveur, achèvent la
 * modélisation — c'est ce que deux processus de passerelle ont.
 *
 * Le saut hors CI n'est pas la décision de cette suite :
 * `describeWithRedisServer` en est le site unique (#21126). Hors CI elle se
 * saute en le disant ; sous CI, qui installe le binaire, elle ROUGIT — une
 * suite sautée est verte et ne prouve rien.
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, afterAll, beforeEach, jest } from '@jest/globals';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import Redis from 'ioredis';
import { describeWithRedisServer } from '../../__tests__/helpers/redis-server-suite';
import type { RateLimitConfig } from '../socket-rate-limiter';

type LimiterModule = typeof import('../socket-rate-limiter');

/**
 * Une « passerelle » : un registre de modules à elle, son client Redis à elle.
 * `charger` rend le module tel que ce registre l'a construit — c'est la seule
 * façon d'obtenir deux hôtes vivants dans un même processus de test.
 */
type Passerelle = {
  readonly module: LimiterModule;
  readonly redis: Redis;
};

describeWithRedisServer('Le plafond d’un budget socket est celui de la GRAPPE (#21946, vrai Redis)', () => {
  let redisProcess: ChildProcessWithoutNullStreams;
  let redisUrl: string;
  let passerelleA: Passerelle;
  let passerelleB: Passerelle;

  const BUDGET: RateLimitConfig = { maxRequests: 3, windowMs: 60_000, keyPrefix: 'socket:test:grappe' };

  function monterPasserelle(url: string): Passerelle {
    let module!: LimiterModule;
    jest.isolateModules(() => {
      module = require('../socket-rate-limiter') as LimiterModule;
    });
    const redis = new Redis(url, { maxRetriesPerRequest: 2, lazyConnect: false });
    module.setSocketRateLimiterRedis(redis);
    return { module, redis };
  }

  beforeAll(async () => {
    const redisPort = 20000 + Math.floor(Math.random() * 10000);
    redisUrl = `redis://127.0.0.1:${redisPort}`;

    redisProcess = spawn(
      'redis-server',
      ['--port', String(redisPort), '--save', '', '--appendonly', 'no', '--bind', '127.0.0.1'],
      { stdio: 'pipe' }
    );

    await new Promise<void>((resolve, reject) => {
      const minuteur = setTimeout(() => reject(new Error('redis-server n’a pas démarré')), 15_000);
      redisProcess.stdout.on('data', (chunk: Buffer) => {
        if (chunk.toString().includes('Ready to accept connections')) {
          clearTimeout(minuteur);
          resolve();
        }
      });
      redisProcess.on('error', (error) => {
        clearTimeout(minuteur);
        reject(error);
      });
    });

    passerelleA = monterPasserelle(redisUrl);
    passerelleB = monterPasserelle(redisUrl);
  }, 30_000);

  afterAll(async () => {
    passerelleA?.module.resetSocketRateLimiterBuckets();
    passerelleB?.module.resetSocketRateLimiterBuckets();
    passerelleA?.redis.disconnect();
    passerelleB?.redis.disconnect();
    redisProcess?.kill('SIGKILL');
  });

  beforeEach(async () => {
    await passerelleA.redis.flushall();
  });

  it('le jeton pris chez A manque à B : les deux passerelles comptent dans la MÊME fenêtre', async () => {
    const limiteurA = passerelleA.module.getSocketRateLimiter();
    const limiteurB = passerelleB.module.getSocketRateLimiter();

    // Les trois jetons du budget sont pris sur A, et SEULEMENT sur A.
    expect(await limiteurA.checkLimit('compte-1', BUDGET)).toBe(true);
    expect(await limiteurA.checkLimit('compte-1', BUDGET)).toBe(true);
    expect(await limiteurA.checkLimit('compte-1', BUDGET)).toBe(true);

    // B n'a rien compté lui-même. Sous la `Map` d'instance, son seau est NEUF
    // et ce quatrième geste passe — c'est le défaut. La fenêtre étant dans
    // Redis, le budget du COMPTE est déjà épuisé, où qu'il se présente.
    expect(await limiteurB.checkLimit('compte-1', BUDGET)).toBe(false);
  });

  it('les deux passerelles servent le même compte restant au même instant', async () => {
    const limiteurA = passerelleA.module.getSocketRateLimiter();
    const limiteurB = passerelleB.module.getSocketRateLimiter();

    await limiteurA.checkLimit('compte-2', BUDGET);
    await limiteurA.checkLimit('compte-2', BUDGET);

    const vuDepuisB = await limiteurB.getRateLimitInfo('compte-2', BUDGET);
    expect(vuDepuisB.remaining).toBe(1);
  });

  /**
   * Le constat se fait par `getRateLimitInfo`, qui est une QUESTION pure.
   *
   * Un `checkLimit` posé ici pour « voir » si ça passe DÉBITE : un geste refusé
   * coûte une unité partout dans le dépôt (#20795), si bien qu'une lecture par
   * refus laisserait le seau un jeton au-dessus du plafond et ferait échouer le
   * rendu qu'on mesure. C'est la forme « une garde conditionnée à ce qu'elle
   * garde » appliquée à un témoin — l'instrument changeait l'état mesuré.
   */
  it('un rendu fait sur A libère le jeton pour B — le crédit voyage aussi', async () => {
    const limiteurA = passerelleA.module.getSocketRateLimiter();
    const limiteurB = passerelleB.module.getSocketRateLimiter();

    const premier = await limiteurA.spend('compte-3', BUDGET);
    await limiteurA.spend('compte-3', BUDGET);
    await limiteurA.spend('compte-3', BUDGET);
    expect((await limiteurB.getRateLimitInfo('compte-3', BUDGET)).remaining).toBe(0);

    await limiteurA.giveBack('compte-3', BUDGET, premier.window);

    // Le seau est redescendu sous le plafond, et B le voit — puis le consomme.
    expect((await limiteurB.getRateLimitInfo('compte-3', BUDGET)).remaining).toBe(1);
    expect(await limiteurB.checkLimit('compte-3', BUDGET)).toBe(true);
    expect(await limiteurB.checkLimit('compte-3', BUDGET)).toBe(false);
  });

  /**
   * La fenêtre roule par EXPIRATION, et le témoin doit la laisser expirer.
   *
   * Un `flushall` au milieu modéliserait mal le défaut : il détruit la fenêtre
   * AVANT son terme, si bien que la suivante démarre dans la même seconde et
   * porte donc la même identité (`reset` est un instant epoch en secondes).
   * Le rendu la reconnaîtrait à tort — et le témoin accuserait l'identité
   * alors que c'est l'instrument qui est faux.
   *
   * En production une fenêtre ne disparaît que par sa durée de vie, donc sa
   * successeure se termine `windowMs` plus tard : les deux identités diffèrent
   * d'au moins une seconde, puisque AUCUN budget ne descend sous 1 000 ms —
   * invariant que `socket-rate-limiter-window-identity-21946.test.ts` gèle.
   */
  it('un rendu sur une fenêtre qui a ROULÉ est un no-op — jamais de dette', async () => {
    const limiteurA = passerelleA.module.getSocketRateLimiter();
    const COURT: RateLimitConfig = {
      maxRequests: 3,
      windowMs: 1_000,
      keyPrefix: 'socket:test:grappe-court',
    };

    const premier = await limiteurA.spend('compte-7', COURT);

    // On LAISSE la fenêtre expirer, puis une neuve charge son premier jeton.
    await new Promise((resolve) => setTimeout(resolve, 1_300));
    await limiteurA.spend('compte-7', COURT);
    expect((await limiteurA.getRateLimitInfo('compte-7', COURT)).remaining).toBe(2);

    await limiteurA.giveBack('compte-7', COURT, premier.window);

    // Créditer la fenêtre NEUVE lui offrirait un jeton qu'elle n'a jamais
    // chargé (#20795) : elle en porte toujours exactement un.
    expect((await limiteurA.getRateLimitInfo('compte-7', COURT)).remaining).toBe(2);
  });

  /**
   * LE CHEMIN NOMINAL DE #21945, ET IL N'ÉTAIT COUVERT PAR RIEN.
   *
   * Trouvé par l'audit adversarial du lot. Les deux suites unitaires tournent
   * sur le magasin MÉMOIRE, qui n'effleure pas l'échéance d'une entrée vivante ;
   * les témoins de ce fichier-ci ne descendaient jamais le compte à ZÉRO (ils
   * dépensent trois jetons et en rendent un). **La seule combinaison non
   * exercée était celle que les clients prescrivent** : un rejeu, son rendu, un
   * second rejeu, son rendu.
   *
   * Le défaut qu'elle révèle vivait dans `RedisStore.increment` : sa condition
   * de pose de durée de vie portait `count === amount`, vrai dès qu'un rendu
   * avait ramené le compte à zéro — donc la fenêtre était RALLONGÉE (58 797 ms
   * → 60 000) pendant que `resetAt` restait calculé sur l'ancien `ttl`.
   * L'identité rendue ne décrivait pas la fenêtre armée, et `giveBack` se
   * taisait : **le second rejeu perdait son jeton.**
   *
   * > Un invariant vérifié sur deux fenêtres VIVANTES ne dit rien d'une
   * > identité qui ne décrit pas la fenêtre qu'on vient d'armer. Le cliquet du
   * > lot gelait `windowMs >= 1000` — une précondition juste, et insuffisante.
   */
  it('deux rejeux de suite récupèrent CHACUN leur jeton, et la fenêtre ne se rallonge pas', async () => {
    const limiteur = passerelleA.module.getSocketRateLimiter();
    const cle = 'ratelimit:socket:test:grappe:compte-8';

    const premier = await limiteur.spend('compte-8', BUDGET);
    await limiteur.giveBack('compte-8', BUDGET, premier.window);
    expect(await passerelleA.redis.get(cle)).toBe('0');

    // La fenêtre doit avoir VIEILLI avant le second débit : c'est ce vieillissement
    // que le re-armement effaçait, et sans lui le défaut est invisible.
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    const ttlAvant = await passerelleA.redis.pttl(cle);

    const second = await limiteur.spend('compte-8', BUDGET);
    const ttlApres = await passerelleA.redis.pttl(cle);

    // La fenêtre est FIXE : elle ne se repousse pas au retour du compte à un.
    expect(ttlApres).toBeLessThanOrEqual(ttlAvant);

    // Et l'identité rendue décrit bien la fenêtre vivante, donc le rendu mord.
    await limiteur.giveBack('compte-8', BUDGET, second.window);
    expect(await passerelleA.redis.get(cle)).toBe('0');
  });

  it('un compte distinct garde son propre seau — la clé porte l’identité', async () => {
    const limiteurA = passerelleA.module.getSocketRateLimiter();
    const limiteurB = passerelleB.module.getSocketRateLimiter();

    await limiteurA.checkLimit('compte-4', BUDGET);
    await limiteurA.checkLimit('compte-4', BUDGET);
    await limiteurA.checkLimit('compte-4', BUDGET);

    expect(await limiteurB.checkLimit('compte-4', BUDGET)).toBe(false);
    expect(await limiteurB.checkLimit('compte-5', BUDGET)).toBe(true);
  });

  it('deux budgets distincts ne partagent pas de seau — le préfixe les sépare', async () => {
    const limiteurA = passerelleA.module.getSocketRateLimiter();
    const autre: RateLimitConfig = { maxRequests: 3, windowMs: 60_000, keyPrefix: 'socket:test:grappe-bis' };

    await limiteurA.checkLimit('compte-6', BUDGET);
    await limiteurA.checkLimit('compte-6', BUDGET);
    await limiteurA.checkLimit('compte-6', BUDGET);

    expect(await limiteurA.checkLimit('compte-6', BUDGET)).toBe(false);
    expect(await limiteurA.checkLimit('compte-6', autre)).toBe(true);
  });
});
