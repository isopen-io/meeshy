/**
 * #23687 — LA FENÊTRE D'ENTRELACEMENT QU'UNE LECTURE DE GRAPPE OUVRE, ET CE
 * QUI LA FERME.
 *
 * #23599 a rendu `isHere` conscient de la grappe, donc ASYNCHRONE. Trois sites
 * tiraient un invariant de sa synchronie — ils se tenaient entre une mutation
 * SYNCHRONE du registre et la décision qui en dépend —, et l'un d'eux ÉCRIVAIT
 * son argument de correction : « les mutations du registre sont SYNCHRONES,
 * donc atomiques vis-à-vis de la boucle d'événements, et le seul `await` vient
 * après elles ».
 *
 * > **Rendre une lecture asynchrone n'est pas un changement de signature :
 * > c'est l'ouverture d'une fenêtre d'entrelacement.** La question n'est pas
 * > « qui appelle cette fonction ? » mais **« quel invariant son appelant
 * > tire-t-il du fait qu'elle rend tout de suite ? »**
 *
 * Les quatre sites sont STATUÉS par la mesure, et ce qui les ferme n'est pas le
 * même mécanisme pour les quatre :
 *
 * | site | ce qui remplace l'atomicité |
 * |---|---|
 * | `retract`, MÊME socket | la file `inOrder`, à chacun de ses points d'entrée |
 * | `retract`, AUTRE socket du compte | la RELECTURE de la carte locale, APRÈS l'`await` |
 * | `retractViewingForDepartedMember` | plus aucune lecture : l'invariant écrit redevient vrai |
 * | `start` (`wasHere`) | reste LOCAL, par décision mesurée de #23599 |
 *
 * ─── CE QUE LE HARNAIS DOIT FAIRE, ET POURQUOI ──────────────────────────────
 *
 * **Un double de `fetchSockets` qui lit la population AU MOMENT OÙ IL REND
 * efface la propriété qu'on veut mesurer.** La réponse de l'adaptateur est un
 * INSTANTANÉ pris à l'appel ; un double qui la compose à la résolution voit
 * tout ce qui s'est passé dans la fenêtre, si bien que la lecture de grappe
 * sait déjà ce que seule la carte locale peut savoir — et le témoin de la
 * relecture locale reste VERT même quand on la supprime. Mesuré : trois
 * témoins de cette suite ne tombaient sous AUCUNE de leurs mutations avant
 * cette correction.
 *
 * `gatedSnapshot` prend donc son instantané À L'APPEL, puis attend la porte.
 */
import { withBlockRawRead } from '../../../__tests__/helpers/block-raw-read';
import { describe, it, expect, jest } from '@jest/globals';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { ConversationViewingHandler } from '../ConversationViewingHandler';
import { SOCKET_VIEWING } from '../../viewingDeviceRegistry';
import { makeViewingCluster, type ClusterSocket, type Emission } from './viewing-cluster-fixture';

const CONV = 'conv-interleave';
const ALICE = 'alice';

/** Laisse la boucle d'événements épuiser tout ce qui ne dépend d'aucun timer. */
const settle = async (turns = 12): Promise<void> => {
  for (let i = 0; i < turns; i += 1) await new Promise<void>(resolve => setTimeout(resolve, 0));
};

function makeNode() {
  const cluster = makeViewingCluster();
  let release: (() => void) | undefined;
  let held: Promise<void> | undefined;
  const gatePersonalRead = () => {
    held = new Promise<void>(resolve => {
      release = resolve;
    });
  };
  /**
   * L'INSTANTANÉ est pris À L'APPEL, la porte est attendue APRÈS — c'est ce
   * qui distingue ce double de celui de la fixture, et ce qui rend mesurable
   * la relecture de la carte locale. La room de CONVERSATION reste libre,
   * sans quoi le geste concurrent serait retenu par la même porte et la
   * fenêtre ne s'ouvrirait jamais.
   */
  const gatedSnapshot = (room: string) => async (): Promise<readonly ClusterSocket[]> => {
    const snapshot = await cluster.io.in(room).fetchSockets();
    if (room === ROOMS.user(ALICE) && held) await held;
    return snapshot;
  };
  const io = { to: cluster.io.to, in: (room: string) => ({ fetchSockets: gatedSnapshot(room) }) };
  const connectedUsers = new Map<string, any>();
  const socketToUser = new Map<string, string>();
  const handler = new ConversationViewingHandler({
    io: io as any,
    prisma: {
      conversation: { findUnique: jest.fn<any>().mockResolvedValue(null) },
      participant: {
        findFirst: jest.fn<any>().mockImplementation(async ({ where }: any) => ({
          id: `p-${where.userId}`,
          displayName: where.userId,
          nickname: null,
        })),
      },
      user: withBlockRawRead({
        findMany: jest.fn<any>().mockResolvedValue([]),
        findUnique: jest.fn<any>().mockResolvedValue({ blockedUserIds: [] }),
      }),
    } as any,
    privacyPreferencesService: { shouldShowOnlineStatus: jest.fn<any>().mockResolvedValue(true), shouldShareTrace: jest.fn<any>().mockResolvedValue(true) } as any,
    connectedUsers,
    socketToUser,
  });
  const connect = (userId: string, socketId: string) => {
    connectedUsers.set(userId, { id: userId, socketId, isAnonymous: false, language: 'fr' });
    socketToUser.set(socketId, userId);
    return cluster.open(userId, socketId, [CONV]);
  };
  /** Un appareil du compte hébergé par un AUTRE nœud : rendu par l'adaptateur,
   * son sac dit qu'il regarde, et la carte d'instance de ce nœud l'ignore. */
  const connectRemote = (userId: string, socketId: string) => {
    const remote = cluster.open(userId, socketId, [CONV]);
    (remote.socket.data as Record<string, unknown>)[SOCKET_VIEWING] = [CONV];
    return remote;
  };
  return {
    handler,
    emissions: cluster.emissions as readonly Emission[],
    connect,
    connectRemote,
    gatePersonalRead,
    openGate: () => release?.(),
  };
}

const eventsOf = (emissions: readonly Emission[]) =>
  emissions
    .filter(e => e.event === SERVER_EVENTS.VIEWING_START || e.event === SERVER_EVENTS.VIEWING_STOP)
    .map(e => `${e.event === SERVER_EVENTS.VIEWING_START ? 'start' : 'stop'}:${(e.data as { conversationId: string }).conversationId}`);

const bagOf = (socket: { data: unknown }) => (socket.data as Record<string, unknown>)[SOCKET_VIEWING];

describe('#23687 — `retract` sur la MÊME socket : la file remplace l’atomicité', () => {
  it('un `viewing:start` émis pendant la fenêtre du `stop` n’a RIEN appliqué tant que le `stop` n’a pas rendu', async () => {
    const node = makeNode();
    const alice = node.connect(ALICE, 's-alice');
    await node.handler.handleStart(alice.socket, { conversationId: CONV });

    node.gatePersonalRead();
    const stopping = node.handler.handleStop(alice.socket, { conversationId: CONV });
    const restarting = node.handler.handleStart(alice.socket, { conversationId: CONV });
    // Rien de ce que `start` attend ne dépend d'un timer : s'il pouvait courir,
    // il aurait fini ici. La porte, elle, tient toujours.
    await settle();

    expect(bagOf(alice.socket)).toBeUndefined();
    expect(eventsOf(node.emissions)).toEqual([`start:${CONV}`]);

    node.openGate();
    await Promise.all([stopping, restarting]);

    expect(eventsOf(node.emissions)).toEqual([`start:${CONV}`, `stop:${CONV}`, `start:${CONV}`]);
    expect(bagOf(alice.socket)).toEqual([CONV]);
  });
});

describe('#23687 — `retract` sur un AUTRE socket du compte : la carte locale se RELIT après l’`await`', () => {
  it('un second appareil LOCAL qui ouvre l’écran dans la fenêtre fait TAIRE la rétractation, alors que la lecture de grappe l’a manqué', async () => {
    const node = makeNode();
    const first = node.connect(ALICE, 's-alice-1');
    await node.handler.handleStart(first.socket, { conversationId: CONV });

    node.gatePersonalRead();
    const stopping = node.handler.handleStop(first.socket, { conversationId: CONV });
    await settle();
    // Sa file est distincte, donc il s'exécute bel et bien DANS la fenêtre —
    // et l'instantané de la lecture de grappe est déjà pris, donc il ne le
    // verra pas : seule la carte locale, relue après l'`await`, peut le voir.
    const second = node.connect(ALICE, 's-alice-2');
    await node.handler.handleStart(second.socket, { conversationId: CONV });
    node.openGate();
    await stopping;

    // DEUX arrivées, et c'est juste : `untrack` a retiré le premier appareil
    // de la carte AVANT l'`await`, donc le second ne se voit pas « déjà là ».
    // Une annonce en double est un no-op exact chez les trois clients
    // (#23599) ; c'est l'ABSENCE du `stop` qui est la propriété.
    expect(eventsOf(node.emissions)).toEqual([`start:${CONV}`, `start:${CONV}`]);
    expect(eventsOf(node.emissions)).not.toContain(`stop:${CONV}`);
  });
});

describe('#23687 — la fin d’appartenance ne lit RIEN, donc son invariant écrit redevient vrai', () => {
  it('éteint le point même quand un appareil DISTANT du compte regarde encore — l’extinction n’est pas coopérative (#16654)', async () => {
    const node = makeNode();
    const alice = node.connect(ALICE, 's-alice');
    await node.handler.handleStart(alice.socket, { conversationId: CONV });
    node.connectRemote(ALICE, 's-alice-distante');

    await node.handler.retractViewingForDepartedMember(CONV, ALICE);

    expect(eventsOf(node.emissions)).toEqual([`start:${CONV}`, `stop:${CONV}`]);
  });
});

describe('#23687 — `wasHere` reste LOCAL, par décision mesurée de #23599', () => {
  it('un appareil DISTANT du compte déjà « ici » n’empêche pas l’annonce d’arrivée', async () => {
    const node = makeNode();
    node.connectRemote(ALICE, 's-alice-distante');

    const alice = node.connect(ALICE, 's-alice');
    await node.handler.handleStart(alice.socket, { conversationId: CONV });

    // Une annonce en double est un no-op exact ; une annonce PERDUE ne se
    // rattrape que par un instantané.
    expect(eventsOf(node.emissions)).toEqual([`start:${CONV}`]);
  });
});
