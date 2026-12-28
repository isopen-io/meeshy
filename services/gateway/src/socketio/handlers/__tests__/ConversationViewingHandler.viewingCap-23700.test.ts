/**
 * #23700 — LE REGISTRE DES REGARDS D'UNE SOCKET EST PLAFONNÉ, DANS SES DEUX
 * EXEMPLAIRES.
 *
 * `ConversationViewingHandler` tient les conversations qu'une socket regarde
 * dans deux exemplaires depuis #23599 : la carte d'INSTANCE (`bySocket`, plus
 * son index `byConversation`) et le sac `socket.data[SOCKET_VIEWING]`, que
 * l'adaptateur Redis publie à chaque lecture de grappe. Ni l'un ni l'autre
 * n'avait de plafond : un client qui émet `viewing:start` et jamais
 * `viewing:stop` accumulait jusqu'à 60 identifiants par minute pour la durée
 * de vie de sa socket.
 *
 * **CHAQUE EXEMPLAIRE A SON TÉMOIN, et aucun ne subsume l'autre** : plafonner
 * le seul sac ferait DIVERGER les deux, c'est-à-dire casser l'invariant sur
 * lequel #23599 s'appuie. Le discriminant est la lecture de grappe —
 * - le SAC se lit par `readViewedConversations` ;
 * - la carte d'INSTANCE ne se lit QUE lorsque la lecture de grappe TOMBE : le
 *   verdict ne peut alors venir que d'`isHereLocally`, donc de `byConversation`.
 */
import { withBlockRawRead } from '../../../__tests__/helpers/block-raw-read';
import { describe, it, expect, jest } from '@jest/globals';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { ConversationViewingHandler, MAX_VIEWED_CONVERSATIONS } from '../ConversationViewingHandler';
import { isViewingAnyConversation } from '../../conversationViewingProbe';
import { readViewedConversations } from '../../viewingDeviceRegistry';
import { makeViewingCluster, type Emission } from './viewing-cluster-fixture';

const ALICE = 'alice';
const CONVS = ['conv-1', 'conv-2', 'conv-3', 'conv-4', 'conv-5'] as const;

function makeNode(options: { readonly clusterReadFails?: boolean } = {}) {
  const cluster = makeViewingCluster();
  const emissions: readonly Emission[] = cluster.emissions;
  const connectedUsers = new Map<string, any>();
  const socketToUser = new Map<string, string>();
  const handler = new ConversationViewingHandler({
    io: (options.clusterReadFails
      ? { ...cluster.io, in: () => ({ fetchSockets: async () => { throw new Error('redis down'); } }) }
      : cluster.io) as any,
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
    return cluster.open(userId, socketId, CONVS);
  };
  const open = async (socket: unknown, conversationId: string) => {
    await handler.handleStart(socket as any, { conversationId });
  };
  return { handler, emissions, connect, open };
}

const stoppedConversations = (emissions: readonly Emission[]) =>
  emissions
    .filter(e => e.event === SERVER_EVENTS.VIEWING_STOP)
    .map(e => (e.data as { conversationId: string }).conversationId);

describe('#23700 — le plafond est déclaré, et il vaut ce que les clients annoncent', () => {
  it('vaut 3 : les trois clients annoncent UNE conversation à la fois, deux en transition', () => {
    expect(MAX_VIEWED_CONVERSATIONS).toBe(3);
  });
});

describe('#23700 — le SAC de grappe est plafonné', () => {
  it('au-delà du plafond, la plus ANCIENNE quitte le sac', async () => {
    const node = makeNode();
    const alice = node.connect(ALICE, 's-alice');
    for (const conversationId of CONVS.slice(0, 4)) await node.open(alice.socket, conversationId);

    expect(readViewedConversations(alice.socket)).toEqual(['conv-2', 'conv-3', 'conv-4']);
  });

  it('sous le plafond, le sac garde tout', async () => {
    const node = makeNode();
    const alice = node.connect(ALICE, 's-alice');
    for (const conversationId of CONVS.slice(0, 3)) await node.open(alice.socket, conversationId);

    expect(readViewedConversations(alice.socket)).toEqual(['conv-1', 'conv-2', 'conv-3']);
    expect(stoppedConversations(node.emissions)).toEqual([]);
  });

  it('rouvrir une conversation DÉJÀ tenue n’évince rien — le plafond compte des conversations, pas des gestes', async () => {
    const node = makeNode();
    const alice = node.connect(ALICE, 's-alice');
    for (const conversationId of CONVS.slice(0, 3)) await node.open(alice.socket, conversationId);
    await node.open(alice.socket, 'conv-1');
    await node.open(alice.socket, 'conv-1');

    expect(readViewedConversations(alice.socket)).toEqual(['conv-1', 'conv-2', 'conv-3']);
    expect(stoppedConversations(node.emissions)).toEqual([]);
  });

  it('un flot sans aucun `viewing:stop` ne fait pas grossir le sac', async () => {
    const node = makeNode();
    const alice = node.connect(ALICE, 's-alice');
    for (const conversationId of CONVS) await node.open(alice.socket, conversationId);

    expect(readViewedConversations(alice.socket)).toHaveLength(MAX_VIEWED_CONVERSATIONS);
    expect(readViewedConversations(alice.socket)).toEqual(['conv-3', 'conv-4', 'conv-5']);
  });
});

describe('#23700 — la carte d’INSTANCE est plafonnée avec lui', () => {
  it('l’évincée quitte `byConversation` — mesuré sous une lecture de grappe TOMBÉE, seul régime où ce verdict ne peut venir que de la carte locale', async () => {
    const node = makeNode({ clusterReadFails: true });
    const alice = node.connect(ALICE, 's-alice');
    for (const conversationId of CONVS.slice(0, 4)) await node.open(alice.socket, conversationId);

    expect(await isViewingAnyConversation(ALICE, ['conv-4'])).toBe(true);
    expect(await isViewingAnyConversation(ALICE, ['conv-1'])).toBe(false);
  });
});

describe('#23700 — une éviction se RÉTRACTE, elle ne se tait pas', () => {
  it('l’évincée est annoncée `viewing:stop` : sans quoi le point « ici » resterait allumé chez les pairs', async () => {
    const node = makeNode();
    const alice = node.connect(ALICE, 's-alice');
    for (const conversationId of CONVS.slice(0, 4)) await node.open(alice.socket, conversationId);

    expect(stoppedConversations(node.emissions)).toEqual(['conv-1']);
  });

  it('un AUTRE appareil du compte qui tient l’évincée TAIT la rétractation — l’éviction obéit à la règle d’une fermeture', async () => {
    const node = makeNode();
    const second = node.connect(ALICE, 's-alice-2');
    await node.open(second.socket, 'conv-1');
    const alice = node.connect(ALICE, 's-alice');
    for (const conversationId of CONVS.slice(0, 4)) await node.open(alice.socket, conversationId);

    expect(readViewedConversations(alice.socket)).toEqual(['conv-2', 'conv-3', 'conv-4']);
    expect(readViewedConversations(second.socket)).toEqual(['conv-1']);
    expect(stoppedConversations(node.emissions)).toEqual([]);
  });
});
