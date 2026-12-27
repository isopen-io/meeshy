import { socketStillAlive } from './utils/socketStillAlive';

type EnginePacket = { readonly type?: string };

type EngineConnection = {
  readonly protocol?: number;
  on(event: 'packet', listener: (packet: EnginePacket) => void): unknown;
  off(event: 'packet', listener: (packet: EnginePacket) => void): unknown;
  sendPacket?(type: 'ping'): void;
};

/** Ce qu'on lit d'une socket : sa vie et sa connexion, jamais un événement du client. */
export type ReplaySocket = {
  readonly connected: boolean;
  readonly conn: unknown;
  on(event: 'disconnect', listener: () => void): unknown;
  off(event: 'disconnect', listener: () => void): unknown;
};

/** Le premier `pong` peut répondre à un `ping` parti AVANT l'émission ; le second, non. */
const PONGS_PROVING_RECEIPT = 2;

/** Engine.IO 3 : c'est le client qui pingue, le serveur n'a rien à lui demander. */
const CLIENT_PINGS_PROTOCOL = 3;

/**
 * L'appareil a-t-il reçu ce qu'on vient de lui émettre ? (#26458)
 *
 * Aucun client n'accuse réception d'un `message:new`, et le lui demander
 * laisserait les versions installées sans réponse. Le moteur, lui, répond déjà
 * à tout `ping` : sur une connexion ordonnée, le `pong` d'un `ping` parti APRÈS
 * l'émission prouve que l'émission est arrivée. `sendPacket` est privé chez
 * Engine.IO ; s'il disparaît, les `ping` ordinaires (toutes les 25 s) suffisent,
 * et la réponse vient seulement plus tard.
 *
 * Rend `false` si la socket se ferme ou si `giveUp` tombe avant.
 */
export function receivedByDevice(socket: ReplaySocket, giveUp: AbortSignal): Promise<boolean> {
  if (!socketStillAlive(socket) || giveUp.aborted) return Promise.resolve(false);
  const conn = socket.conn as EngineConnection;
  if (conn.protocol === CLIENT_PINGS_PROTOCOL) return Promise.resolve(true);

  return new Promise((resolve) => {
    let pongs = 0;
    const settle = (received: boolean): void => {
      conn.off('packet', onPacket);
      socket.off('disconnect', onLost);
      giveUp.removeEventListener('abort', onLost);
      resolve(received);
    };
    const onLost = (): void => settle(false);
    const onPacket = (packet: EnginePacket): void => {
      if (packet?.type !== 'pong') return;
      pongs += 1;
      if (pongs === PONGS_PROVING_RECEIPT) settle(true);
      else conn.sendPacket?.('ping');
    };
    conn.on('packet', onPacket);
    socket.on('disconnect', onLost);
    giveUp.addEventListener('abort', onLost);
    conn.sendPacket?.('ping');
  });
}
