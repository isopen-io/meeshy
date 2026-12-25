/**
 * #26106 — la tenue de l'appel par UN appareil du compte vit dans le magasin
 * partagé : une seconde instance (autre nœud, ou le même après un redémarrage)
 * la lit, elle expire avec le battement de cœur, et un Redis muet se replie
 * sur la mémoire du nœud. C'est le MAGASIN qui est en cause, d'où un `redis-server` réel.
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, afterAll, afterEach, jest } from '@jest/globals';
import { spawn, type ChildProcess } from 'child_process';

jest.mock('../../../utils/logger', () => ({
  logger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { describeWithRedisServer } from '../../helpers/redis-server-suite';
import { RedisCacheStore } from '../../../services/CacheStore';
import {
  createCallDeviceHolders,
  CALL_DEVICE_HOLD_TTL_SECONDS,
} from '../../../socketio/call-device-holders';
import { withLocalRooms } from '../../helpers/call-room-io';

const CALLER_ID = 'caller-1';

type Listed = { readonly id: string; readonly handshake?: { readonly issued: number } };

/** Ce que rend l'adaptateur Redis : les sockets de TOUTE la grappe. */
const cluster = (sockets: () => ReadonlyArray<Listed>) =>
  withLocalRooms({ in: () => ({ fetchSockets: async () => sockets() }) }) as never;

const connectedBefore = (id: string): Listed => ({ id, handshake: { issued: Date.now() - 60_000 } });
const connectedAfter = (id: string): Listed => ({ id, handshake: { issued: Date.now() + 1_000 } });

let calls = 0;
const freshCall = () => `call-${++calls}-${Date.now()}`;

describeWithRedisServer('createCallDeviceHolders — la tenue vit dans Redis (#26106)', () => {
  let server: ChildProcess;
  const port = 20000 + Math.floor(Math.random() * 10000);
  const url = `redis://127.0.0.1:${port}`;
  const stores: RedisCacheStore[] = [];

  const openStore = async (at: string = url): Promise<RedisCacheStore> => {
    const store = new RedisCacheStore(at);
    stores.push(store);
    for (let attempt = 0; attempt < 100 && store.getNativeClient()?.status !== 'ready'; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
    return store;
  };

  beforeAll(() => {
    server = spawn('redis-server', ['--port', String(port), '--save', '', '--appendonly', 'no', '--bind', '127.0.0.1']);
  });

  afterEach(async () => {
    await Promise.all(stores.splice(0).map((store) => store.close()));
  });

  afterAll(() => {
    server.kill('SIGKILL');
  });

  const claim = (callId: string, socketId: string, listed: () => ReadonlyArray<Listed>, onRing?: boolean) => ({
    io: cluster(listed),
    callId,
    userId: 'callee-1',
    initiatorId: CALLER_ID,
    socketId,
    onRing,
  });

  const both = () => [connectedBefore('socket-A'), connectedBefore('socket-B')];

  it('la seconde instance perd : sa réponse, son signal et sa jointure sont refusés', async () => {
    const callId = freshCall();
    const nodeA = createCallDeviceHolders({ store: await openStore() });
    const nodeB = createCallDeviceHolders({ store: await openStore() });

    expect(await nodeA.refusesAnswer({ ...claim(callId, 'socket-A', both), alreadyAnswered: false })).toBe(false);
    expect(await nodeB.refusesAnswer({ ...claim(callId, 'socket-B', both), alreadyAnswered: false })).toBe(true);
    expect(await nodeB.refusesSignal(claim(callId, 'socket-B', both))).toBe(true);
    expect(await nodeB.refusesJoin(claim(callId, 'socket-B', both))).toBe(true);
  });

  it('deux réponses simultanées sur deux nœuds : une seule se relaie', async () => {
    const callId = freshCall();
    const nodeA = createCallDeviceHolders({ store: await openStore() });
    const nodeB = createCallDeviceHolders({ store: await openStore() });

    const verdicts = await Promise.all([
      nodeA.refusesAnswer({ ...claim(callId, 'socket-A', both), alreadyAnswered: false }),
      nodeB.refusesAnswer({ ...claim(callId, 'socket-B', both), alreadyAnswered: false }),
    ]);

    expect([...verdicts].sort()).toEqual([false, true]);
  });

  it('après un redémarrage, la tenue est la même : la sonnerie reste refusée', async () => {
    const callId = freshCall();
    const before = createCallDeviceHolders({ store: await openStore() });
    await before.refusesAnswer({ ...claim(callId, 'socket-A', both), alreadyAnswered: false });

    const after = createCallDeviceHolders({ store: await openStore() });

    expect(await after.refusesJoin(claim(callId, 'socket-B', both, true))).toBe(true);
    expect(await after.refusesAnswer({ ...claim(callId, 'socket-B', both), alreadyAnswered: true })).toBe(true);
  });

  it("la tenue expire à l'échéance du battement de cœur, et le battement du détenteur seul la repousse", async () => {
    const callId = freshCall();
    const store = await openStore();
    const holders = createCallDeviceHolders({ store });
    await holders.refusesAnswer({ ...claim(callId, 'socket-A', both), alreadyAnswered: false });
    const redis = store.getNativeClient()!;
    const key = `call:device-holder:${callId}:callee-1`;

    expect(await redis.ttl(key)).toBeGreaterThan(CALL_DEVICE_HOLD_TTL_SECONDS - 5);

    await redis.expire(key, 40);
    await createCallDeviceHolders({ store }).beat({ callId, userId: 'callee-1', socketId: 'socket-B' });
    expect(await redis.ttl(key)).toBeLessThanOrEqual(40);

    await createCallDeviceHolders({ store }).beat({ callId, userId: 'callee-1', socketId: 'socket-A' });
    expect(await redis.ttl(key)).toBeGreaterThan(40);

    await redis.pexpire(key, 20);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(await createCallDeviceHolders({ store }).refusesJoin(claim(callId, 'socket-B', both))).toBe(false);
  });

  it("l'appel terminé pour tous efface la clé", async () => {
    const callId = freshCall();
    const store = await openStore();
    const holders = createCallDeviceHolders({ store });
    await holders.refusesAnswer({ ...claim(callId, 'socket-A', both), alreadyAnswered: false });

    holders.forgetCall(callId);
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(await store.getNativeClient()!.exists(`call:device-holder:${callId}:callee-1`)).toBe(0);
  });

  it("la fin servie par un autre nœud efface aussi la clé", async () => {
    const callId = freshCall();
    const store = await openStore();
    await createCallDeviceHolders({ store }).refusesAnswer({ ...claim(callId, 'socket-A', both), alreadyAnswered: false });

    createCallDeviceHolders({ store: await openStore(), participantsOf: async () => ['callee-1'] }).forgetCall(callId);
    await new Promise((resolve) => setTimeout(resolve, 80));

    expect(await store.getNativeClient()!.exists(`call:device-holder:${callId}:callee-1`)).toBe(0);
  });

  it('un listage en échec à la désignation ne fait jamais refuser la socket neuve du gagnant', async () => {
    const callId = freshCall();
    const holders = createCallDeviceHolders({ store: await openStore() });
    const failing = withLocalRooms({ in: () => ({ fetchSockets: async () => { throw new Error('adapter timeout'); } }) }) as never;
    await holders.refusesAnswer({ ...claim(callId, 'socket-A', both), io: failing, alreadyAnswered: false });
    const stillListed = () => [connectedBefore('socket-A'), connectedAfter('socket-A2'), connectedBefore('socket-B')];

    expect(await holders.refusesJoin(claim(callId, 'socket-B', stillListed))).toBe(true);
    expect(await holders.refusesJoin(claim(callId, 'socket-A2', stillListed))).toBe(false);
  });

  it('Redis muet : la désignation se replie sur la mémoire du nœud, l’appel se décroche et l’autre appareil reste dehors', async () => {
    const callId = freshCall();
    const deaf = createCallDeviceHolders({ store: await openStore('redis://127.0.0.1:1') });

    expect(await deaf.refusesAnswer({ ...claim(callId, 'socket-A', both), alreadyAnswered: false })).toBe(false);
    expect(await deaf.refusesAnswer({ ...claim(callId, 'socket-B', both), alreadyAnswered: true })).toBe(true);
    expect(await deaf.refusesJoin(claim(callId, 'socket-B', both))).toBe(true);
  });

  it('Redis muet après la désignation : le détenteur connu de ce nœud continue, l’autre appareil reste dehors', async () => {
    const callId = freshCall();
    const store = await openStore();
    const holders = createCallDeviceHolders({ store });
    await holders.refusesAnswer({ ...claim(callId, 'socket-A', both), alreadyAnswered: false });
    store.getNativeClient()!.disconnect();

    expect(await holders.refusesAnswer({ ...claim(callId, 'socket-A', both), alreadyAnswered: true })).toBe(false);
    expect(await holders.refusesAnswer({ ...claim(callId, 'socket-B', both), alreadyAnswered: true })).toBe(true);
    expect(await holders.refusesJoin(claim(callId, 'socket-B', both))).toBe(true);
  });
});
