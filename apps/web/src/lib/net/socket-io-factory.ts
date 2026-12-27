import { io, type Manager } from 'socket.io-client';

import type { SocketAuth, SocketClient } from './socket';

/**
 * LA FABRIQUE RÉELLE (#5793) — le SEUL fichier du dépôt qui importe
 * `socket.io-client`. Statique, mais atteint UNIQUEMENT par `api/realtime.ts`
 * (chargé en `import()` après la première peinture, `main.tsx`) : c'est ce
 * qui tient les ~13 Ko gzip de la bibliothèque hors du socle (§ 7 de la
 * spécification #5793 ; `vite.config.ts` § `manualChunks` la nomme `socketio`
 * pour que le gate de poids désigne un coupable si elle grossit).
 *
 * Miroir `MessageSocketManager.swift` (§ 1.1 de la spécification) :
 *  - poignée de main par `auth`, jamais un en-tête (`net/socket.ts`) ;
 *  - reconnexion INFINIE, 1 s → 16 s, gigue ±20 % (le comportement PAR DÉFAUT
 *    de `socket.io-client` applique la gigue AVANT le plafond, exactement ce
 *    que le doc-comment iOS exige) ;
 *  - WEBSOCKET D'ABORD, polling en repli (#26648) — voir `preferWebSocket` ;
 *  - `autoConnect: false` — c'est `createRealtimeConnection` (`api/socket.ts`)
 *    qui décide QUAND se connecter, jamais cette fabrique à sa construction.
 *
 * `base === ''` (DEV, proxy Vite) passe `undefined` à `io()` : même origine
 * que le document, comme `api/client.ts` le fait déjà pour `fetch`.
 */
/**
 * LA POIGNÉE DE MAIN (#9611) — le crédential, et ce que le client déclare de
 * lui-même sous `client` (`CLIENT_SESSION_AUTH_KEY`, que le témoin relit par
 * le lecteur de la passerelle) : la liste CORS de Socket.IO est fermée, la
 * socket ne peut pas porter les en-têtes `X-Meeshy-*`.
 */
export function handshakeAuth(
  auth: SocketAuth,
  declared: Readonly<Record<string, string>>,
): { readonly token?: string; readonly sessionToken: string; readonly client?: Readonly<Record<string, string>> } {
  const base = auth.token === undefined ? { sessionToken: auth.sessionToken } : { token: auth.token, sessionToken: auth.sessionToken };
  return Object.keys(declared).length === 0 ? base : { ...base, client: declared };
}

/** Le temps laissé à une montée WebSocket directe avant de repasser par le polling. */
export const DIRECT_TIMEOUT_MS = 5_000;
/** Le délai de connexion par défaut de `socket.io-client`, rendu au polling. */
const POLLING_TIMEOUT_MS = 20_000;

/**
 * **WEBSOCKET D'ABORD, POLLING EN REPLI** (#26648) — ouvrir en polling coûtait
 * 3 à 6 requêtes HTTP à chaque connexion avant la montée.
 *
 * Deux échecs, deux replis. Un WebSocket REFUSÉ lève une erreur :
 * `tryAllTransports` essaie le polling dans la même tentative. Une montée qui
 * PEND derrière un proxy n'en lève aucune, et le gestionnaire la retenterait
 * en premier à chaque reconnexion : passé `directTimeoutMs`, le polling reprend
 * la tête. Il la garde jusqu'à ce qu'une montée réussie prouve que ce réseau
 * laisse passer le WebSocket — un onglet qui a changé de réseau y revient seul.
 */
function preferWebSocket(manager: Manager, directTimeoutMs: number): void {
  const lead = (websocket: boolean): void => {
    manager.opts.transports = websocket ? ['websocket', 'polling'] : ['polling', 'websocket'];
    manager.timeout(websocket ? directTimeoutMs : POLLING_TIMEOUT_MS);
  };
  lead(true);
  manager.on('error', (error) => {
    if (error.message === 'timeout') lead(false);
  });
  manager.on('open', () => {
    manager.engine.once('upgrade', () => lead(true));
  });
}

export const createSocketIOClient = ({
  base,
  auth,
  directTimeoutMs = DIRECT_TIMEOUT_MS,
}: {
  readonly base: string;
  readonly auth: SocketAuth;
  readonly directTimeoutMs?: number;
}): SocketClient => {
  const socket = io(base === '' ? undefined : base, {
    path: '/socket.io/',
    tryAllTransports: true,
    /* Relue à CHAQUE (re)connexion, chargée à la demande (`client-session.ts`) ;
       un chargement refusé n'empêche pas de se connecter. */
    auth: (callback) => {
      void import('./client-session')
        .then(({ learnedClientAuth }) => learnedClientAuth())
        .catch(() => ({}))
        .then((declared) => callback(handshakeAuth(auth, declared)));
    },
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 16000,
    randomizationFactor: 0.2,
    reconnectionAttempts: Number.POSITIVE_INFINITY,
    autoConnect: false,
  });
  preferWebSocket(socket.io, directTimeoutMs);

  const client: SocketClient = {
    get connected() {
      return socket.connected;
    },
    /* `connect()` PENDANT LE BACKOFF TENTE TOUT DE SUITE (#8839) —
       `socket.io-client` l'ignore tant qu'il attend sa prochaine tentative
       (`if (!this.io._reconnecting) this.io.open()`) : le retour au premier
       plan ou au réseau attendait jusqu'à 16 s. `disconnect()` annule
       l'attente, `connect()` rouvre aussitôt — miroir `forceReconnect()` iOS. */
    connect: () => {
      if (socket.connected) return;
      if (socket.io._reconnecting) socket.disconnect();
      socket.connect();
    },
    disconnect: () => socket.disconnect(),
    /* Fermer le MOTEUR (pas la socket) est une coupure de transport : le
       serveur l'entend comme une perte de réseau, pas comme un départ voulu,
       et `connect()` saute le backoff que la fermeture vient d'armer. */
    recycle: () => {
      if (socket.connected) socket.io.engine.close();
      client.connect();
    },
    on: (event, handler) => {
      socket.on(event, handler as (...args: readonly unknown[]) => void);
    },
    off: (event, handler) => {
      socket.off(event, handler as (...args: readonly unknown[]) => void);
    },
    emit: (event, payload) => {
      socket.emit(event, payload);
    },
    emitWithAck: (event, payload, timeoutMs) => socket.timeout(timeoutMs).emitWithAck(event, payload),
  };
  return client;
};
