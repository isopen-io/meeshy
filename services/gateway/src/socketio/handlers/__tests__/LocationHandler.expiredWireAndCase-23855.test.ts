/**
 * #23855 — DEUX DÉFAUTS LATENTS À UNE SEULE PASSERELLE, relevés par l'audit
 * adversarial de #13365.
 *
 * ─── 1. LA COORDONNÉE D'UN PARTAGE ÉTEINT RESTAIT DANS LE SAC ───────────────
 *
 * Une entrée SURVIT à son terme dans la carte d'instance, et c'est voulu : c'est
 * elle qui fait taire les `live-update` d'après. Mais le sac `socket.data` est
 * la PROJECTION que la grappe lit, et le rattrapage la filtre déjà sur
 * `expiresAtMs` — la latitude et la longitude y restaient donc **sans aucun
 * lecteur**, jusqu'à la déconnexion du partageur (jusqu'à huit heures), en
 * voyageant sur le pub/sub Redis à chaque `fetchSockets` de grappe
 * (`services/gateway/CLAUDE.md` § « Tout ce qu'une socket porte VOYAGE »).
 *
 * Les DEUX extinctions comptent, et elles n'écrivaient pas la même chose :
 * le terme ATTEINT (la minuterie) n'écrivait rien du tout — il ne passe par
 * aucun `registry.set` —, tandis que le terme AVANCÉ (`registry.expireNow`,
 * clôture et bascule e2ee) republiait le sac **avec** l'entrée éteinte dedans.
 *
 * ─── 2. UNE CASSE D'IDENTIFIANT ÉCHAPPAIT AUX EXTINCTIONS ───────────────────
 *
 * `OBJECT_ID_REGEX` est `^[0-9a-fA-F]{24}$` : un identifiant en MAJUSCULES est
 * un ObjectId valide, et `normalizeConversationId` le rendait tel quel. Mongo
 * parse l'hexadécimal sans regarder la casse, donc **aucune lecture n'était
 * fausse** — ce qui divergeait est l'IDENTITÉ DE CHAÎNE là où le serveur s'en
 * sert comme clé : la clé de session et le nom de la room. Une extinction de
 * clôture ou de bascule e2ee, qui passe l'identifiant canonique, n'atteignait
 * donc pas une session ouverte en majuscules.
 *
 * **Ce témoin monte le VRAI normaliseur** (`utils/socket-helpers`), pas le
 * double identitaire des autres harnais : le correctif vit là-bas, et un double
 * `async id => id` ne peut par construction rien en prouver.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';

const mockGetConnectedUser = jest.fn() as jest.Mock<any>;

// `requireActual` TYPÉ : sans le paramètre de type il rend `unknown`, et son
// spread est un `TS2698` que le cliquet #6160 compte (le `tsconfig` de
// production n'ouvre aucun fichier de test, donc rien d'autre ne le voit).
jest.mock('../../utils/socket-helpers', () => ({
  ...jest.requireActual<typeof import('../../utils/socket-helpers')>('../../utils/socket-helpers'),
  getConnectedUser: (...args: unknown[]) => mockGetConnectedUser(...args),
}));

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: () => ({ debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() }),
  },
}));

jest.mock('../../../utils/socket-rate-limiter.js', () => {
  const { limiterModuleDouble } = require('../../../__tests__/helpers/socket-rate-limiter-double');
  return limiterModuleDouble({
    actual: jest.requireActual('../../../utils/socket-rate-limiter.js'),
    probes: { allowed: async () => true },
  });
});

import { LocationHandler } from '../LocationHandler';
import type { Socket } from 'socket.io';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import { normalizeConversationId } from '../../utils/socket-helpers';
import { readLiveLocationSessions } from '../../liveLocationDeviceRegistry';
import { noBlocksUserSurface } from '../../__tests__/helpers/no-blocks';
import { makeLiveLocationCluster } from './live-location-cluster-fixture';

const CONV_LOWER = '507f1f77bcf86cd799439011';
const CONV_UPPER = CONV_LOWER.toUpperCase();
const SHARER = 'user-sharer-23855';
const SOCKET_ID = 'socket-sharer-23855';
const PARIS = { latitude: 48.8566, longitude: 2.3522 };
const NOW = new Date('2026-12-14T10:00:00.000Z');
const THIRTY_MINUTES = 30;

function makeWorld() {
  const cluster = makeLiveLocationCluster();
  const node = cluster.addNode('A');

  const connectedUsers = new Map<string, any>([
    [SHARER, { id: SHARER, isAnonymous: false, displayName: 'Alice' }],
  ]);
  const socketToUser = new Map<string, string>([[SOCKET_ID, SHARER]]);
  mockGetConnectedUser.mockImplementation((key: string) => {
    const user = connectedUsers.get(key);
    return user ? { user, realUserId: user.id } : null;
  });

  const prisma = {
    participant: { findFirst: jest.fn<any>().mockResolvedValue({ id: 'participant-1' }) },
    conversation: {
      findUnique: jest.fn<any>().mockResolvedValue({ isActive: true, closedAt: null }),
    },
    user: {
      ...noBlocksUserSurface(),
      findUnique: jest.fn<any>().mockResolvedValue({ blockedUserIds: [] }),
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
  };

  const handler = new LocationHandler({
    io: node.io as any,
    prisma: prisma as any,
    connectedUsers,
    socketToUser,
    // LE VRAI normaliseur : c'est lui que le défaut 2 corrige.
    normalizeConversationId: (id: string) =>
      normalizeConversationId(id, (where) => prisma.conversation.findUnique({ where })),
    engagement: null,
    // L'horloge SUIT les minuteries truquées — `() => NOW` figée aurait rendu le
    // filtre de vivacité du sac toujours vrai, donc un témoin de terme ATTEINT
    // incapable de passer même sur le code corrigé. En production l'horloge est
    // `() => new Date()`, et c'est elle qu'on reproduit.
    now: () => new Date(),
    interServer: node.io as any,
  });

  return { cluster, node, handler };
}

type World = ReturnType<typeof makeWorld>;

async function startSharing(world: World, conversationId: string, minutes = THIRTY_MINUTES) {
  const opened = world.cluster.open({
    nodeId: 'A',
    socketId: SOCKET_ID,
    userId: SHARER,
    conversationIds: [conversationId, ROOMS.conversation(conversationId)],
  });
  await world.handler.handleLiveLocationStart(opened.socket as unknown as Socket, {
    conversationId, ...PARIS, durationMinutes: minutes,
  } as never);
  return opened;
}

/** Ce que le sac de la socket porte — la projection que la grappe LIT. */
const bagOf = (opened: { readonly socket: unknown }) =>
  readLiveLocationSessions(opened.socket as never);

const retractions = (world: World, conversationId: string) =>
  world.node.emissions.filter(
    e => e.event === SERVER_EVENTS.LOCATION_LIVE_STOPPED && e.room === ROOMS.conversation(conversationId),
  );

describe('#23855 — la dernière coordonnée d’un partage terminé ne survit nulle part', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    jest.setSystemTime(NOW);
    mockGetConnectedUser.mockReset();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('le sac porte bien la coordonnée TANT QUE le partage est vivant', async () => {
    const world = makeWorld();

    const opened = await startSharing(world, CONV_LOWER);

    // La moitié qu'il ne faut pas casser : un témoin qui n'assert que le vide
    // passerait aussi sur une projection devenue muette.
    expect(bagOf(opened)).toHaveLength(1);
    expect(bagOf(opened)[0]).toMatchObject({ latitude: PARIS.latitude, longitude: PARIS.longitude });
  });

  it('au TERME ATTEINT, la coordonnée quitte le sac de la socket', async () => {
    const world = makeWorld();
    const opened = await startSharing(world, CONV_LOWER);

    jest.advanceTimersByTime(THIRTY_MINUTES * 60_000 + 1_000);

    expect(bagOf(opened)).toEqual([]);
  });

  it('au TERME AVANCÉ par la clôture du fil, la coordonnée quitte le sac', async () => {
    const world = makeWorld();
    const opened = await startSharing(world, CONV_LOWER);

    world.handler.endSessionsForClosedConversation(CONV_LOWER);

    expect(bagOf(opened)).toEqual([]);
  });

  it('une session ouverte sous un identifiant en MAJUSCULES est bien éteinte par la clôture canonique', async () => {
    const world = makeWorld();
    const opened = await startSharing(world, CONV_UPPER);

    // L'extinction passe l'identifiant CANONIQUE — c'est ce que font la clôture
    // et la bascule e2ee, qui le tiennent de la base.
    world.handler.endSessionsForClosedConversation(CONV_LOWER);

    expect(retractions(world, CONV_LOWER)).toHaveLength(1);
    expect(bagOf(opened)).toEqual([]);
  });

  it('la ROOM d’un partage ouvert en majuscules est la room canonique', async () => {
    const world = makeWorld();
    const opened = await startSharing(world, CONV_UPPER);

    // Deux casses seraient deux audiences disjointes : l'annonce partirait dans
    // une room que personne d'autre n'a jointe.
    const annonces = opened.broadcasts.filter(e => e.event === SERVER_EVENTS.LOCATION_LIVE_STARTED);
    expect(annonces).toHaveLength(1);
    expect(annonces[0].room).toBe(ROOMS.conversation(CONV_LOWER));
    expect(bagOf(opened)[0]).toMatchObject({ conversationId: CONV_LOWER });
  });
});
