/**
 * #14107 (MSG-05, RG-22) — « en train d'écrire » n'atteint que les membres
 * inscrits au moins CONNAISSANCE de celui qui écrit, dans un tête-à-tête comme
 * dans un groupe : un groupe ne débloque rien. Le blocage reste exclu. Un invité
 * de lien (sans compte) garde la règle d'avant : il n'a pas de cercle.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { StatusHandler, type StatusHandlerDependencies } from '../../../socketio/handlers/StatusHandler';
import { ADULT_BIRTH, messagingWorld, type CircleLink } from '../../helpers/messaging-circle-world';

const CONV = 'cccccc000000000000000099';
const TYPER = '6400000000000000000000a1';
const CONNAISSANCE = '6400000000000000000000a2';
const INCONNU = '6400000000000000000000a3';
const AMI_BLOQUEUR = '6400000000000000000000a4';
const SOCKET = 'socket-typer';

const socketsOf: Record<string, string> = { [CONNAISSANCE]: 's-connaissance', [INCONNU]: 's-inconnu', [AMI_BLOQUEUR]: 's-bloqueur' };

/**
 * L'`io` que l'audience interroge (#21081) : la room de conversation et ses
 * occupants, chacun dans sa room PERSONNELLE.
 *
 * `absentsDesCartes` nomme les occupants qu'on laisse HORS de `connectedUsers`
 * et de `userSockets` — c'est-à-dire connectés à un AUTRE nœud. C'est le seul
 * réglage par lequel un témoin de ce fichier peut distinguer une audience lue
 * sur la grappe d'une audience lue dans les cartes du processus.
 */
function makeRoomIo(occupantKeys: readonly string[]) {
  const sockets = occupantKeys.map((key) => ({
    id: socketsOf[key] ?? `s-distant-${key}`,
    rooms: new Set([socketsOf[key] ?? `s-distant-${key}`, ROOMS.user(key), ROOMS.conversation(CONV)]),
  }));
  return { in: () => ({ fetchSockets: async () => sockets }) } as any;
}

function setup(options: { anonymousTyper?: boolean; sansLigneDuFrappeur?: boolean; links?: readonly CircleLink[]; absentsDesCartes?: readonly string[] } = {}) {
  const members = [TYPER, CONNAISSANCE, INCONNU, AMI_BLOQUEUR];
  const world = messagingWorld({
    links: options.links ?? [
      [TYPER, CONNAISSANCE, 'ACQUAINTANCE'],
      [TYPER, AMI_BLOQUEUR, 'FRIEND'],
    ],
    users: members.map((id) => ({
      id,
      birthDate: ADULT_BIRTH,
      username: id,
      displayName: id,
      blockedUserIds: id === AMI_BLOQUEUR ? [TYPER] : [],
    })),
    // #21083 — un invité de lien a une LIGNE de participation, simplement sans
    // compte (`Participant.userId` est `String?`). La modéliser en RETIRANT sa
    // ligne confondait « pas de cercle, c'est prouvé » avec « on ne sait rien »,
    // ce qui est exactement la conflation que ce lot ferme : le témoin
    // ci-dessous passait alors par la branche fautive, et son nom disait
    // « invité de lien » pendant que son monde n'en contenait aucun.
    //
    // `sansLigneDuFrappeur` reste réglable, et sert maintenant à modéliser le
    // cas qui n'a PAS de nom dans le produit : la ligne qui cesse d'être active
    // en cours de rafale.
    participants: members
      .filter((id) => !(options.sansLigneDuFrappeur && id === TYPER))
      .map((id, index) => ({
        id: options.anonymousTyper && id === TYPER ? TYPER : `p${index}`,
        conversationId: CONV,
        userId: options.anonymousTyper && id === TYPER ? null : id,
        isActive: true,
      })),
  });
  const prisma = {
    ...world.prisma,
    conversation: {
      findUnique: jest.fn(async () => ({ id: CONV, identifier: 'grp', encryptionMode: null })),
    },
    participant: {
      ...world.prisma.participant,
      findFirst: jest.fn(async () => ({ id: 'p-typer', displayName: 'Typer', nickname: null, isActive: true, bannedAt: null })),
      findUnique: jest.fn(async () => ({ id: TYPER, displayName: 'Invité', nickname: null })),
    },
  };
  const excepted: string[][] = [];
  const emitted: string[] = [];
  const socket = {
    id: SOCKET,
    // #24541 — voir `utils/socketStillAlive.ts` : la garde est fail-closed.
    connected: true,
    to: jest.fn(() => ({
      emit: (event: string) => emitted.push(event),
      except: (ids: string[]) => {
        excepted.push(ids);
        return { emit: (event: string) => emitted.push(event) };
      },
    })),
  };
  const absents = new Set(options.absentsDesCartes ?? []);
  const deps: StatusHandlerDependencies = {
    io: makeRoomIo(members),
    prisma: prisma as never,
    statusService: { updateLastSeen: jest.fn() } as never,
    privacyPreferencesService: { shouldShowTypingIndicator: jest.fn(async () => true) } as never,
    connectedUsers: new Map(
      members
        .filter((id) => !absents.has(id))
        .map((id) => [id, { id, isAnonymous: id === TYPER && Boolean(options.anonymousTyper), language: 'fr' }]),
    ) as never,
    socketToUser: new Map([[SOCKET, TYPER]]),
    userSockets: new Map(
      Object.entries(socketsOf)
        .filter(([id]) => !absents.has(id))
        .map(([id, s]) => [id, new Set([s])]),
    ),
  };
  return { handler: new StatusHandler(deps), socket, excepted, emitted };
}

describe('typing:start — la frappe suit le cercle (#14107)', () => {
  it('exclut l\'inconnu et le bloqueur, garde la Connaissance', async () => {
    const { handler, socket, excepted, emitted } = setup();
    await handler.handleTypingStart(socket as never, { conversationId: CONV });
    expect(emitted).toEqual(['typing:start']);
    expect([...(excepted[0] ?? [])].sort()).toEqual([ROOMS.user(AMI_BLOQUEUR), ROOMS.user(INCONNU)].sort());
  });

  it('personne n\'est exclu quand tous sont au moins Connaissance', async () => {
    const { handler, socket, excepted } = setup({
      links: [
        [TYPER, CONNAISSANCE, 'ACQUAINTANCE'],
        [TYPER, INCONNU, 'CLOSE'],
      ],
    });
    await handler.handleTypingStart(socket as never, { conversationId: CONV });
    expect(excepted).toEqual([[ROOMS.user(AMI_BLOQUEUR)]]);
  });

  it('un invité de lien qui écrit garde la règle d\'avant : seul le blocage l\'exclut', async () => {
    // Sa ligne est PRÉSENTE et porte `userId: null` — la seule forme qui
    // PROUVE l'absence de cercle. L'inconnu n'est donc pas exclu, et le
    // bloqueur l'est.
    const { handler, socket, excepted, emitted } = setup({ anonymousTyper: true });
    await handler.handleTypingStart(socket as never, { conversationId: CONV });
    expect(emitted).toEqual(['typing:start']);
    expect(excepted).toEqual([[ROOMS.user(AMI_BLOQUEUR)]]);
  });

  it('#21083 — une ligne du frappeur INTROUVABLE retombe sur les CERCLES, jamais sur le blocage seul', async () => {
    // Le cas fautif : un frappeur INSCRIT dont la participation cesse d'être
    // active en cours de rafale. Son absence de la lecture valait « invité de
    // lien, donc pas de cercle », strictement plus faible — l'inconnu recevait
    // alors sa frappe. Le monde évalue le vrai `where` : si la borne ne nommait
    // pas sa ligne sous les deux colonnes, ce témoin et le précédent ne
    // pourraient pas être verts ensemble.
    const { handler, socket, excepted, emitted } = setup({ sansLigneDuFrappeur: true });
    await handler.handleTypingStart(socket as never, { conversationId: CONV });
    expect(emitted).toEqual(['typing:start']);
    expect([...(excepted[0] ?? [])].sort()).toEqual([ROOMS.user(AMI_BLOQUEUR), ROOMS.user(INCONNU)].sort());
  });
});

/**
 * #21081 — les deux propriétés que la loi doit tenir quand l'émission traverse
 * les nœuds, et que les trois témoins ci-dessus NE PEUVENT PAS voir : leur
 * topologie confond « connecté » et « dans la room », comme le faisait le code.
 *
 * Ces deux-là sont le miroir UNITAIRE de
 * `StatusHandler.crossNodeTypingAudience-21081.test.ts`, qui le prouve contre
 * un vrai Redis à deux instances. Ils existent parce que cette suite-là se
 * SAUTE quand `redis-server` manque du PATH : une garde de contrôle d'accès ne
 * peut pas dépendre d'un binaire que l'environnement peut ne pas fournir.
 */
describe('#21081 — la loi vaut pour un lecteur connecté à un AUTRE nœud', () => {
  it('exclut le refusé que les cartes de PROCESSUS ne connaissent pas', async () => {
    // Le bloqueur et l'inconnu occupent la room, et sont absents de
    // `connectedUsers` comme de `userSockets` : exactement ce que voit un nœud
    // dont ils ne sont pas les clients.
    const { handler, socket, excepted, emitted } = setup({
      absentsDesCartes: [INCONNU, AMI_BLOQUEUR],
    });
    await handler.handleTypingStart(socket as never, { conversationId: CONV });
    expect(emitted).toEqual(['typing:start']);
    expect([...(excepted[0] ?? [])].sort()).toEqual([ROOMS.user(AMI_BLOQUEUR), ROOMS.user(INCONNU)].sort());
  });

  it('n\'exclut QUE par room personnelle — aucun socket.id ne peut revenir dans la liste', async () => {
    // La mutation que ce témoin attrape est le retour à `userSockets` : la
    // carte y est PEUPLÉE pour les deux refusés, donc un code node-local
    // rendrait leurs `socket.id` et ce témoin tomberait. `except` accepte les
    // deux formes, donc le compilateur ne voit pas la différence — seul un
    // témoin le peut.
    const { handler, socket, excepted } = setup();
    await handler.handleTypingStart(socket as never, { conversationId: CONV });
    const ids = Object.values(socketsOf);
    expect(excepted[0]?.length).toBeGreaterThan(0);
    for (const room of excepted[0] ?? []) {
      expect(room.startsWith(ROOMS.user(''))).toBe(true);
      expect(ids).not.toContain(room);
    }
  });
});
