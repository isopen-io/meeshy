/**
 * La preuve de réception, sur de VRAIES sockets (#26458).
 *
 * Un double de connexion dirait oui à tout. Ici un vrai client socket.io répond
 * — ou se tait, son fil TCP suspendu, comme un téléphone qui entre dans un
 * tunnel : la socket reste « ouverte » côté serveur et l'émission part dans le vide.
 *
 * @jest-environment node
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from '@jest/globals';
import { createServer, type Server as HTTPServer } from 'http';
import type { AddressInfo } from 'net';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import { receivedByDevice } from '../replayReceipt';

type WireSocket = { pause(): void; resume(): void };

const verdictWithin = <T>(verdict: Promise<T>, ms: number) =>
  Promise.race([verdict, new Promise<'sans réponse'>((resolve) => setTimeout(() => resolve('sans réponse'), ms))]);

describe('receivedByDevice — vraies sockets', () => {
  let httpServer: HTTPServer;
  let io: SocketIOServer;
  const clients: ClientSocket[] = [];
  const paused: WireSocket[] = [];

  beforeAll(async () => {
    httpServer = createServer();
    // Les réglages de production : aucun `ping` ordinaire ne tombe pendant ces témoins.
    io = new SocketIOServer(httpServer, { pingInterval: 25_000, pingTimeout: 20_000 });
    await new Promise<void>((resolve) => httpServer.listen(0, () => resolve()));
  });

  afterEach(() => {
    // Un fil resté suspendu ferait attendre 30 s la fermeture du WebSocket.
    paused.splice(0).forEach((wire) => wire.resume());
    clients.splice(0).forEach((client) => client.disconnect());
  });

  afterAll(async () => {
    await io.close();
  });

  const connect = async (transport: 'websocket' | 'polling') => {
    const accepted = new Promise<Socket>((resolve) => io.once('connection', resolve));
    const { port } = httpServer.address() as AddressInfo;
    const client = ioClient(`http://127.0.0.1:${port}`, { transports: [transport], reconnection: false, forceNew: true });
    clients.push(client);
    const server = await accepted;
    if (!client.connected) await new Promise<void>((resolve) => client.once('connect', () => resolve()));
    return { client, server };
  };

  const suspend = (client: ClientSocket): WireSocket => {
    const wire = (client.io.engine.transport as unknown as { ws: { _socket: WireSocket } }).ws._socket;
    wire.pause();
    paused.push(wire);
    return wire;
  };

  it.each(['websocket', 'polling'] as const)('%s : l\'appareil a reçu l\'émission AVANT que la preuve tombe', async (transport) => {
    const { client, server } = await connect(transport);
    const received: string[] = [];
    client.on('message:new', (payload: { id: string }) => received.push(payload.id));

    server.emit('message:new', { id: 'm-1' });
    const verdict = await verdictWithin(receivedByDevice(server, new AbortController().signal), 3_000);

    expect(verdict).toBe(true);
    expect(received).toEqual(['m-1']);
    expect(client.connected).toBe(true);
  });

  it('fil suspendu : aucune preuve tant que l\'appareil n\'a rien lu, et le refus tombe avec la socket', async () => {
    const { client, server } = await connect('websocket');
    suspend(client);

    server.emit('message:new', { id: 'm-1' });
    const verdict = receivedByDevice(server, new AbortController().signal);

    expect(await verdictWithin(verdict, 300)).toBe('sans réponse');
    server.disconnect(true);
    expect(await verdict).toBe(false);
  });

  it('un simple ralentissement n\'est pas une perte', async () => {
    const { client, server } = await connect('websocket');
    const received: string[] = [];
    client.on('message:new', (payload: { id: string }) => received.push(payload.id));
    const wire = suspend(client);
    server.emit('message:new', { id: 'm-1' });
    const verdict = receivedByDevice(server, new AbortController().signal);
    setTimeout(() => wire.resume(), 200);

    expect(await verdictWithin(verdict, 3_000)).toBe(true);
    expect(received).toEqual(['m-1']);
  });

  it('la main passe à une autre connexion : le refus tombe sans attendre la socket', async () => {
    const { client, server } = await connect('websocket');
    suspend(client);
    const giveUp = new AbortController();

    const verdict = receivedByDevice(server, giveUp.signal);
    giveUp.abort();

    expect(await verdict).toBe(false);
  });

  it('une socket déjà fermée n\'a rien reçu', async () => {
    const { server } = await connect('websocket');
    server.disconnect(true);

    expect(await receivedByDevice(server, new AbortController().signal)).toBe(false);
  });
});
