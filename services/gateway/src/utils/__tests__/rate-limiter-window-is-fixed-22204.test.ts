/**
 * LA FENÊTRE D'UN DÉBIT EST FIXE, MÊME APRÈS UN RENDU (#22204)
 *
 * `RedisStore.increment` posait sa durée de vie sur
 * `count === amount || ttl === -1`. La première moitié voulait dire « premier
 * jeton, donc fenêtre neuve » ; elle est FAUSSE dès qu'un rendu existe, puisque
 * `decrement` ramène le compte à zéro en GARDANT la durée de vie (`KEEPTTL`).
 * L'`INCR` suivant rend donc `count === 1` sur une clé dont la fenêtre court
 * encore, et les deux branches sont vraies à la fois.
 *
 * ## Pourquoi un VRAI Redis, et pas le double de la suite voisine
 *
 * Le défaut vit dans l'interaction entre `INCR`, `PTTL` et `PEXPIRE` — trois
 * commandes dont seul Redis connaît la sémantique exacte. Le double de
 * `__tests__/unit/utils/rate-limiter.test.ts` créait d'ailleurs ses clés DÉJÀ
 * pourvues d'une échéance, si bien que `PTTL` ne rendait jamais `-1` : ses 72
 * témoins étaient verts au-dessus du défaut. Ce lot le fidélise, et pose ICI le
 * témoin que seul un vrai magasin peut porter.
 *
 * ## Et la séquence exercée est le chemin NOMINAL d'un budget à rendu
 *
 * `consume → release → consume` : c'est ce que fait `POST /auth/register` quand
 * un 400 rend la tentative (#5216), et `community-addition-budget` quand une
 * écriture n'a pas eu lieu. Aucun témoin du dépôt ne l'exerçait.
 *
 * Le saut hors CI n'est pas la décision de cette suite :
 * `describeWithRedisServer` en est le site unique (#21126).
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, afterAll, beforeEach } from '@jest/globals';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import Redis from 'ioredis';
import { describeWithRedisServer } from '../../__tests__/helpers/redis-server-suite';
import { createCustomRateLimiter } from '../rate-limiter';

describeWithRedisServer('La fenêtre d’un débit est FIXE, même après un rendu (#22204, vrai Redis)', () => {
  let redisProcess: ChildProcessWithoutNullStreams;
  let redis: Redis;

  const PREFIXE = 'test:fenetre-fixe';
  const BUDGET = { max: 20, windowMs: 60_000, keyPrefix: PREFIXE };
  const cleDe = (acteur: string): string => `ratelimit:${PREFIXE}:${acteur}`;

  beforeAll(async () => {
    const port = 20000 + Math.floor(Math.random() * 10000);
    redisProcess = spawn(
      'redis-server',
      ['--port', String(port), '--save', '', '--appendonly', 'no', '--bind', '127.0.0.1'],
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
    redis = new Redis(`redis://127.0.0.1:${port}`);
  }, 30_000);

  afterAll(() => {
    redis?.disconnect();
    redisProcess?.kill('SIGKILL');
  });

  beforeEach(async () => {
    await redis.flushall();
  });

  /**
   * La fenêtre doit avoir VIEILLI avant le second débit : c'est ce
   * vieillissement que le ré-armement effaçait, et sans lui le défaut est
   * invisible — les deux sémantiques rendent le même `pttl` à l'instant zéro.
   */
  it('un rendu puis un nouveau débit ne repoussent pas l’échéance', async () => {
    const limiteur = createCustomRateLimiter(BUDGET, redis);

    await limiteur.consume('acteur-1', 1);
    await limiteur.release('acteur-1', 1);
    expect(await redis.get(cleDe('acteur-1'))).toBe('0');

    await new Promise((resolve) => setTimeout(resolve, 1_200));
    const avant = await redis.pttl(cleDe('acteur-1'));

    await limiteur.consume('acteur-1', 1);
    const apres = await redis.pttl(cleDe('acteur-1'));

    expect(apres).toBeLessThanOrEqual(avant);
  });

  it('l’identité rendue décrit la fenêtre VIVANTE, pas celle d’avant', async () => {
    const limiteur = createCustomRateLimiter(BUDGET, redis);

    await limiteur.consume('acteur-2', 1);
    await limiteur.release('acteur-2', 1);
    await new Promise((resolve) => setTimeout(resolve, 1_200));

    const info = await limiteur.consume('acteur-2', 1);
    const echeance = Date.now() + (await redis.pttl(cleDe('acteur-2')));

    // `reset` est une seconde ENTIÈRE et l'échéance se relit quelques ms plus
    // tard : autour d'un changement de seconde, l'égalité stricte échouait au
    // hasard. Le jeu reste loin des 1 200 ms de l'ancienne fenêtre.
    const jeuMs = 250;
    expect(info).not.toBeNull();
    expect(info?.reset).toBeGreaterThanOrEqual(Math.ceil((echeance - jeuMs) / 1000));
    expect(info?.reset).toBeLessThanOrEqual(Math.ceil((echeance + jeuMs) / 1000));
  });

  /**
   * Le cas que la première moitié de la condition retirée croyait servir : une
   * clé NEUVE. `INCR` la crée sans durée de vie, donc `PTTL` rend `-1`, donc
   * `ttl < 0` arme — la fenêtre existe bien.
   */
  it('une clé NEUVE reçoit toujours sa durée de vie', async () => {
    const limiteur = createCustomRateLimiter(BUDGET, redis);

    await limiteur.consume('acteur-3', 1);

    const ttl = await redis.pttl(cleDe('acteur-3'));
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(BUDGET.windowMs);
  });

  /**
   * Et une clé qui a PERDU sa durée de vie la retrouve : c'est la seconde
   * moitié de la condition retirée, celle qui était juste, et le seul filet
   * contre une clé éternelle.
   */
  it('une clé sans durée de vie la retrouve au débit suivant', async () => {
    const limiteur = createCustomRateLimiter(BUDGET, redis);

    await limiteur.consume('acteur-4', 1);
    await redis.persist(cleDe('acteur-4'));
    expect(await redis.pttl(cleDe('acteur-4'))).toBe(-1);

    await limiteur.consume('acteur-4', 1);

    expect(await redis.pttl(cleDe('acteur-4'))).toBeGreaterThan(0);
  });

  it('la fenêtre finit par expirer, et le budget repart entier', async () => {
    const court = { max: 2, windowMs: 1_000, keyPrefix: 'test:fenetre-courte' };
    const limiteur = createCustomRateLimiter(court, redis);

    await limiteur.consume('acteur-5', 1);
    await limiteur.consume('acteur-5', 1);
    const sature = await limiteur.consume('acteur-5', 1);
    expect(sature?.retryAfter).toBeDefined();

    await new Promise((resolve) => setTimeout(resolve, 1_300));

    const apres = await limiteur.consume('acteur-5', 1);
    expect(apres?.retryAfter).toBeUndefined();
  });
});
