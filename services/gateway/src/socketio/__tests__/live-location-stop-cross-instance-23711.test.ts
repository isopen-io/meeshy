/**
 * #23711 — L'ORDRE D'ARRÊT TRAVERSE DEUX VRAIES INSTANCES, sur un
 * `redis-server` RÉEL.
 *
 * Son aîné (#23600) prouve que le REGISTRE traverse la grappe par
 * `FETCH_SOCKETS`. Celui-ci prouve l'autre transport, `serverSideEmit`, et
 * aucun double ne peut rendre ce verdict : les trois propriétés dont dépend ce
 * lot sont dans `@socket.io/redis-adapter`, pas dans notre code.
 *
 * | la propriété | ce que le lot en fait |
 * |---|---|
 * | l'ordre ATTEINT les autres nœuds | c'est la correction elle-même |
 * | il **n'ÉCHO PAS** à l'émetteur (`if (request.uid === this.uid) return`) | le nœud qui reçoit le verbe a déjà fait son effet local ; un écho le referait, et pour `expire-member` il rediffuserait |
 * | la charge traverse `JSON.stringify` | l'ordre est PLAT, et ses identifiants sont des chaînes — un champ typé y arriverait dégradé (c'est la leçon des épochs de #23600) |
 *
 * Et il prouve une quatrième chose, qui n'est pas dans l'adaptateur mais à la
 * jointure : **`hasSocketIOClusterAdapter` dit VRAI pour un serveur réellement
 * attaché**, donc le défaut de production (`interServer` non fourni) résout
 * bien un canal. Les deux moitiés du discriminant sont vérifiées séparément
 * ailleurs ; ici elles se rencontrent.
 *
 * Qu'un `redis-server` manquant saute ou ROUGISSE n'est pas la décision de
 * cette suite : `describeWithRedisServer` en est le site unique (#21126).
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, afterAll } from '@jest/globals';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { Server as HTTPServer, createServer } from 'http';
import { AddressInfo } from 'net';
import { Server as SocketIOServer } from 'socket.io';
import Redis from 'ioredis';
import { attachSocketIORedisAdapter, hasSocketIOClusterAdapter, type SocketIORedisAdapterHandle } from '../redis-adapter';
import {
  applyLiveLocationStopOrder,
  listenLiveLocationStopOrders,
  liveLocationInterServerOf,
  relayLiveLocationStop,
  type LiveLocationStopOrder,
  type LiveLocationStopTarget,
} from '../liveLocationStopRelay';
import { describeWithRedisServer } from '../../__tests__/helpers/redis-server-suite';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const CONV = 'conv-23711';
const SHARER = 'alice-23711';

type Instance = {
  httpServer: HTTPServer;
  io: SocketIOServer;
  port: number;
  adapterHandle: SocketIORedisAdapterHandle;
};

async function startInstance(redisUrl: string): Promise<Instance> {
  const httpServer = createServer();
  const io = new SocketIOServer(httpServer, { path: '/socket.io/' });
  const adapterHandle = attachSocketIORedisAdapter(io, redisUrl);
  if (!adapterHandle) throw new Error('attachSocketIORedisAdapter returned null — the URL was not honored');
  const port: number = await new Promise((resolve) => {
    httpServer.listen(0, () => resolve((httpServer.address() as AddressInfo).port));
  });
  return { httpServer, io, port, adapterHandle };
}

async function stopInstance(instance: Instance): Promise<void> {
  await new Promise<void>((resolve) => instance.httpServer.close(() => resolve()));
  instance.io.close();
  await instance.adapterHandle.close();
}

/** Un registre d'ordres reçus, tenu comme le handler tiendrait sa carte. */
function recordingTarget() {
  const applied: Array<{ effect: string; args: readonly unknown[] }> = [];
  const target: LiveLocationStopTarget = {
    closeSilently: (...args) => applied.push({ effect: 'closeSilently', args }),
    expireMember: (...args) => applied.push({ effect: 'expireMember', args }),
    expireConversation: (...args) => applied.push({ effect: 'expireConversation', args }),
    // #23722 — la QUATRIÈME forme, enregistrée comme les trois autres.
    cutPairLocally: (...args) => applied.push({ effect: 'cutPairLocally', args }),
  };
  return { target, applied };
}

describeWithRedisServer('#23711 — l’ordre d’arrêt traverse la grappe (vrai Redis)', () => {
  let redisProcess: ChildProcessWithoutNullStreams;
  let instanceA: Instance;
  let instanceB: Instance;

  beforeAll(async () => {
    const redisPort = 20000 + Math.floor(Math.random() * 10000);
    const redisUrl = `redis://127.0.0.1:${redisPort}`;
    redisProcess = spawn(
      'redis-server',
      ['--port', String(redisPort), '--save', '', '--appendonly', 'no', '--bind', '127.0.0.1'],
      { stdio: 'pipe' },
    );

    await new Promise<void>((resolve, reject) => {
      const probe = new Redis(redisUrl, { retryStrategy: (times) => (times > 50 ? null : 100), lazyConnect: true });
      const timeout = setTimeout(() => {
        probe.disconnect();
        reject(new Error(`Spawned redis-server on port ${redisPort} never became reachable`));
      }, 8000);
      probe.on('ready', () => {
        clearTimeout(timeout);
        probe.disconnect();
        resolve();
      });
      probe.on('error', () => undefined);
      probe.connect().catch(() => undefined);
    });

    [instanceA, instanceB] = await Promise.all([startInstance(redisUrl), startInstance(redisUrl)]);
    const deadline = Date.now() + 5000;
    while (!instanceA.adapterHandle.isConnected() || !instanceB.adapterHandle.isConnected()) {
      if (Date.now() > deadline) throw new Error('Redis adapter clients never became ready');
      await sleep(50);
    }
  }, 20000);

  afterAll(async () => {
    await Promise.all([stopInstance(instanceA), stopInstance(instanceB)]);
    redisProcess.kill('SIGKILL');
  }, 20000);

  /** Émet depuis A, attend que B ait appliqué, et rend ce que CHACUN a vu. */
  async function relayFromA(order: LiveLocationStopOrder) {
    const onB = recordingTarget();
    const onA = recordingTarget();
    const offB = listenLiveLocationStopOrders(liveLocationInterServerOf(instanceB.io, hasSocketIOClusterAdapter), onB.target, (error) => {
      throw error;
    });
    const offA = listenLiveLocationStopOrders(liveLocationInterServerOf(instanceA.io, hasSocketIOClusterAdapter), onA.target, (error) => {
      throw error;
    });
    try {
      relayLiveLocationStop(liveLocationInterServerOf(instanceA.io, hasSocketIOClusterAdapter), order, (error) => {
        throw error;
      });
      const deadline = Date.now() + 5000;
      while (onB.applied.length === 0 && Date.now() < deadline) await sleep(25);
      // Laisser passer un éventuel écho avant de conclure qu'il n'y en a pas.
      await sleep(150);
      return { surB: onB.applied, surA: onA.applied };
    } finally {
      offB();
      offA();
    }
  }

  it('un serveur réellement attaché EST un canal — le défaut de production en résout un', () => {
    expect(hasSocketIOClusterAdapter(instanceA.io)).toBe(true);
    expect(liveLocationInterServerOf(instanceA.io, hasSocketIOClusterAdapter)).toBe(instanceA.io);
  });

  it('l’arrêt explicite atteint l’AUTRE nœud, et ne revient pas à l’émetteur', async () => {
    const { surB, surA } = await relayFromA({ kind: 'stopped', conversationId: CONV, userId: SHARER });

    expect(surB).toEqual([{ effect: 'closeSilently', args: [CONV, SHARER] }]);
    // Le non-écho n'est pas un détail de confort : l'émetteur a DÉJÀ fait son
    // effet local, et pour `expire-member` un écho rediffuserait la
    // rétractation une seconde fois.
    expect(surA).toEqual([]);
  }, 20000);

  it('la SORTIE d’un membre traverse avec sa forme, pas celle de l’arrêt', async () => {
    const { surB } = await relayFromA({ kind: 'expire-member', conversationId: CONV, userId: SHARER });
    expect(surB).toEqual([{ effect: 'expireMember', args: [CONV, SHARER] }]);
  }, 20000);

  it('la CLÔTURE traverse sans compte — la forme à deux champs survit au transport', async () => {
    const { surB } = await relayFromA({ kind: 'expire-conversation', conversationId: CONV });
    expect(surB).toEqual([{ effect: 'expireConversation', args: [CONV] }]);
  }, 20000);

  it('la charge traverse `JSON.stringify` — un champ typé y arriverait DÉGRADÉ', async () => {
    const recu: unknown[] = [];
    const off = listenLiveLocationStopOrders(
      liveLocationInterServerOf(instanceB.io, hasSocketIOClusterAdapter),
      recordingTarget().target,
      (error) => {
        throw error;
      },
    );
    // Une seconde écoute, sur le MÊME événement, qui garde la charge BRUTE.
    instanceB.io.on('location:live-stop-order', (payload: unknown) => recu.push(payload));
    try {
      // La forme NAÏVE : un ordre qui porterait l'instant de l'arrêt.
      instanceA.io.serverSideEmit('location:live-stop-order', {
        kind: 'stopped',
        conversationId: CONV,
        userId: SHARER,
        stoppedAt: new Date('2026-12-13T08:00:00.000Z'),
      } as never);
      const deadline = Date.now() + 5000;
      while (recu.length === 0 && Date.now() < deadline) await sleep(25);

      const [ordre] = recu as Array<Record<string, unknown>>;
      expect(typeof ordre.stoppedAt).toBe('string');
      expect(ordre.stoppedAt instanceof Date).toBe(false);
      // Et les trois champs de l'ordre RÉEL, eux, arrivent intacts : c'est tout
      // l'intérêt d'une charge plate de chaînes.
      expect(ordre).toMatchObject({ kind: 'stopped', conversationId: CONV, userId: SHARER });
      // La forme dégradée reste ADMISE par le schéma — elle ne porte qu'un
      // champ de plus — donc l'ordre s'applique quand même : le lot ne dépend
      // d'aucun champ typé, et c'est la décision, pas la chance.
      const { target, applied } = recordingTarget();
      applyLiveLocationStopOrder(target, ordre);
      expect(applied).toEqual([{ effect: 'closeSilently', args: [CONV, SHARER] }]);
    } finally {
      off();
      instanceB.io.removeAllListeners('location:live-stop-order');
    }
  }, 20000);
});
