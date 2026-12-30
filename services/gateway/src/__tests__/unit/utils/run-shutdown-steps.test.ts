/**
 * L'arrêt ferme tout, même quand une fermeture échoue ou ne revient pas (#26468).
 */
import { describe, it, expect, jest } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';
import { runShutdownSteps } from '../../../utils/run-shutdown-steps';

const quiet = () => ({ info: jest.fn(), error: jest.fn() });

describe('runShutdownSteps', () => {
  it('une étape qui rejette et une étape qui lève n’empêchent aucune suivante, dans l’ordre donné', async () => {
    const closed: string[] = [];
    const steps = [
      { name: 'socket.io', stop: async () => { throw new Error('déjà fermé'); } },
      { name: 'tâches', stop: () => { throw new Error('minuterie absente'); } },
      { name: 'http', stop: async () => { closed.push('http'); } },
      { name: 'base', stop: () => closed.push('base') },
    ];

    await expect(runShutdownSteps(steps, quiet())).rejects.toThrow('socket.io, tâches');

    expect(closed).toEqual(['http', 'base']);
  });

  it('une étape qui ne revient jamais est abandonnée à son échéance, et la base se ferme quand même', async () => {
    const closeDatabase = jest.fn();

    const shutdown = runShutdownSteps(
      [
        { name: 'redis', stop: () => new Promise(() => undefined), deadlineMs: 20 },
        { name: 'base', stop: closeDatabase },
      ],
      quiet()
    );

    await expect(shutdown).rejects.toThrow('redis');
    expect(closeDatabase).toHaveBeenCalledTimes(1);
  });

  it('chaque étape attend la fin de la précédente ; sans échec, l’arrêt aboutit', async () => {
    const order: string[] = [];
    const slow = (name: string, ms: number) => ({
      name,
      stop: async () => {
        await new Promise<void>((resolve) => setTimeout(resolve, ms));
        order.push(name);
      },
    });

    await expect(runShutdownSteps([slow('a', 20), slow('b', 5), { name: 'jamais monté', stop: () => undefined }], quiet())).resolves.toBeUndefined();

    expect(order).toEqual(['a', 'b']);
  });
});

describe('MeeshyServer.closeServices', () => {
  const source = readFileSync(join(__dirname, '../../../server.ts'), 'utf8');
  const body = source.slice(source.indexOf('private async closeServices()'), source.indexOf('// APPLICATION BOOTSTRAP'));

  it('arrête tout ce que le démarrage a lancé, Redis après ceux qui y écrivent, la base en dernier', () => {
    const inOrder = [
      'this.socketIOHandler.close()',
      'flushNotificationsAtShutdown()',
      'this.backgroundJobs.stopAll()',
      'this.expiredMessagesCleanup.stop()',
      'this.translatorForget?.stop()',
      'this.atRestFileSweep?.stop()',
      'this.agentClient?.close()',
      'this.translationService.close()',
      'this.server.close()',
      'this.instanceCensus.stop()',
      'getCacheStore().close()',
      'this.prisma.$disconnect()',
    ].map((call) => body.indexOf(call));

    expect(inOrder.every((position) => position > -1)).toBe(true);
    expect([...inOrder].sort((a, b) => a - b)).toEqual(inOrder);
    expect(body).toContain('runShutdownSteps(');
    // Les clés s'effacent dans `stop()`, une fois tout fermé : un travail en cours peut encore sceller.
    expect(body).not.toContain('shutdownEncryptionService');
  });

  it('vide le tampon des interactions par paire après les sockets et avant la base, à 3 s', () => {
    const pairStep = body.indexOf("'Pair interaction flush'");
    const flush = body.indexOf('flushPendingPairInteractions(');
    const database = body.indexOf('this.prisma.$disconnect()');

    expect(pairStep).toBeGreaterThan(body.indexOf('this.socketIOHandler.close()'));
    expect(flush).toBeGreaterThan(pairStep);
    expect(flush).toBeLessThan(database);
    expect(body.slice(pairStep, database)).toContain('deadlineMs: 3_000');
  });
});
