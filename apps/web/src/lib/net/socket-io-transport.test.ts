import { afterEach, describe, expect, test } from 'bun:test';

import { createSocketIOClient } from './socket-io-factory';

/**
 * **LE TEMPS RÉEL S'OUVRE EN WEBSOCKET, ET LE POLLING EN RESTE LE REPLI**
 * (#26648). Une passerelle engine.io minimale, au vrai protocole, sous trois
 * réseaux : celui qui laisse passer le WebSocket, celui qui le refuse, et le
 * proxy qui laisse pendre la montée sans jamais répondre — le seul que
 * `tryAllTransports` ne voit pas, puisqu'aucune erreur ne s'y lève.
 */
type Network = 'open' | 'refused' | 'hanging';

/** Ce que ce témoin emploie du serveur de Bun, dont le dépôt n'installe pas les types. */
type Peer = { readonly data: { readonly probing: boolean }; readonly send: (packet: string) => void };
type EngineServer = { readonly port: number; readonly stop: (closeActive: boolean) => unknown; readonly upgrade: (request: Request, options: { readonly data: Peer['data'] }) => boolean };
type Serve = (options: {
  readonly port: number;
  readonly hostname: string;
  readonly fetch: (request: Request, self: EngineServer) => Promise<Response | undefined>;
  readonly websocket: { readonly open: (peer: Peer) => void; readonly message: (peer: Peer, raw: unknown) => void };
}) => EngineServer;
const { serve } = (globalThis as unknown as { readonly Bun: { readonly serve: Serve } }).Bun;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const handshake = (sid: string, upgrades: readonly string[]): string =>
  `0${JSON.stringify({ sid, upgrades, pingInterval: 25_000, pingTimeout: 20_000, maxPayload: 1_000_000 })}`;

function engineServer(network: { current: Network }) {
  const opened = { websocket: 0, polling: 0 };
  const queues = new Map<string, string[]>();
  const server = serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request, self) {
      const query = new URL(request.url).searchParams;
      const sid = query.get('sid');
      if (query.get('transport') === 'websocket') {
        if (sid === null) opened.websocket += 1;
        if (network.current === 'refused') return new Response('', { status: 400 });
        if (network.current === 'hanging') return new Promise<Response>(() => undefined);
        return self.upgrade(request, { data: { probing: sid !== null } }) ? undefined : new Response('', { status: 400 });
      }
      if (sid === null) {
        opened.polling += 1;
        const id = `s${opened.polling}`;
        queues.set(id, []);
        return new Response(handshake(id, ['websocket']));
      }
      const queue = queues.get(sid) ?? [];
      if (request.method === 'POST') {
        if ((await request.text()).startsWith('40')) queue.push(`40{"sid":"n-${sid}"}`);
        return new Response('ok');
      }
      for (let waited = 0; queue.length === 0 && waited < 100; waited += 1) await sleep(5);
      return new Response(queue.splice(0).join('\x1e') || '6');
    },
    websocket: {
      open: (ws) => {
        if (!ws.data.probing) ws.send(handshake('w', []));
      },
      message: (ws, raw) => {
        const packet = String(raw);
        if (packet === '2probe') ws.send('3probe');
        if (packet.startsWith('40')) ws.send('40{"sid":"n-w"}');
      },
    },
  });
  return { base: `http://127.0.0.1:${server.port}`, opened, server };
}

const running: { stop(): void }[] = [];
afterEach(() => running.splice(0).forEach((it) => it.stop()));

function open(network: Network) {
  const current = { current: network };
  const { base, opened, server } = engineServer(current);
  const client = createSocketIOClient({ base, auth: { token: 't', sessionToken: '' }, directTimeoutMs: 80 });
  const connects = { count: 0 };
  client.on('connect', () => {
    connects.count += 1;
  });
  running.push({
    stop: () => {
      client.disconnect();
      void server.stop(true);
    },
  });
  const connected = async (times: number): Promise<void> => {
    for (let waited = 0; connects.count < times && waited < 300; waited += 1) await sleep(10);
    expect(connects.count).toBe(times);
  };
  return { client, opened, connected, network: current };
}

describe('la connexion s’ouvre en WebSocket (#26648)', () => {
  test('réseau ouvert : une poignée de main WebSocket, aucune requête de long-polling', async () => {
    const { client, opened, connected } = open('open');
    client.connect();
    await connected(1);
    expect(opened).toEqual({ websocket: 1, polling: 0 });
  });

  test('WebSocket refusé : le polling prend le relais dans la même tentative', async () => {
    const { client, opened, connected } = open('refused');
    client.connect();
    await connected(1);
    expect(opened).toEqual({ websocket: 1, polling: 1 });
  });

  test('montée qui pend sans erreur : le polling prend le relais, et la reconnexion ne repaie pas l’attente', async () => {
    const { client, opened, connected } = open('hanging');
    client.connect();
    await connected(1);
    expect(opened).toEqual({ websocket: 1, polling: 1 });

    client.recycle?.();
    await connected(2);
    expect(opened).toEqual({ websocket: 1, polling: 2 });
  });

  test('le réseau redevenu ouvert, une montée réussie rend l’ouverture directe', async () => {
    const { client, opened, connected, network } = open('hanging');
    client.connect();
    await connected(1);
    network.current = 'open';
    client.recycle?.();
    await connected(2);
    await sleep(100);

    client.recycle?.();
    await connected(3);
    expect(opened).toEqual({ websocket: 2, polling: 2 });
  });
});
