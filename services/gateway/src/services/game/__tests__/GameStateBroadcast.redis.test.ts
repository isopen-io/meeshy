/**
 * PERSONNE À L'ÉCOUTE, AVEC REDIS (#26477) — la passerelle servie a TOUJOURS l'adaptateur Redis, même seule. Ces témoins
 * montent de vraies passerelles sur un vrai Redis : un double ne dit pas ce que l'adaptateur répond.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, expect, it, jest } from '@jest/globals';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));

import { createServer, type Server as HTTPServer } from 'http';
import type { AddressInfo } from 'net';
import { Server as SocketIOServer } from 'socket.io';
import { io as connectClient, type Socket as ClientSocket } from 'socket.io-client';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { GameBlock } from '@meeshy/shared/types/game';
import { describeWithRedisServer } from '../../../__tests__/helpers/redis-server-suite';
import { startRedisServer, type RedisServerProcess } from '../../../__tests__/helpers/redis-server-process';
import { attachSocketIORedisAdapter, hasSocketIOClusterAdapter, type SocketIORedisAdapterHandle } from '../../../socketio/redis-adapter';
import { GameStateBroadcast } from '../GameStateBroadcast';

const USER = '68a000000000000000000001';
type Gateway = { readonly http: HTTPServer; readonly io: SocketIOServer; readonly adapter: SocketIORedisAdapterHandle; readonly port: number };

const until = async (probe: () => boolean): Promise<void> => {
  for (let i = 0; i < 250 && !probe(); i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
  if (!probe()) throw new Error('condition jamais atteinte');
};

async function startGateway(redisUrl: string): Promise<Gateway> {
  const http = createServer();
  const io = new SocketIOServer(http);
  const adapter = attachSocketIORedisAdapter(io, redisUrl)!;
  io.on('connection', async (socket) => {
    await socket.join(ROOMS.user((socket.handshake.auth as { uid: string }).uid));
    socket.emit('ready');
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  await until(() => adapter.isConnected());
  return { http, io, adapter, port: (http.address() as AddressInfo).port };
}

/** Annonce une frappe depuis cette passerelle, et attend la fin de son émission. */
async function announceFrom(gateway: Gateway): Promise<number> {
  const build = jest.fn(async () => ({ mint: { price: 653 } }) as unknown as GameBlock);
  const broadcast = new GameStateBroadcast({ io: () => gateway.io as never, build });
  broadcast.announce(USER, 'mint');
  await until(() => broadcast.pendingUsers() === 0);
  return build.mock.calls.length;
}

describeWithRedisServer('GameStateBroadcast — personne à l’écoute, avec Redis (#26477)', () => {
  const gateways: Gateway[] = [];
  const clients: ClientSocket[] = [];
  let redis: RedisServerProcess;

  const open = async (): Promise<Gateway> => {
    const gateway = await startGateway(`redis://127.0.0.1:${redis.port}`);
    gateways.push(gateway);
    return gateway;
  };

  beforeAll(async () => {
    redis = await startRedisServer();
  });

  afterAll(async () => {
    clients.forEach((client) => client.disconnect());
    await Promise.all(gateways.map(async ({ io, adapter }) => {
      await adapter.close();
      await io.close();
    }));
    await redis.stop();
  });

  it('une seule passerelle, aucun appareil : le bloc n’est pas construit ; un appareil sur une AUTRE passerelle : il part', async () => {
    const here = await open();
    expect(hasSocketIOClusterAdapter(here.io)).toBe(true);
    expect(await announceFrom(here)).toBe(0);

    const elsewhere = await open();
    expect(await announceFrom(here)).toBe(0);

    const client = connectClient(`http://127.0.0.1:${elsewhere.port}`, { transports: ['websocket'], auth: { uid: USER }, forceNew: true });
    clients.push(client);
    const received: string[] = [];
    client.on(SERVER_EVENTS.GAME_UPDATED, (payload: { reason: string }) => received.push(payload.reason));
    await new Promise<void>((resolve) => client.on('ready', () => resolve()));

    expect(await announceFrom(here)).toBe(1);
    await until(() => received.length === 1);
    expect(received).toEqual(['mint']);
  });
});
